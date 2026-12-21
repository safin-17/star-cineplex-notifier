import {
  buildShowBookingUrl,
  formatAlertDateLabel,
  formatSeatCountLabel,
  formatTime12h,
  getDhakaDateString,
  getSeatIntensity,
  getSeatIntensityIcon
} from "./bookability.js";
import {
  CONSECUTIVE_ERROR_ALERT_THRESHOLD,
  MAX_TELEGRAM_ALERTS_PER_RUN,
  VENUES_SYNC_INTERVAL_MS
} from "./constants.js";
import { detectChanges } from "./diff.js";
import type { ExternalNotifier } from "./external-alerts.js";
import {
  matchHighAlertShows,
  matchesSubscriberAlertFilters
} from "./filters.js";
import type { KicholeClient } from "./kichole.js";
import type {
  DetectedEvent,
  MonitorRunResult,
  NotificationRecord,
  SubscriberRecord
} from "./types.js";
import type { StorageAdapter } from "../db/interface.js";
import { isPermanentChatError, type TelegramNotifier } from "../telegram/client.js";
import { escapeHtml } from "../telegram/formatter.js";

export interface RunMonitorCheckInput {
  client: KicholeClient;
  storage: StorageAdapter;
  telegram?: TelegramNotifier | null;
  external?: ExternalNotifier | null;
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
          alertDisabledDates: [],
          alertAllowedDates: [],
          alertEmail: null,
          whatsappPhone: null,
          whatsappApiKey: null,
          ntfyTopic: null,
          highAlertDates: [],
          highAlertMovieIds: [],
          highAlertBranchIds: [],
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

    const maxTelegramCallsPerRun = 35;
    let telegramCallsMade = 0;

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
            : !defaultChatId
              ? [
                  {
                    chatId: "",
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
                    alertDisabledDates: [],
                    alertAllowedDates: [],
                    alertEmail: null,
                    whatsappPhone: null,
                    whatsappApiKey: null,
                    ntfyTopic: null,
                    highAlertDates: [],
                    highAlertMovieIds: [],
                    highAlertBranchIds: [],
                    notifyComingSoon: settings.notifyComingSoon,
                    notifyNewShowtime: settings.notifyNewShowtime,
                    notifyReopened: settings.notifyReopened,
                    isActive: true,
                    createdAt: startedAt,
                    updatedAt: startedAt
                  }
                ]
              : [];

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

          const highShows = matchHighAlertShows(event, sub, todayDhaka);
          const isHighHit = highShows.length > 0;

          if (
            event.eventType === "new_coming_soon" &&
            sub.alertAllowedDates.length > 0 &&
            !isHighHit
          ) {
            continue;
          }

          let subShows = event.shows;
          if (event.shows.length > 0) {
            const normalShows = event.shows.filter((s) =>
              matchesSubscriberAlertFilters(s, sub)
            );
            if (isHighHit) {
              const seenIds = new Set(normalShows.map((s) => s.id));
              subShows = [
                ...normalShows,
                ...highShows.filter((s) => !seenIds.has(s.id))
              ];
            } else {
              subShows = normalShows;
            }
            if (subShows.length === 0) {
              continue;
            }
          }

          const subEvent: DetectedEvent = {
            ...event,
            shows: subShows,
            isWatchlistHit: sub.watchlistMovieIds.includes(event.movie.id),
            isHighAlert: isHighHit,
            bookingUrl:
              subShows.length > 0
                ? buildShowBookingUrl(subShows[0]!.id)
                : event.bookingUrl
          };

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

