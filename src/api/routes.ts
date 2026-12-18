import {
  buildMovieUrl,
  buildShowBookingUrl,
  formatTime12h,
  isComingSoonMovie,
  isShowCurrentlyBookable
} from "../core/bookability.js";
import type {
  ExternalAlertEnv,
  ExternalNotifier
} from "../core/external-alerts.js";
import type { KicholeClient } from "../core/kichole.js";
import { runMonitorCheck } from "../core/monitor.js";
import { findBestMiddleSeats } from "../core/seats.js";
import type { MonitorSettings, ShowRecord } from "../core/types.js";
import type { StorageAdapter } from "../db/interface.js";
import type { TelegramClient } from "../telegram/client.js";

export interface ApiEnv extends ExternalAlertEnv {
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  DASHBOARD_ADMIN_TOKEN?: string;
}

const ALLOWED_INTERVALS = new Set([1, 2, 3, 5, 10]);

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

function checkAdminAuth(request: Request, env: ApiEnv): Response | null {
  const expected = env.DASHBOARD_ADMIN_TOKEN;
  if (!expected) {
    return jsonResponse(
      { error: "DASHBOARD_ADMIN_TOKEN is not configured on this Worker" },
      503
    );
  }
  const auth = request.headers.get("Authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token || !constantTimeEqual(token, expected)) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }
  return null;
}

export async function handleApiRequest(
  request: Request,
  env: ApiEnv,
  storage: StorageAdapter,
  client: KicholeClient,
  telegram: TelegramClient | null,
  external: ExternalNotifier | null = null
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const telegramConfigured = Boolean(
    env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID
  );

  // GET /api/health or /api/overview
  if (
    request.method === "GET" &&
    (path === "/api/health" || path === "/api/overview")
  ) {
    const [settings, venues, movies, shows, recentRuns, activeSubs] =
      await Promise.all([
        storage.getSettings(),
        storage.getVenues(),
        storage.getMovies(),
        storage.getShows(),
        storage.getRecentCheckRuns(15),
        storage.getActiveSubscribers()
      ]);

    const nowMs = Date.now();
    const bookableShows = shows.filter((s) => isShowCurrentlyBookable(s, nowMs));
    const bookableMovieIds = new Set(bookableShows.map((s) => s.movieId));
    const comingSoonMovies = movies.filter(
      (m) => !bookableMovieIds.has(m.id) && isComingSoonMovie(m)
    );

    const upcomingSpotlight = [...comingSoonMovies]
      .sort((a, b) =>
        (a.localReleaseDate ?? a.releaseDate ?? "9999").localeCompare(
          b.localReleaseDate ?? b.releaseDate ?? "9999"
        )
      )
      .map((m) => ({
        id: m.id,
        titleEn: m.titleEn,
        slug: m.slug,
        posterUrl: m.posterUrl,
        releaseDate: m.localReleaseDate ?? m.releaseDate,
        movieUrl: buildMovieUrl(m.slug)
      }));

    return jsonResponse({
      service: "star-cineplex-notifier",
      status: settings.enabled ? "active" : "paused",
      enabled: settings.enabled,
      telegramConfigured,
      adminAuthRequired: true,
      intervalMinutes: settings.intervalMinutes,
      visibilityHorizonDays: settings.visibilityHorizonDays,
      lastSuccessfulCheckAt: settings.lastSuccessfulCheckAt,
      lastDetectedUpdateAt: settings.lastDetectedUpdateAt,
      consecutiveErrors: settings.consecutiveErrors,
      preferredBranchIds: settings.preferredBranchIds,
      venues,
      counts: {
        venues: venues.length,
        totalMovies: movies.length,
        bookableMovies: bookableMovieIds.size,
        comingSoonMovies: comingSoonMovies.length,
        totalShows: shows.length,
        bookableShows: bookableShows.length,
        activeSubscribers: activeSubs.length
      },
      upcomingSpotlight,
      recentRuns
    });
  }

  // GET /api/movies
  if (request.method === "GET" && path === "/api/movies") {
    const [venues, movies, shows] = await Promise.all([
      storage.getVenues(),
      storage.getMovies(),
      storage.getShows()
    ]);

    const venueMap = new Map(venues.map((v) => [v.id, v]));
    const showsByMovie = new Map<string, ShowRecord[]>();
    for (const s of shows) {
      const list = showsByMovie.get(s.movieId) ?? [];
      list.push(s);
      showsByMovie.set(s.movieId, list);
    }

    const nowMs = Date.now();
    const enriched = movies.map((m) => {
      const mShows = showsByMovie.get(m.id) ?? [];
      const bookable = mShows.filter((s) => isShowCurrentlyBookable(s, nowMs));
      const totalAvailableSeats = bookable.reduce(
        (sum, s) => sum + s.availableSeats,
        0
      );

      const minPrices = bookable
        .map((s) => s.minPriceBdt)
        .filter((p): p is number => p !== null);
      const maxPrices = bookable
        .map((s) => s.maxPriceBdt)
        .filter((p): p is number => p !== null);

      const releaseStatus: "bookable" | "coming_soon" | "inactive" =
        bookable.length > 0
          ? "bookable"
          : isComingSoonMovie(m)
            ? "coming_soon"
            : "inactive";

      // Group shows by branch
      const byVenue = new Map<string, ShowRecord[]>();
      for (const s of mShows) {
        const list = byVenue.get(s.venueId) ?? [];
        list.push(s);
        byVenue.set(s.venueId, list);
      }

      const showsByBranch = Array.from(byVenue.entries())
        .map(([venueId, vShows]) => {
          const venue = venueMap.get(venueId);
          const sorted = [...vShows].sort((a, b) => {
            if (a.showDate !== b.showDate) {
              return a.showDate.localeCompare(b.showDate);
            }
            return a.showTime.localeCompare(b.showTime);
          });
          return {
            venueId,
            shortCode: venue?.shortCode ?? venueId,
            venueName: venue?.nameEn ?? venueId,
            cityName: venue?.cityName ?? "",
            shows: sorted.map((s) => ({
              id: s.id,
              showDate: s.showDate,
              showTime: s.showTime,
              time12h: formatTime12h(s.showTime),
              format: s.format,
              availableSeats: s.availableSeats,
              totalSeats: s.totalSeats,
              minPriceBdt: s.minPriceBdt,
              maxPriceBdt: s.maxPriceBdt,
              isBookable: isShowCurrentlyBookable(s, nowMs),
              bookingUrl: buildShowBookingUrl(s.id)
            }))
          };
        })
        .sort((a, b) => a.shortCode.localeCompare(b.shortCode));

      return {
        id: m.id,
        slug: m.slug,
        titleEn: m.titleEn,
        titleBn: m.titleBn,
        posterUrl: m.posterUrl,
        certificate: m.certificate,
        releaseDate: m.localReleaseDate ?? m.releaseDate,
        genres: m.genres,
        duration: m.duration,
        releaseStatus,
        bookableShowsCount: bookable.length,
        totalAvailableSeats,
        minPriceBdt: minPrices.length > 0 ? Math.min(...minPrices) : null,
        maxPriceBdt: maxPrices.length > 0 ? Math.max(...maxPrices) : null,
        movieUrl: buildMovieUrl(m.slug),
        showsByBranch
      };
    });

    // Sort: bookable first (by show count desc), then coming_soon (by releaseDate asc), then inactive
    const rank = { bookable: 0, coming_soon: 1, inactive: 2 };
    enriched.sort((a, b) => {
      if (rank[a.releaseStatus] !== rank[b.releaseStatus]) {
        return rank[a.releaseStatus] - rank[b.releaseStatus];
      }
      if (a.releaseStatus === "bookable") {
        return b.bookableShowsCount - a.bookableShowsCount;
      }
      return (a.releaseDate ?? "9999").localeCompare(b.releaseDate ?? "9999");
    });

    return jsonResponse({ venues, movies: enriched });
  }

  // GET /api/notifications
  if (request.method === "GET" && path === "/api/notifications") {
    const notifications = await storage.getRecentNotifications(100);
    return jsonResponse({ notifications });
  }

  // GET /api/settings
  if (request.method === "GET" && path === "/api/settings") {
    const [settings, venues] = await Promise.all([
      storage.getSettings(),
      storage.getVenues()
    ]);
    return jsonResponse({
      settings,
      venues,
      telegramConfigured,
      external: {
        emailConfigured: external?.isEmailConfigured() ?? false,
        emailProvider: external?.getEmailProvider() ?? null,
        whatsappConfigured: external?.isWhatsAppConfigured() ?? false
      }
    });
  }

  // GET /api/shows/:showId/best-seats
  const bestSeatsMatch = /^\/api\/shows\/([^/]+)\/best-seats$/.exec(path);
  if (request.method === "GET" && bestSeatsMatch) {
    const showId = decodeURIComponent(bestSeatsMatch[1]!);
    const settings = await storage.getSettings();
    const rawCount = url.searchParams.get("count");
    const count = rawCount ? Number(rawCount) : settings.preferredSeatCount;
    const seatCount = Number.isFinite(count)
      ? Math.min(6, Math.max(1, Math.trunc(count)))
      : settings.preferredSeatCount;

    const avail = await client.fetchShowAvailability(showId);
    if (!avail) {
      return jsonResponse(
        { error: "Show availability could not be loaded" },
        404
      );
    }

    const rec = findBestMiddleSeats(avail, seatCount);
    return jsonResponse({
      ok: true,
      ...rec,
      bookingUrl: buildShowBookingUrl(showId)
    });
  }

  // POST /api/auth/verify
  if (request.method === "POST" && path === "/api/auth/verify") {
    const authErr = checkAdminAuth(request, env);
    if (authErr) return authErr;
    return jsonResponse({ ok: true });
  }

  // PATCH /api/settings
  if (request.method === "PATCH" && path === "/api/settings") {
    const authErr = checkAdminAuth(request, env);
    if (authErr) return authErr;

    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== "object") {
      return jsonResponse({ error: "Invalid JSON body" }, 400);
    }

    const patch: Partial<MonitorSettings> = {};

    if ("enabled" in body) {
      if (typeof body.enabled !== "boolean") {
        return jsonResponse({ error: "enabled must be boolean" }, 400);
      }
      patch.enabled = body.enabled;
    }

    if ("intervalMinutes" in body) {
      const iv = Number(body.intervalMinutes);
      if (!ALLOWED_INTERVALS.has(iv)) {
        return jsonResponse(
          { error: "intervalMinutes must be one of 1, 2, 3, 5, 10" },
          400
        );
      }
      patch.intervalMinutes = iv;
    }

    if ("preferredSeatCount" in body) {
      const sc = Number(body.preferredSeatCount);
      if (!Number.isInteger(sc) || sc < 1 || sc > 6) {
        return jsonResponse(
          { error: "preferredSeatCount must be an integer between 1 and 6" },
          400
        );
      }
      patch.preferredSeatCount = sc;
    }

    if ("preferredBranchIds" in body) {
      if (!Array.isArray(body.preferredBranchIds)) {
        return jsonResponse(
          { error: "preferredBranchIds must be an array" },
          400
        );
      }
      const venues = await storage.getVenues();
      const validIds = new Set(venues.map((v) => v.id));
      const requested = Array.from(
        new Set(
          body.preferredBranchIds.filter(
            (id): id is string => typeof id === "string" && validIds.has(id)
          )
        )
      );
      patch.preferredBranchIds =
        venues.length > 0 && requested.length >= venues.length ? [] : requested;
    }

    if ("notifyComingSoon" in body) {
      if (typeof body.notifyComingSoon !== "boolean") {
        return jsonResponse({ error: "notifyComingSoon must be boolean" }, 400);
      }
      patch.notifyComingSoon = body.notifyComingSoon;
    }

    if ("notifyNewShowtime" in body) {
      if (typeof body.notifyNewShowtime !== "boolean") {
        return jsonResponse({ error: "notifyNewShowtime must be boolean" }, 400);
      }
      patch.notifyNewShowtime = body.notifyNewShowtime;
    }

    if ("notifyReopened" in body) {
      if (typeof body.notifyReopened !== "boolean") {
        return jsonResponse({ error: "notifyReopened must be boolean" }, 400);
      }
      patch.notifyReopened = body.notifyReopened;
    }

    if ("emailAlertsEnabled" in body) {
      if (typeof body.emailAlertsEnabled !== "boolean") {
        return jsonResponse(
          { error: "emailAlertsEnabled must be boolean" },
          400
        );
      }
      patch.emailAlertsEnabled = body.emailAlertsEnabled;
    }

    if ("whatsappAlertsEnabled" in body) {
      if (typeof body.whatsappAlertsEnabled !== "boolean") {
        return jsonResponse(
          { error: "whatsappAlertsEnabled must be boolean" },
          400
        );
      }
      patch.whatsappAlertsEnabled = body.whatsappAlertsEnabled;
    }

    if ("externalAlertDates" in body) {
      if (!Array.isArray(body.externalAlertDates)) {
        return jsonResponse(
          { error: "externalAlertDates must be an array of YYYY-MM-DD" },
          400
        );
      }
      const validDates = Array.from(
        new Set(
          body.externalAlertDates.filter(
            (d): d is string =>
              typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.trim())
          )
        )
      ).sort();
      patch.externalAlertDates = validDates;
    }

    const updated = await storage.updateSettings(patch);
    if (env.TELEGRAM_CHAT_ID) {
      await storage
        .updateSubscriber(env.TELEGRAM_CHAT_ID, {
          preferredBranchIds: updated.preferredBranchIds,
          preferredSeatCount: updated.preferredSeatCount,
          notifyComingSoon: updated.notifyComingSoon,
          notifyNewShowtime: updated.notifyNewShowtime,
          notifyReopened: updated.notifyReopened
        })
        .catch(() => {});
    }
    return jsonResponse({ ok: true, settings: updated });
  }

  // POST /api/check
  if (request.method === "POST" && path === "/api/check") {
    const authErr = checkAdminAuth(request, env);
    if (authErr) return authErr;

    const result = await runMonitorCheck({
      client,
      storage,
      telegram,
      external,
      forceRun: true
    });
    return jsonResponse({ ok: result.status !== "error", result });
  }

  // POST /api/external/test
  if (request.method === "POST" && path === "/api/external/test") {
    const authErr = checkAdminAuth(request, env);
    if (authErr) return authErr;

    const body = (await request.json().catch(() => null)) as {
      channel?: string;
    } | null;
    const channel = body?.channel;
    if (!external) {
      return jsonResponse({ error: "External alerts not initialized" }, 503);
    }

    try {
      if (channel === "email") {
        if (!external.isEmailConfigured()) {
          return jsonResponse(
            { ok: false, error: "Email secrets are not configured on Worker" },
            400
          );
        }
        await external.sendTestEmail();
        return jsonResponse({ ok: true, channel: "email" });
      }
      if (channel === "whatsapp") {
        if (!external.isWhatsAppConfigured()) {
          return jsonResponse(
            { ok: false, error: "CallMeBot WhatsApp secrets are not configured on Worker" },
            400
          );
        }
        await external.sendTestWhatsApp();
        return jsonResponse({ ok: true, channel: "whatsapp" });
      }
      return jsonResponse({ error: "channel must be 'email' or 'whatsapp'" }, 400);
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        502
      );
    }
  }

  // POST /api/telegram/test
  if (request.method === "POST" && path === "/api/telegram/test") {
    const authErr = checkAdminAuth(request, env);
    if (authErr) return authErr;

    if (!telegram) {
      return jsonResponse({ error: "Telegram secrets not configured" }, 503);
    }

    try {
      await telegram.sendSystemMessage(
        "✅ <b>Dashboard Test Alert</b>\nYour Star Cineplex Notifier dashboard is connected to Telegram."
      );
      return jsonResponse({ ok: true });
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        502
      );
    }
  }

  return jsonResponse({ error: "Not found" }, 404);
}
