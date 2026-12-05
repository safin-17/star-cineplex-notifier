import {
  buildShowBookingUrl,
  formatDhakaTimestamp
} from "./bookability.js";
import {
  CONSECUTIVE_ERROR_ALERT_THRESHOLD,
  MAX_TELEGRAM_ALERTS_PER_RUN,
  VENUES_SYNC_INTERVAL_MS
} from "./constants.js";
import { detectChanges } from "./diff.js";
import type { KicholeClient } from "./kichole.js";
import { findBestMiddleSeats } from "./seats.js";
import type {
  DetectedEvent,
  MonitorRunResult,
  NotificationRecord,
  RawShowAvailability,
  ShowSeatRecommendation,
  SubscriberRecord
} from "./types.js";
import type { StorageAdapter } from "../db/interface.js";
import { TelegramApiError, type TelegramNotifier } from "../telegram/client.js";

export interface RunMonitorCheckInput {
  client: KicholeClient;
  storage: StorageAdapter;
  telegram?: TelegramNotifier | null;
  nowUtcMs?: number;
  forceRun?: boolean;
}

export async function runMonitorCheck(
  input: RunMonitorCheckInput
): Promise<MonitorRunResult> {
  const nowUtcMs = input.nowUtcMs ?? Date.now();
  const startedAt = new Date(nowUtcMs).toISOString();
  const settings = await input.storage.getSettings();

  if (!input.forceRun) {
    if (!settings.enabled) {
      return {
        status: "skipped",
        reason: "Monitoring is paused",
        isInitialSeed: false,
        moviesCount: 0,
        showsCount: 0,
        bookableShowsCount: 0,
        eventsDetected: 0,
        notificationsSent: 0,
        events: []
      };
    }

    if (settings.lastSuccessfulCheckAt) {
      const lastMs = Date.parse(settings.lastSuccessfulCheckAt);
      const minIntervalMs =
        settings.intervalMinutes <= 1
          ? 0
          : Math.max(1, settings.intervalMinutes) * 60_000 - 15_000;
      if (Number.isFinite(lastMs) && minIntervalMs > 0 && nowUtcMs - lastMs < minIntervalMs) {
        return {
          status: "skipped",
          reason: `Interval not elapsed (${settings.intervalMinutes}m)`,
          isInitialSeed: false,
          moviesCount: 0,
          showsCount: 0,
          bookableShowsCount: 0,
          eventsDetected: 0,
          notificationsSent: 0,
          events: []
        };
      }
    }
  }

  try {
    let venues = await input.storage.getVenues();
    const lastVenuesMs = settings.lastVenuesSyncAt
      ? Date.parse(settings.lastVenuesSyncAt)
      : 0;
    const needsVenuesSync =
      venues.length === 0 ||
      !Number.isFinite(lastVenuesMs) ||
      nowUtcMs - lastVenuesMs > VENUES_SYNC_INTERVAL_MS;

    if (needsVenuesSync) {
      venues = await input.client.fetchVenues(startedAt);
      await input.storage.upsertVenues(venues);
      await input.storage.updateSettings({ lastVenuesSyncAt: startedAt });
    }

    const [currMovies, currShows, visibilityHorizonDays] = await Promise.all([
      input.client.fetchMovies(startedAt),
      input.client.fetchShows(nowUtcMs),
      input.client.fetchScheduleWindow()
    ]);

    const [prevMovies, prevShows] = await Promise.all([
      input.storage.getMovies(),
      input.storage.getShows()
    ]);

    const isInitialSeed = !settings.isSeeded && prevMovies.length === 0;
    const diff = detectChanges({
      prevMovies,
      prevShows,
      currMovies,
      currShows,
      venues,
      settings: {
        ...settings,
        // Evaluate global catalog deltas across all branches; per-subscriber filters apply on dispatch
        preferredBranchIds: [],
        notifyComingSoon: true,
        notifyNewShowtime: true,
        notifyReopened: true
      },
      isInitialSeed,
      nowUtcMs
    });

    if (diff.moviesToUpsert.length > 0) {
      await input.storage.upsertMovies(diff.moviesToUpsert);
    }
    if (diff.showsToUpsert.length > 0) {
      await input.storage.upsertShows(diff.showsToUpsert);
    }
    if (diff.expiredShowIdsToPrune.length > 0) {
      await input.storage.deleteShows(diff.expiredShowIdsToPrune);
    }

    // Ensure owner chat is registered in subscribers if Telegram is configured
    const defaultChatId = input.telegram?.getDefaultChatId?.();
    if (defaultChatId) {
      const existingOwner = await input.storage.getSubscriber(defaultChatId);
      if (!existingOwner) {
        await input.storage.upsertSubscriber({
          chatId: defaultChatId,
          chatType: "private",
          title: "Owner",
          preferredBranchIds: settings.preferredBranchIds,
          preferredSeatCount: settings.preferredSeatCount,
          notifyComingSoon: settings.notifyComingSoon,
          notifyNewShowtime: settings.notifyNewShowtime,
          notifyReopened: settings.notifyReopened,
          isActive: true,
          createdAt: startedAt,
          updatedAt: startedAt
        });
      }
    }

    let notificationsSent = 0;
    const eventsToDispatch = diff.events.slice(0, MAX_TELEGRAM_ALERTS_PER_RUN);
    const activeSubscribers: SubscriberRecord[] = input.telegram
      ? await input.storage.getActiveSubscribers()
      : [];

    // Cache fetched RawShowAvailability across subscribers (max 6 fetches/run)
    const availCache = new Map<string, RawShowAvailability | null>();
    let seatFetchesRemaining = 6;
    const maxTelegramCallsPerRun = 35;
    let telegramCallsMade = 0;

    async function getCachedAvailability(
      showId: string
    ): Promise<RawShowAvailability | null> {
      if (availCache.has(showId)) {
        return availCache.get(showId) ?? null;
      }
      if (
        seatFetchesRemaining <= 0 ||
        typeof input.client.fetchShowAvailability !== "function"
      ) {
        return null;
      }
      seatFetchesRemaining--;
      const avail = await input.client.fetchShowAvailability(showId);
      availCache.set(showId, avail);
      return avail;
    }

    for (const event of eventsToDispatch) {
      const alreadySent = await input.storage.hasNotificationKey(event.dedupeKey);
      if (alreadySent) {
        continue;
      }

      let sentForEvent = 0;
      let lastError: string | null = null;

      if (input.telegram) {
        const recipients: SubscriberRecord[] =
          activeSubscribers.length > 0
            ? activeSubscribers
            : [
                {
                  chatId: defaultChatId ?? "",
                  chatType: "private",
                  title: "Owner",
                  preferredBranchIds: settings.preferredBranchIds,
                  preferredSeatCount: settings.preferredSeatCount,
                  notifyComingSoon: settings.notifyComingSoon,
                  notifyNewShowtime: settings.notifyNewShowtime,
                  notifyReopened: settings.notifyReopened,
                  isActive: true,
                  createdAt: startedAt,
                  updatedAt: startedAt
                }
              ];

        for (const sub of recipients) {
          if (telegramCallsMade >= maxTelegramCallsPerRun) break;

          if (event.eventType === "new_coming_soon" && !sub.notifyComingSoon) {
            continue;
          }
          if (event.eventType === "new_showtimes" && !sub.notifyNewShowtime) {
            continue;
          }
          if (event.eventType === "show_reopened" && !sub.notifyReopened) {
            continue;
          }

          let subShows = event.shows;
          if (event.shows.length > 0 && sub.preferredBranchIds.length > 0) {
            const allowed = new Set(sub.preferredBranchIds);
            subShows = event.shows.filter((s) => allowed.has(s.venueId));
            if (subShows.length === 0) {
              continue;
            }
          }

          const subEvent: DetectedEvent = {
            ...event,
            shows: subShows,
            bookingUrl:
              subShows.length > 0
                ? buildShowBookingUrl(subShows[0]!.id)
                : event.bookingUrl
          };

          if (subEvent.eventType !== "new_coming_soon" && subShows.length > 0) {
            const recs: ShowSeatRecommendation[] = [];
            for (const show of subShows.slice(0, 2)) {
              const avail = await getCachedAvailability(show.id);
              if (!avail) continue;
              const rec = findBestMiddleSeats(avail, sub.preferredSeatCount);
              if (rec.bestOptions.length > 0) {
                recs.push({
                  showId: show.id,
                  venueShortCode:
                    event.venuesById[show.venueId]?.shortCode ?? show.venueId,
                  showDate: show.showDate,
                  showTime: show.showTime,
                  seatCount: rec.seatCount,
                  totalAvailable: rec.totalAvailable,
                  bestOptions: rec.bestOptions
                });
              }
            }
            if (recs.length > 0) {
              subEvent.seatRecommendations = recs;
            }
          }

          try {
            telegramCallsMade++;
            await input.telegram.sendDetectedEvent(
              subEvent,
              sub.chatId || undefined
            );
            sentForEvent++;
            notificationsSent++;
          } catch (err) {
            lastError = err instanceof Error ? err.message : String(err);
            if (
              err instanceof TelegramApiError &&
              (err.statusCode === 403 || err.statusCode === 400)
            ) {
              await input.storage
                .updateSubscriber(sub.chatId, { isActive: false })
                .catch(() => {});
            }
          }
        }
      }

      const status: NotificationRecord["status"] = !input.telegram
        ? "skipped"
        : sentForEvent > 0
          ? "sent"
          : lastError
            ? "failed"
            : "skipped";

      await input.storage.insertNotification({
        dedupeKey: event.dedupeKey,
        eventType: event.eventType,
        movieId: event.movie.id,
        movieTitle: event.movie.titleEn,
        venueIds: Array.from(new Set(event.shows.map((s) => s.venueId))),
        showIds: event.shows.map((s) => s.id),
        summary: event.summary,
        bookingUrl: event.bookingUrl,
        status,
        errorMessage: status === "failed" ? lastError : null,
        createdAt: startedAt
      });
    }

    // Recovery alert if we previously crossed the error threshold
    if (
      settings.consecutiveErrors >= CONSECUTIVE_ERROR_ALERT_THRESHOLD &&
      input.telegram
    ) {
      await input.telegram
        .sendSystemMessage(
          `✅ <b>Star Cineplex Monitor Recovered</b>\nAPI checks are back online (${currMovies.length} movies, ${diff.bookableShowsCount} bookable shows).`
        )
        .catch(() => {});
    }

    const finishedAt = new Date().toISOString();
    await input.storage.updateSettings({
      isSeeded: true,
      lastSuccessfulCheckAt: startedAt,
      lastDetectedUpdateAt:
        diff.events.length > 0 ? startedAt : settings.lastDetectedUpdateAt,
      visibilityHorizonDays:
        visibilityHorizonDays ?? settings.visibilityHorizonDays,
      consecutiveErrors: 0
    });

    await input.storage.insertCheckRun({
      startedAt,
      finishedAt,
      durationMs: Math.max(0, Date.now() - nowUtcMs),
      status: "ok",
      moviesCount: currMovies.length,
      showsCount: currShows.length,
      bookableShowsCount: diff.bookableShowsCount,
      eventsDetected: diff.events.length,
      notificationsSent,
      errorMessage: null
    });

    await input.storage.pruneOldLogs(500).catch(() => {});

    return {
      status: "ok",
      isInitialSeed,
      moviesCount: currMovies.length,
      showsCount: currShows.length,
      bookableShowsCount: diff.bookableShowsCount,
      eventsDetected: diff.events.length,
      notificationsSent,
      events: diff.events
    };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    const nextErrorCount = settings.consecutiveErrors + 1;

    await input.storage.updateSettings({
      consecutiveErrors: nextErrorCount
    });

    await input.storage.insertCheckRun({
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Math.max(0, Date.now() - nowUtcMs),
      status: "error",
      moviesCount: 0,
      showsCount: 0,
      bookableShowsCount: 0,
      eventsDetected: 0,
      notificationsSent: 0,
      errorMessage
    });

    if (
      nextErrorCount === CONSECUTIVE_ERROR_ALERT_THRESHOLD &&
      input.telegram
    ) {
      await input.telegram
        .sendSystemMessage(
          `⚠️ <b>Star Cineplex Monitor Alert</b>\n${nextErrorCount} consecutive API check failures.\nLast error: <code>${errorMessage.slice(0, 200)}</code>`
        )
        .catch(() => {});
    }

    return {
      status: "error",
      isInitialSeed: false,
      moviesCount: 0,
      showsCount: 0,
      bookableShowsCount: 0,
      eventsDetected: 0,
      notificationsSent: 0,
      events: [],
      errorMessage
    };
  }
}
