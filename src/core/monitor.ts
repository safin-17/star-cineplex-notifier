import {
  buildMovieUrl,
  buildShowBookingUrl,
  formatAlertDateLabel,
  formatDateDdMm,
  formatTime12h,
  getDhakaDateString,
  isShowCurrentlyBookable
} from "./bookability.js";
import {
  CONSECUTIVE_ERROR_ALERT_THRESHOLD,
  MAX_TELEGRAM_ALERTS_PER_RUN,
  VENUES_SYNC_INTERVAL_MS
} from "./constants.js";
import { detectChanges } from "./diff.js";
import { matchesSubscriberShowFilters } from "./filters.js";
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
import { isPermanentChatError, type TelegramNotifier } from "../telegram/client.js";
import { escapeHtml } from "../telegram/formatter.js";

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

    const todayDhaka = getDhakaDateString(nowUtcMs, 0);
    await input.storage.pruneExpiredDateAlerts(todayDhaka).catch(() => {});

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
          watchlistMovieIds: [],
          watchlistOnly: false,
          preferredFormat: "all",
          preferredTimeSlot: "all",
          weekendOnly: false,
          maxPriceBdt: null,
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

    // Priority Target Date Alerts (bypass weekend/watchlist/format/time/budget filters)
    const targetAlertedShowIdsByChat = new Map<string, Set<string>>();
    const activeDateAlerts = await input.storage.getActiveDateAlerts();
    if (activeDateAlerts.length > 0 && input.telegram) {
      const recipientsForDates: SubscriberRecord[] =
        activeSubscribers.length > 0
          ? activeSubscribers
          : [
              {
                chatId: defaultChatId ?? "",
                chatType: "private",
                title: "Owner",
                preferredBranchIds: settings.preferredBranchIds,
                preferredSeatCount: settings.preferredSeatCount,
                watchlistMovieIds: [],
                watchlistOnly: false,
                preferredFormat: "all",
                preferredTimeSlot: "all",
                weekendOnly: false,
                maxPriceBdt: null,
                notifyComingSoon: settings.notifyComingSoon,
                notifyNewShowtime: settings.notifyNewShowtime,
                notifyReopened: settings.notifyReopened,
                isActive: true,
                createdAt: startedAt,
                updatedAt: startedAt
              }
            ];
      const subByChat = new Map(recipientsForDates.map((s) => [s.chatId, s]));
      const movieById = new Map(currMovies.map((m) => [m.id, m]));
      const venueById = new Map(venues.map((v) => [v.id, v]));

      for (const alert of activeDateAlerts) {
        if (alert.targetDate < todayDhaka) continue;
        if (telegramCallsMade >= maxTelegramCallsPerRun) break;
        const sub = subByChat.get(alert.chatId);
        if (!sub || !sub.isActive) continue;

        const alreadyAlerted = new Set(alert.lastAlertedShowIds);
        const branchSet =
          sub.preferredBranchIds.length > 0
            ? new Set(sub.preferredBranchIds)
            : null;

        const newTargetShows = currShows
          .filter(
            (s) =>
              s.movieId === alert.movieId &&
              s.showDate === alert.targetDate &&
              isShowCurrentlyBookable(s, nowUtcMs) &&
              (!branchSet || branchSet.has(s.venueId)) &&
              !alreadyAlerted.has(s.id)
          )
          .sort((a, b) =>
            a.showTime !== b.showTime
              ? a.showTime.localeCompare(b.showTime)
              : a.id.localeCompare(b.id)
          );

        if (newTargetShows.length === 0) continue;

        const movie = movieById.get(alert.movieId) ?? {
          id: alert.movieId,
          slug: alert.movieId,
          titleEn: alert.movieTitle,
          titleBn: alert.movieTitle,
          synopsisEn: "",
          posterUrl: null,
          trailerUrl: null,
          releaseDate: alert.targetDate,
          localReleaseDate: alert.targetDate,
          bdReleaseMode: null,
          releaseClassification: "Released",
          language: "en",
          certificate: "",
          genres: [],
          duration: 0,
          firstSeenAt: startedAt,
          lastSeenAt: startedAt,
          wasEverBookable: true
        };

        const venuesSubset: Record<string, (typeof venues)[number]> = {};
        for (const s of newTargetShows) {
          const v = venueById.get(s.venueId);
          if (v) venuesSubset[v.id] = v;
        }

        const dedupeKey = `date_alert:${alert.chatId}:${alert.movieId}:${alert.targetDate}:${newTargetShows.map((s) => s.id).sort().join(",")}`;
        const targetEvent: DetectedEvent = {
          dedupeKey,
          eventType: "movie_bookable",
          movie,
          shows: newTargetShows,
          venuesById: venuesSubset,
          bookingUrl: buildShowBookingUrl(newTargetShows[0]!.id),
          summary: `Target date ${alert.targetDate} open for ${movie.titleEn}: ${newTargetShows.length} show(s)`,
          isWatchlistHit: sub.watchlistMovieIds.includes(alert.movieId),
          targetDateHit: alert.targetDate
        };

        try {
          telegramCallsMade++;
          await input.telegram.sendDetectedEvent(targetEvent, sub.chatId);
          notificationsSent++;

          const mergedIds = Array.from(
            new Set([...alert.lastAlertedShowIds, ...newTargetShows.map((s) => s.id)])
          );
          await input.storage.updateDateAlertShowIds(alert.id, mergedIds);

          let chatSentSet = targetAlertedShowIdsByChat.get(sub.chatId);
          if (!chatSentSet) {
            chatSentSet = new Set<string>();
            targetAlertedShowIdsByChat.set(sub.chatId, chatSentSet);
          }
          for (const s of newTargetShows) {
            chatSentSet.add(s.id);
          }

          await input.storage.insertNotification({
            dedupeKey,
            eventType: "movie_bookable",
            movieId: movie.id,
            movieTitle: movie.titleEn,
            venueIds: Array.from(new Set(newTargetShows.map((s) => s.venueId))),
            showIds: newTargetShows.map((s) => s.id),
            summary: targetEvent.summary,
            bookingUrl: buildMovieUrl(movie.slug),
            status: "sent",
            errorMessage: null,
            createdAt: startedAt
          });
        } catch (err) {
          if (isPermanentChatError(err)) {
            await input.storage
              .updateSubscriber(sub.chatId, { isActive: false })
              .catch(() => {});
          }
        }
      }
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
                  watchlistMovieIds: [],
                  watchlistOnly: false,
                  preferredFormat: "all",
                  preferredTimeSlot: "all",
                  weekendOnly: false,
                  maxPriceBdt: null,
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
          if (
            sub.watchlistOnly &&
            !sub.watchlistMovieIds.includes(event.movie.id)
          ) {
            continue;
          }

          let subShows = event.shows;
          if (event.shows.length > 0) {
            const alreadyTargetAlerted = targetAlertedShowIdsByChat.get(sub.chatId);
            subShows = event.shows.filter(
              (s) =>
                matchesSubscriberShowFilters(s, sub) &&
                (!alreadyTargetAlerted || !alreadyTargetAlerted.has(s.id))
            );
            if (subShows.length === 0) {
              continue;
            }
          }

          const subEvent: DetectedEvent = {
            ...event,
            shows: subShows,
            isWatchlistHit: sub.watchlistMovieIds.includes(event.movie.id),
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
            if (isPermanentChatError(err)) {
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

    // Evaluate specific show watches ("Filling Fast" & sold-out -> reopened seat drops)
    const allWatches = await input.storage.getShowWatches();
    if (allWatches.length > 0 && currShows.length > 0) {
      const currShowMap = new Map(currShows.map((s) => [s.id, s]));
      const movieMap = new Map(currMovies.map((m) => [m.id, m]));
      const venueMap = new Map(venues.map((v) => [v.id, v]));
      const subMap = new Map(activeSubscribers.map((s) => [s.chatId, s]));
      const expiredWatchShowIds = Array.from(
        new Set(
          allWatches
            .filter((w) => !currShowMap.has(w.showId))
            .map((w) => w.showId)
        )
      );
      if (expiredWatchShowIds.length > 0) {
        await input.storage
          .deleteShowWatchesByShowIds(expiredWatchShowIds)
          .catch(() => {});
      }

      for (const watch of allWatches) {
        const show = currShowMap.get(watch.showId);
        if (!show) continue;
        const movie = movieMap.get(show.movieId);
        const venue = venueMap.get(show.venueId);
        const movieTitle = movie?.titleEn ?? "Star Cineplex Show";
        const venueLabel = venue
          ? `${venue.nameEn} (${venue.shortCode})`
          : show.venueId;
        const showUrl = buildShowBookingUrl(show.id);

        if (show.availableSeats <= 0 || !show.isBookable) {
          if (
            show.availableSeats <= 0 &&
            watch.lastAlertedState !== "sold_out"
          ) {
            await input.storage.upsertShowWatch({
              ...watch,
              lastAlertedState: "sold_out"
            });
          }
          continue;
        }

        if (!input.telegram || telegramCallsMade >= maxTelegramCallsPerRun) {
          continue;
        }

        const seatCount = subMap.get(watch.chatId)?.preferredSeatCount ?? settings.preferredSeatCount;

        if (watch.lastAlertedState === "sold_out") {
          const avail = await getCachedAvailability(show.id);
          const rec = avail ? findBestMiddleSeats(avail, seatCount) : null;
          const seatLine =
            rec && rec.bestOptions.length > 0
              ? `\n🎯 Best ${seatCount} seats: <b>${escapeHtml(rec.bestOptions[0]!.labels.join(", "))}</b>`
              : "";
          try {
            telegramCallsMade++;
            await input.telegram.sendSystemMessage(
              `🔓 <b>SEATS FREED UP</b>\n━━━━━━━━━━━━━━\n🎬 <b>${escapeHtml(movieTitle)}</b>\n━━━━━━━━━━━━━━\n🗓 <b>${escapeHtml(formatAlertDateLabel(show.showDate))}</b>\n<blockquote>📍 <b>${escapeHtml(venueLabel)}</b>\n🕒 <a href="${showUrl}">${escapeHtml(formatTime12h(show.showTime))}</a> (${show.availableSeats} seats)${seatLine}</blockquote>\n<i>Tap the time above to open its seat page</i>`,
              watch.chatId
            );
            notificationsSent++;
            await input.storage.upsertShowWatch({
              ...watch,
              lastAlertedState: "reopened"
            });
          } catch (err) {
            if (isPermanentChatError(err)) {
              await input.storage
                .deleteShowWatch(watch.chatId, watch.showId)
                .catch(() => {});
            }
          }
        } else if (
          show.availableSeats <= watch.lowSeatThreshold &&
          watch.lastAlertedState !== "low_seats"
        ) {
          const avail = await getCachedAvailability(show.id);
          const rec = avail ? findBestMiddleSeats(avail, seatCount) : null;
          const seatLine =
            rec && rec.bestOptions.length > 0
              ? `\n🎯 Best ${seatCount} seats: <b>${escapeHtml(rec.bestOptions[0]!.labels.join(", "))}</b>`
              : "";
          try {
            telegramCallsMade++;
            await input.telegram.sendSystemMessage(
              `🔥 <b>FILLING FAST · ${show.availableSeats} seats left</b>\n━━━━━━━━━━━━━━\n🎬 <b>${escapeHtml(movieTitle)}</b>\n━━━━━━━━━━━━━━\n🗓 <b>${escapeHtml(formatAlertDateLabel(show.showDate))}</b>\n<blockquote>📍 <b>${escapeHtml(venueLabel)}</b>\n🕒 <a href="${showUrl}">${escapeHtml(formatTime12h(show.showTime))}</a> 🔥${seatLine}</blockquote>\n<i>Tap the time above to open its seat page</i>`,
              watch.chatId
            );
            notificationsSent++;
            await input.storage.upsertShowWatch({
              ...watch,
              lastAlertedState: "low_seats"
            });
          } catch (err) {
            if (isPermanentChatError(err)) {
              await input.storage
                .deleteShowWatch(watch.chatId, watch.showId)
                .catch(() => {});
            }
          }
        }
      }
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