          // Per-user High Alert routing to personal Email & WhatsApp
          if (isHighHit && input.external) {
            const highEvent: DetectedEvent = {
              ...event,
              shows: highShows,
              isHighAlert: true,
              bookingUrl: buildShowBookingUrl(highShows[0]!.id)
            };

            const toEmail =
              sub.alertEmail ||
              (sub.chatId === defaultChatId
                ? input.external.getDefaultEmailTo()
                : null);

            if (
              toEmail &&
              settings.emailAlertsEnabled &&
              input.external.canSendEmail()
            ) {
              const emailKey = `ext_email:${sub.chatId}:${event.dedupeKey}`;
              if (!(await input.storage.hasNotificationKey(emailKey))) {
                try {
                  await input.external.sendEmailEvent(highEvent, toEmail);
                  notificationsSent++;
                  await input.storage.insertNotification({
                    dedupeKey: emailKey,
                    eventType: "external_email",
                    movieId: event.movie.id,
                    movieTitle: event.movie.titleEn,
                    venueIds: Array.from(new Set(highShows.map((s) => s.venueId))),
                    showIds: highShows.map((s) => s.id),
                    summary: `High Alert email sent (${highShows.length} show(s))`,
                    bookingUrl: highEvent.bookingUrl,
                    status: "sent",
                    errorMessage: null,
                    createdAt: startedAt
                  });
                } catch (err) {
                  await input.storage.insertNotification({
                    dedupeKey: emailKey,
                    eventType: "external_email",
                    movieId: event.movie.id,
                    movieTitle: event.movie.titleEn,
                    venueIds: Array.from(new Set(highShows.map((s) => s.venueId))),
                    showIds: highShows.map((s) => s.id),
                    summary: `High Alert email failed (${highShows.length} show(s))`,
                    bookingUrl: highEvent.bookingUrl,
                    status: "failed",
                    errorMessage: err instanceof Error ? err.message : String(err),
                    createdAt: startedAt
                  });
                }
              }
            }

            const waCreds =
              sub.whatsappPhone && sub.whatsappApiKey
                ? { phone: sub.whatsappPhone, apikey: sub.whatsappApiKey }
                : sub.chatId === defaultChatId
                  ? input.external.getDefaultWhatsApp()
                  : null;

            if (waCreds && settings.whatsappAlertsEnabled) {
              const waKey = `ext_wa:${sub.chatId}:${event.dedupeKey}`;
              if (!(await input.storage.hasNotificationKey(waKey))) {
                try {
                  await input.external.sendWhatsAppEvent(highEvent, waCreds);
                  notificationsSent++;
                  await input.storage.insertNotification({
                    dedupeKey: waKey,
                    eventType: "external_whatsapp",
                    movieId: event.movie.id,
                    movieTitle: event.movie.titleEn,
                    venueIds: Array.from(new Set(highShows.map((s) => s.venueId))),
                    showIds: highShows.map((s) => s.id),
                    summary: `High Alert WhatsApp sent (${highShows.length} show(s))`,
                    bookingUrl: highEvent.bookingUrl,
                    status: "sent",
                    errorMessage: null,
                    createdAt: startedAt
                  });
                } catch (err) {
                  await input.storage.insertNotification({
                    dedupeKey: waKey,
                    eventType: "external_whatsapp",
                    movieId: event.movie.id,
                    movieTitle: event.movie.titleEn,
                    venueIds: Array.from(new Set(highShows.map((s) => s.venueId))),
                    showIds: highShows.map((s) => s.id),
                    summary: `High Alert WhatsApp failed (${highShows.length} show(s))`,
                    bookingUrl: highEvent.bookingUrl,
                    status: "failed",
                    errorMessage: err instanceof Error ? err.message : String(err),
                    createdAt: startedAt
                  });
                }
              }
            }

            const ntfyTopic =
              sub.ntfyTopic ||
              (sub.chatId === defaultChatId
                ? input.external.getDefaultNtfyTopic()
                : null);

            if (ntfyTopic && settings.ntfyAlertsEnabled) {
              const ntfyKey = `ext_ntfy:${sub.chatId}:${event.dedupeKey}`;
              if (!(await input.storage.hasNotificationKey(ntfyKey))) {
                try {
                  await input.external.sendNtfyEvent(highEvent, ntfyTopic);
                  notificationsSent++;
                  await input.storage.insertNotification({
                    dedupeKey: ntfyKey,
                    eventType: "external_ntfy",
                    movieId: event.movie.id,
                    movieTitle: event.movie.titleEn,
                    venueIds: Array.from(new Set(highShows.map((s) => s.venueId))),
                    showIds: highShows.map((s) => s.id),
                    summary: `High Alert ntfy sent (${highShows.length} show(s))`,
                    bookingUrl: highEvent.bookingUrl,
                    status: "sent",
                    errorMessage: null,
                    createdAt: startedAt
                  });
                } catch (err) {
                  await input.storage.insertNotification({
                    dedupeKey: ntfyKey,
                    eventType: "external_ntfy",
                    movieId: event.movie.id,
                    movieTitle: event.movie.titleEn,
                    venueIds: Array.from(new Set(highShows.map((s) => s.venueId))),
                    showIds: highShows.map((s) => s.id),
                    summary: `High Alert ntfy failed (${highShows.length} show(s))`,
                    bookingUrl: highEvent.bookingUrl,
                    status: "failed",
                    errorMessage: err instanceof Error ? err.message : String(err),
                    createdAt: startedAt
                  });
                }
              }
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

        if (!subMap.has(watch.chatId)) {
          const watchSub = await input.storage.getSubscriber(watch.chatId);
          if (watchSub && !watchSub.isActive) {
            continue;
          }
        }

        const icon = getSeatIntensityIcon(getSeatIntensity(show));
        const seatLabel = formatSeatCountLabel(show);

        if (watch.lastAlertedState === "sold_out") {
          try {
            telegramCallsMade++;
            await input.telegram.sendSystemMessage(
              `🔓 <b>SEATS FREED UP</b>\n━━━━━━━━━━━━━━\n🎬 <b>${escapeHtml(movieTitle)}</b>\n━━━━━━━━━━━━━━\n🗓 <b>${escapeHtml(formatAlertDateLabel(show.showDate))}</b>\n<blockquote>📍 <b>${escapeHtml(venueLabel)}</b>\n${icon} <a href="${showUrl}">${escapeHtml(formatTime12h(show.showTime))}</a> · ${escapeHtml(seatLabel)}</blockquote>\n<i>Tap the time above to book</i>`,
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
          try {
            telegramCallsMade++;
            await input.telegram.sendSystemMessage(
              `🔥 <b>FILLING FAST · ${show.availableSeats} seats left</b>\n━━━━━━━━━━━━━━\n🎬 <b>${escapeHtml(movieTitle)}</b>\n━━━━━━━━━━━━━━\n🗓 <b>${escapeHtml(formatAlertDateLabel(show.showDate))}</b>\n<blockquote>📍 <b>${escapeHtml(venueLabel)}</b>\n${icon} <a href="${showUrl}">${escapeHtml(formatTime12h(show.showTime))}</a> · ${escapeHtml(seatLabel)}</blockquote>\n<i>Tap the time above to book</i>`,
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
      input.telegram &&
      (!defaultChatId || activeSubscribers.some((s) => s.chatId === defaultChatId))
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
      const defaultChatId = input.telegram.getDefaultChatId?.();
      const ownerSub = defaultChatId
        ? await input.storage.getSubscriber(defaultChatId)
        : null;
      if (!ownerSub || ownerSub.isActive) {
        await input.telegram
          .sendSystemMessage(
            `⚠️ <b>Star Cineplex Monitor Alert</b>\n${nextErrorCount} consecutive API check failures.\nLast error: <code>${errorMessage.slice(0, 200)}</code>`
          )
          .catch(() => {});
      }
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
