import type {
  CheckRunRecord,
  FormatFilter,
  MonitorSettings,
  MovieRecord,
  NotificationRecord,
  ShowRecord,
  ShowWatchRecord,
  SubscriberRecord,
  TimeSlotFilter,
  VenueRecord
} from "../core/types.js";
import type { StorageAdapter } from "./interface.js";

const DEFAULT_SETTINGS: MonitorSettings = {
  enabled: true,
  intervalMinutes: 5,
  preferredBranchIds: [],
  preferredSeatCount: 2,
  notifyComingSoon: true,
  notifyNewShowtime: true,
  notifyReopened: true,
  isSeeded: false,
  lastSuccessfulCheckAt: null,
  lastDetectedUpdateAt: null,
  lastVenuesSyncAt: null,
  visibilityHorizonDays: 2,
  consecutiveErrors: 0,
  externalAlertDates: [],
  emailAlertsEnabled: true,
  whatsappAlertsEnabled: true,
  ntfyAlertsEnabled: true
};

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function parseBool(val: string | undefined, fallback: boolean): boolean {
  if (val === undefined || val === "") return fallback;
  return val === "true" || val === "1";
}

function parseIntOrNull(val: string | undefined, fallback: number | null): number | null {
  if (val === undefined || val === "") return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function parseJsonStringArray(val: string | undefined): string[] {
  if (!val) return [];
  try {
    const parsed = JSON.parse(val);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string")
      : [];
  } catch {
    return [];
  }
}

export class D1StorageAdapter implements StorageAdapter {
  constructor(private readonly db: D1Database) {}

  async getSettings(): Promise<MonitorSettings> {
    const { results } = await this.db
      .prepare("SELECT key, value FROM settings")
      .all<{ key: string; value: string }>();

    const map = new Map<string, string>();
    for (const row of results) {
      map.set(row.key, row.value);
    }

    return {
      enabled: parseBool(map.get("enabled"), DEFAULT_SETTINGS.enabled),
      intervalMinutes:
        parseIntOrNull(
          map.get("interval_minutes"),
          DEFAULT_SETTINGS.intervalMinutes
        ) ?? 5,
      preferredBranchIds: parseJsonStringArray(map.get("preferred_branch_ids")),
      preferredSeatCount: Math.min(
        6,
        Math.max(
          1,
          parseIntOrNull(
            map.get("preferred_seat_count"),
            DEFAULT_SETTINGS.preferredSeatCount
          ) ?? 2
        )
      ),
      notifyComingSoon: parseBool(
        map.get("notify_coming_soon"),
        DEFAULT_SETTINGS.notifyComingSoon
      ),
      notifyNewShowtime: parseBool(
        map.get("notify_new_showtime"),
        DEFAULT_SETTINGS.notifyNewShowtime
      ),
      notifyReopened: parseBool(
        map.get("notify_reopened"),
        DEFAULT_SETTINGS.notifyReopened
      ),
      isSeeded: parseBool(map.get("is_seeded"), DEFAULT_SETTINGS.isSeeded),
      lastSuccessfulCheckAt: map.get("last_successful_check_at") || null,
      lastDetectedUpdateAt: map.get("last_detected_update_at") || null,
      lastVenuesSyncAt: map.get("last_venues_sync_at") || null,
      visibilityHorizonDays: parseIntOrNull(
        map.get("visibility_horizon_days"),
        DEFAULT_SETTINGS.visibilityHorizonDays
      ),
      consecutiveErrors:
        parseIntOrNull(map.get("consecutive_errors"), 0) ?? 0,
      externalAlertDates: parseJsonStringArray(map.get("external_alert_dates")),
      emailAlertsEnabled: parseBool(
        map.get("email_alerts_enabled"),
        DEFAULT_SETTINGS.emailAlertsEnabled
      ),
      whatsappAlertsEnabled: parseBool(
        map.get("whatsapp_alerts_enabled"),
        DEFAULT_SETTINGS.whatsappAlertsEnabled
      ),
      ntfyAlertsEnabled: parseBool(
        map.get("ntfy_alerts_enabled"),
        DEFAULT_SETTINGS.ntfyAlertsEnabled
      )
    };
  }

  async updateSettings(
    patch: Partial<MonitorSettings>
  ): Promise<MonitorSettings> {
    const nowIso = new Date().toISOString();
    const entries: Array<[string, string]> = [];

    if (patch.enabled !== undefined) {
      entries.push(["enabled", patch.enabled ? "true" : "false"]);
    }
    if (patch.intervalMinutes !== undefined) {
      entries.push(["interval_minutes", String(patch.intervalMinutes)]);
    }
    if (patch.preferredBranchIds !== undefined) {
      entries.push([
        "preferred_branch_ids",
        JSON.stringify(patch.preferredBranchIds)
      ]);
    }
    if (patch.preferredSeatCount !== undefined) {
      const clamped = Math.min(6, Math.max(1, Math.trunc(patch.preferredSeatCount)));
      entries.push(["preferred_seat_count", String(clamped)]);
    }
    if (patch.notifyComingSoon !== undefined) {
      entries.push([
        "notify_coming_soon",
        patch.notifyComingSoon ? "true" : "false"
      ]);
    }
    if (patch.notifyNewShowtime !== undefined) {
      entries.push([
        "notify_new_showtime",
        patch.notifyNewShowtime ? "true" : "false"
      ]);
    }
    if (patch.notifyReopened !== undefined) {
      entries.push(["notify_reopened", patch.notifyReopened ? "true" : "false"]);
    }
    if (patch.isSeeded !== undefined) {
      entries.push(["is_seeded", patch.isSeeded ? "true" : "false"]);
    }
    if (patch.lastSuccessfulCheckAt !== undefined) {
      entries.push([
        "last_successful_check_at",
        patch.lastSuccessfulCheckAt ?? ""
      ]);
    }
    if (patch.lastDetectedUpdateAt !== undefined) {
      entries.push([
        "last_detected_update_at",
        patch.lastDetectedUpdateAt ?? ""
      ]);
    }
    if (patch.lastVenuesSyncAt !== undefined) {
      entries.push(["last_venues_sync_at", patch.lastVenuesSyncAt ?? ""]);
    }
    if (patch.visibilityHorizonDays !== undefined) {
      entries.push([
        "visibility_horizon_days",
        patch.visibilityHorizonDays === null
          ? ""
          : String(patch.visibilityHorizonDays)
      ]);
    }
    if (patch.consecutiveErrors !== undefined) {
      entries.push(["consecutive_errors", String(patch.consecutiveErrors)]);
    }
    if (patch.externalAlertDates !== undefined) {
      entries.push([
        "external_alert_dates",
        JSON.stringify(patch.externalAlertDates)
      ]);
    }
    if (patch.emailAlertsEnabled !== undefined) {
      entries.push([
        "email_alerts_enabled",
        patch.emailAlertsEnabled ? "true" : "false"
      ]);
    }
    if (patch.whatsappAlertsEnabled !== undefined) {
      entries.push([
        "whatsapp_alerts_enabled",
        patch.whatsappAlertsEnabled ? "true" : "false"
      ]);
    }
    if (patch.ntfyAlertsEnabled !== undefined) {
      entries.push([
        "ntfy_alerts_enabled",
        patch.ntfyAlertsEnabled ? "true" : "false"
      ]);
    }

    if (entries.length > 0) {
      const stmts = entries.map(([key, value]) =>
        this.db
          .prepare(
            "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
          )
          .bind(key, value, nowIso)
      );
      await this.db.batch(stmts);
    }

    return this.getSettings();
  }

  async getVenues(): Promise<VenueRecord[]> {
    const { results } = await this.db
      .prepare(
        "SELECT id, short_code, name_en, name_bn, slug, city_name, address_en, is_active, updated_at FROM venues ORDER BY short_code ASC"
      )
      .all<{
        id: string;
        short_code: string;
        name_en: string;
        name_bn: string;
        slug: string;
        city_name: string;
        address_en: string;
        is_active: number;
        updated_at: string;
      }>();

    return results.map((r) => ({
      id: r.id,
      shortCode: r.short_code,
      nameEn: r.name_en,
      nameBn: r.name_bn,
      slug: r.slug,
      cityName: r.city_name,
      addressEn: r.address_en,
      isActive: r.is_active === 1,
      updatedAt: r.updated_at
    }));
  }

  async upsertVenues(venues: VenueRecord[]): Promise<void> {
    if (venues.length === 0) return;

    // Multi-row upsert (max 20 rows per statement) to stay well within D1's 50-query/invocation cap
    const stmts: D1PreparedStatement[] = [];
    for (const chunk of chunkArray(venues, 10)) {
      const placeholders = chunk
        .map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .join(", ");
      const params: unknown[] = [];
      for (const v of chunk) {
        params.push(
          v.id,
          v.shortCode,
          v.nameEn,
          v.nameBn,
          v.slug,
          v.cityName,
          v.addressEn,
          v.isActive ? 1 : 0,
          v.updatedAt
        );
      }
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO venues (id, short_code, name_en, name_bn, slug, city_name, address_en, is_active, updated_at)
             VALUES ${placeholders}
             ON CONFLICT(id) DO UPDATE SET
               short_code = excluded.short_code,
               name_en = excluded.name_en,
               name_bn = excluded.name_bn,
               slug = excluded.slug,
               city_name = excluded.city_name,
               address_en = excluded.address_en,
               is_active = excluded.is_active,
               updated_at = excluded.updated_at`
          )
          .bind(...params)
      );
    }

    for (const batch of chunkArray(stmts, 20)) {
      await this.db.batch(batch);
    }
  }

  async getMovies(): Promise<MovieRecord[]> {
    const { results } = await this.db
      .prepare(
        "SELECT id, slug, title_en, title_bn, synopsis_en, poster_url, trailer_url, release_date, local_release_date, bd_release_mode, release_classification, language, certificate, genres_json, duration, first_seen_at, last_seen_at, was_ever_bookable FROM movies"
      )
      .all<{
        id: string;
        slug: string;
        title_en: string;
        title_bn: string;
        synopsis_en: string;
        poster_url: string | null;
        trailer_url: string | null;
        release_date: string | null;
        local_release_date: string | null;
        bd_release_mode: string | null;
        release_classification: string;
        language: string;
        certificate: string;
        genres_json: string;
        duration: number;
        first_seen_at: string;
        last_seen_at: string;
        was_ever_bookable: number;
      }>();

    return results.map((r) => ({
      id: r.id,
      slug: r.slug,
      titleEn: r.title_en,
      titleBn: r.title_bn,
      synopsisEn: r.synopsis_en ?? "",
      posterUrl: r.poster_url,
      trailerUrl: r.trailer_url ?? null,
      releaseDate: r.release_date,
      localReleaseDate: r.local_release_date,
      bdReleaseMode: r.bd_release_mode,
      releaseClassification: r.release_classification,
      language: r.language,
      certificate: r.certificate ?? "",
      genres: parseJsonStringArray(r.genres_json),
      duration: r.duration,
      firstSeenAt: r.first_seen_at,
      lastSeenAt: r.last_seen_at,
      wasEverBookable: r.was_ever_bookable === 1
    }));
  }

  async upsertMovies(movies: MovieRecord[]): Promise<void> {
    if (movies.length === 0) return;

    // 18 cols * 5 rows = 90 bound params (D1 max 100 params per query)
    const stmts: D1PreparedStatement[] = [];
    for (const chunk of chunkArray(movies, 5)) {
      const placeholders = chunk
        .map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .join(", ");
      const params: unknown[] = [];
      for (const m of chunk) {
        params.push(
          m.id,
          m.slug,
          m.titleEn,
          m.titleBn,
          m.synopsisEn,
          m.posterUrl,
          m.trailerUrl,
          m.releaseDate,
          m.localReleaseDate,
          m.bdReleaseMode,
          m.releaseClassification,
          m.language,
          m.certificate,
          JSON.stringify(m.genres),
          m.duration,
          m.firstSeenAt,
          m.lastSeenAt,
          m.wasEverBookable ? 1 : 0
        );
      }
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO movies (id, slug, title_en, title_bn, synopsis_en, poster_url, trailer_url, release_date, local_release_date, bd_release_mode, release_classification, language, certificate, genres_json, duration, first_seen_at, last_seen_at, was_ever_bookable)
             VALUES ${placeholders}
             ON CONFLICT(id) DO UPDATE SET
               slug = excluded.slug,
               title_en = excluded.title_en,
               title_bn = excluded.title_bn,
               synopsis_en = excluded.synopsis_en,
               poster_url = excluded.poster_url,
               trailer_url = excluded.trailer_url,
               release_date = excluded.release_date,
               local_release_date = excluded.local_release_date,
               bd_release_mode = excluded.bd_release_mode,
               release_classification = excluded.release_classification,
               language = excluded.language,
               certificate = excluded.certificate,
               genres_json = excluded.genres_json,
               duration = excluded.duration,
               last_seen_at = excluded.last_seen_at,
               was_ever_bookable = MAX(movies.was_ever_bookable, excluded.was_ever_bookable)`
          )
          .bind(...params)
      );
    }

    for (const batch of chunkArray(stmts, 20)) {
      await this.db.batch(batch);
    }
  }

  async getShows(): Promise<ShowRecord[]> {
    const { results } = await this.db
      .prepare(
        "SELECT id, movie_id, venue_id, show_date, show_time, format, language, status, sales_channel, total_seats, available_seats, online_seats, cutoff_minutes, min_price_bdt, max_price_bdt, is_bookable, first_seen_at, last_seen_at, last_bookable_at FROM shows"
      )
      .all<{
        id: string;
        movie_id: string;
        venue_id: string;
        show_date: string;
        show_time: string;
        format: string;
        language: string;
        status: string;
        sales_channel: string;
        total_seats: number;
        available_seats: number;
        online_seats: number;
        cutoff_minutes: number;
        min_price_bdt: number | null;
        max_price_bdt: number | null;
        is_bookable: number;
        first_seen_at: string;
        last_seen_at: string;
        last_bookable_at: string | null;
      }>();

    return results.map((r) => ({
      id: r.id,
      movieId: r.movie_id,
      venueId: r.venue_id,
      showDate: r.show_date,
      showTime: r.show_time,
      format: r.format,
      language: r.language,
      status: r.status,
      salesChannel: r.sales_channel,
      totalSeats: r.total_seats,
      availableSeats: r.available_seats,
      onlineSeats: r.online_seats,
      cutoffMinutes: r.cutoff_minutes,
      minPriceBdt: r.min_price_bdt,
      maxPriceBdt: r.max_price_bdt,
      isBookable: r.is_bookable === 1,
      firstSeenAt: r.first_seen_at,
      lastSeenAt: r.last_seen_at,
      lastBookableAt: r.last_bookable_at
    }));
  }

  async upsertShows(shows: ShowRecord[]): Promise<void> {
    if (shows.length === 0) return;

    // 19 cols * 5 rows = 95 bound params (D1 max 100 params per query)
    const stmts: D1PreparedStatement[] = [];
    for (const chunk of chunkArray(shows, 5)) {
      const placeholders = chunk
        .map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .join(", ");
      const params: unknown[] = [];
      for (const s of chunk) {
        params.push(
          s.id,
          s.movieId,
          s.venueId,
          s.showDate,
          s.showTime,
          s.format,
          s.language,
          s.status,
          s.salesChannel,
          s.totalSeats,
          s.availableSeats,
          s.onlineSeats,
          s.cutoffMinutes,
          s.minPriceBdt,
          s.maxPriceBdt,
          s.isBookable ? 1 : 0,
          s.firstSeenAt,
          s.lastSeenAt,
          s.lastBookableAt
        );
      }
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO shows (id, movie_id, venue_id, show_date, show_time, format, language, status, sales_channel, total_seats, available_seats, online_seats, cutoff_minutes, min_price_bdt, max_price_bdt, is_bookable, first_seen_at, last_seen_at, last_bookable_at)
             VALUES ${placeholders}
             ON CONFLICT(id) DO UPDATE SET
               movie_id = excluded.movie_id,
               venue_id = excluded.venue_id,
               show_date = excluded.show_date,
               show_time = excluded.show_time,
               format = excluded.format,
               language = excluded.language,
               status = excluded.status,
               sales_channel = excluded.sales_channel,
               total_seats = excluded.total_seats,
               available_seats = excluded.available_seats,
               online_seats = excluded.online_seats,
               cutoff_minutes = excluded.cutoff_minutes,
               min_price_bdt = excluded.min_price_bdt,
               max_price_bdt = excluded.max_price_bdt,
               is_bookable = excluded.is_bookable,
               last_seen_at = excluded.last_seen_at,
               last_bookable_at = COALESCE(excluded.last_bookable_at, shows.last_bookable_at)`
          )
          .bind(...params)
      );
    }

    for (const batch of chunkArray(stmts, 20)) {
      await this.db.batch(batch);
    }
  }

  async deleteShows(showIds: string[]): Promise<void> {
    if (showIds.length === 0) return;

    const stmts = chunkArray(showIds, 50).map((chunk) => {
      const placeholders = chunk.map(() => "?").join(", ");
      return this.db
        .prepare(`DELETE FROM shows WHERE id IN (${placeholders})`)
        .bind(...chunk);
    });

    for (const batch of chunkArray(stmts, 20)) {
      await this.db.batch(batch);
    }
  }

  async hasNotificationKey(dedupeKey: string): Promise<boolean> {
    const row = await this.db
      .prepare("SELECT 1 as found FROM notifications WHERE dedupe_key = ? LIMIT 1")
      .bind(dedupeKey)
      .first<{ found: number }>();
    return row !== null;
  }

  async insertNotification(record: NotificationRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO notifications (dedupe_key, event_type, movie_id, movie_title, venue_ids_json, show_ids_json, summary, booking_url, status, error_message, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(dedupe_key) DO NOTHING`
      )
      .bind(
        record.dedupeKey,
        record.eventType,
        record.movieId,
        record.movieTitle,
        JSON.stringify(record.venueIds),
        JSON.stringify(record.showIds),
        record.summary,
        record.bookingUrl,
        record.status,
        record.errorMessage,
        record.createdAt
      )
      .run();
  }

  async getRecentNotifications(limit = 50): Promise<NotificationRecord[]> {
    const { results } = await this.db
      .prepare(
        "SELECT id, dedupe_key, event_type, movie_id, movie_title, venue_ids_json, show_ids_json, summary, booking_url, status, error_message, created_at FROM notifications ORDER BY id DESC LIMIT ?"
      )
      .bind(limit)
      .all<{
        id: number;
        dedupe_key: string;
        event_type: NotificationRecord["eventType"];
        movie_id: string;
        movie_title: string;
        venue_ids_json: string;
        show_ids_json: string;
        summary: string;
        booking_url: string;
        status: NotificationRecord["status"];
        error_message: string | null;
        created_at: string;
      }>();

    return results.map((r) => ({
      id: r.id,
      dedupeKey: r.dedupe_key,
      eventType: r.event_type,
      movieId: r.movie_id,
      movieTitle: r.movie_title,
      venueIds: parseJsonStringArray(r.venue_ids_json),
      showIds: parseJsonStringArray(r.show_ids_json),
      summary: r.summary,
      bookingUrl: r.booking_url,
      status: r.status,
      errorMessage: r.error_message,
      createdAt: r.created_at
    }));
  }

  async insertCheckRun(record: CheckRunRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO check_runs (started_at, finished_at, duration_ms, status, movies_count, shows_count, bookable_shows_count, events_detected, notifications_sent, error_message)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        record.startedAt,
        record.finishedAt,
        record.durationMs,
        record.status,
        record.moviesCount,
        record.showsCount,
        record.bookableShowsCount,
        record.eventsDetected,
        record.notificationsSent,
        record.errorMessage
      )
      .run();
  }

  async getRecentCheckRuns(limit = 30): Promise<CheckRunRecord[]> {
    const { results } = await this.db
      .prepare(
        "SELECT id, started_at, finished_at, duration_ms, status, movies_count, shows_count, bookable_shows_count, events_detected, notifications_sent, error_message FROM check_runs ORDER BY id DESC LIMIT ?"
      )
      .bind(limit)
      .all<{
        id: number;
        started_at: string;
        finished_at: string;
        duration_ms: number;
        status: CheckRunRecord["status"];
        movies_count: number;
        shows_count: number;
        bookable_shows_count: number;
        events_detected: number;
        notifications_sent: number;
        error_message: string | null;
      }>();

    return results.map((r) => ({
      id: r.id,
      startedAt: r.started_at,
      finishedAt: r.finished_at,
      durationMs: r.duration_ms,
      status: r.status,
      moviesCount: r.movies_count,
      showsCount: r.shows_count,
      bookableShowsCount: r.bookable_shows_count,
      eventsDetected: r.events_detected,
      notificationsSent: r.notifications_sent,
      errorMessage: r.error_message
    }));
  }

  async pruneOldLogs(keepLimit = 500): Promise<void> {
    await this.db.batch([
      this.db
        .prepare(
          "DELETE FROM check_runs WHERE id NOT IN (SELECT id FROM check_runs ORDER BY id DESC LIMIT ?)"
        )
        .bind(keepLimit),
      this.db
        .prepare(
          "DELETE FROM notifications WHERE id NOT IN (SELECT id FROM notifications ORDER BY id DESC LIMIT ?)"
        )
        .bind(keepLimit)
    ]);
  }

  private mapSubscriberRow(r: {
    chat_id: string;
    chat_type: string;
    title: string;
    preferred_branch_ids: string;
    preferred_seat_count: number;
    watchlist_movie_ids: string;
    watchlist_only: number;
    preferred_format: string;
    preferred_time_slot: string;
    weekend_only: number;
    max_price_bdt: number | null;
    alert_disabled_dates?: string;
    alert_allowed_dates?: string;
    alert_email?: string | null;
    whatsapp_phone?: string | null;
    whatsapp_apikey?: string | null;
    ntfy_topic?: string | null;
    high_alert_dates?: string;
    high_alert_movie_ids?: string;
    high_alert_branch_ids?: string;
    notify_coming_soon: number;
    notify_new_showtime: number;
    notify_reopened: number;
    is_active: number;
    created_at: string;
    updated_at: string;
  }): SubscriberRecord {
    return {
      chatId: r.chat_id,
      chatType: r.chat_type,
      title: r.title,
      preferredBranchIds: parseJsonStringArray(r.preferred_branch_ids),
      preferredSeatCount: Math.min(6, Math.max(1, r.preferred_seat_count || 2)),
      watchlistMovieIds: parseJsonStringArray(r.watchlist_movie_ids),
      watchlistOnly: r.watchlist_only === 1,
      preferredFormat: (r.preferred_format || "all") as FormatFilter,
      preferredTimeSlot: (r.preferred_time_slot || "all") as TimeSlotFilter,
      weekendOnly: r.weekend_only === 1,
      maxPriceBdt: r.max_price_bdt ?? null,
      alertDisabledDates: parseJsonStringArray(r.alert_disabled_dates),
      alertAllowedDates: parseJsonStringArray(r.alert_allowed_dates),
      alertEmail: r.alert_email || null,
      whatsappPhone: r.whatsapp_phone || null,
      whatsappApiKey: r.whatsapp_apikey || null,
      ntfyTopic: r.ntfy_topic || null,
      highAlertDates: parseJsonStringArray(r.high_alert_dates),
      highAlertMovieIds: parseJsonStringArray(r.high_alert_movie_ids),
      highAlertBranchIds: parseJsonStringArray(r.high_alert_branch_ids),
      notifyComingSoon: r.notify_coming_soon === 1,
      notifyNewShowtime: r.notify_new_showtime === 1,
      notifyReopened: r.notify_reopened === 1,
      isActive: r.is_active === 1,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  async getSubscriber(chatId: string): Promise<SubscriberRecord | null> {
    const row = await this.db
      .prepare(
        "SELECT chat_id, chat_type, title, preferred_branch_ids, preferred_seat_count, watchlist_movie_ids, watchlist_only, preferred_format, preferred_time_slot, weekend_only, max_price_bdt, alert_disabled_dates, alert_allowed_dates, alert_email, whatsapp_phone, whatsapp_apikey, ntfy_topic, high_alert_dates, high_alert_movie_ids, high_alert_branch_ids, notify_coming_soon, notify_new_showtime, notify_reopened, is_active, created_at, updated_at FROM subscribers WHERE chat_id = ? LIMIT 1"
      )
      .bind(String(chatId))
      .first<{
        chat_id: string;
        chat_type: string;
        title: string;
        preferred_branch_ids: string;
        preferred_seat_count: number;
        watchlist_movie_ids: string;
        watchlist_only: number;
        preferred_format: string;
        preferred_time_slot: string;
        weekend_only: number;
        max_price_bdt: number | null;
        alert_disabled_dates: string;
        alert_allowed_dates: string;
        alert_email: string | null;
        whatsapp_phone: string | null;
        whatsapp_apikey: string | null;
        ntfy_topic: string | null;
        high_alert_dates: string;
        high_alert_movie_ids: string;
        high_alert_branch_ids: string;
        notify_coming_soon: number;
        notify_new_showtime: number;
        notify_reopened: number;
        is_active: number;
        created_at: string;
        updated_at: string;
      }>();
    return row ? this.mapSubscriberRow(row) : null;
  }

  async getActiveSubscribers(): Promise<SubscriberRecord[]> {
    const { results } = await this.db
      .prepare(
        "SELECT chat_id, chat_type, title, preferred_branch_ids, preferred_seat_count, watchlist_movie_ids, watchlist_only, preferred_format, preferred_time_slot, weekend_only, max_price_bdt, alert_disabled_dates, alert_allowed_dates, alert_email, whatsapp_phone, whatsapp_apikey, ntfy_topic, high_alert_dates, high_alert_movie_ids, high_alert_branch_ids, notify_coming_soon, notify_new_showtime, notify_reopened, is_active, created_at, updated_at FROM subscribers WHERE is_active = 1 ORDER BY created_at ASC"
      )
      .all<{
        chat_id: string;
        chat_type: string;
        title: string;
        preferred_branch_ids: string;
        preferred_seat_count: number;
        watchlist_movie_ids: string;
        watchlist_only: number;
        preferred_format: string;
        preferred_time_slot: string;
        weekend_only: number;
        max_price_bdt: number | null;
        alert_disabled_dates: string;
        alert_allowed_dates: string;
        alert_email: string | null;
        whatsapp_phone: string | null;
        whatsapp_apikey: string | null;
        ntfy_topic: string | null;
        high_alert_dates: string;
        high_alert_movie_ids: string;
        high_alert_branch_ids: string;
        notify_coming_soon: number;
        notify_new_showtime: number;
        notify_reopened: number;
        is_active: number;
        created_at: string;
        updated_at: string;
      }>();
    return results.map((r) => this.mapSubscriberRow(r));
  }

  async upsertSubscriber(sub: SubscriberRecord): Promise<SubscriberRecord> {
    await this.db
      .prepare(
        `INSERT INTO subscribers (chat_id, chat_type, title, preferred_branch_ids, preferred_seat_count, watchlist_movie_ids, watchlist_only, preferred_format, preferred_time_slot, weekend_only, max_price_bdt, alert_disabled_dates, alert_allowed_dates, alert_email, whatsapp_phone, whatsapp_apikey, ntfy_topic, high_alert_dates, high_alert_movie_ids, high_alert_branch_ids, notify_coming_soon, notify_new_showtime, notify_reopened, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(chat_id) DO UPDATE SET
           chat_type = excluded.chat_type,
           title = CASE WHEN excluded.title != '' THEN excluded.title ELSE subscribers.title END,
           preferred_branch_ids = excluded.preferred_branch_ids,
           preferred_seat_count = excluded.preferred_seat_count,
           watchlist_movie_ids = excluded.watchlist_movie_ids,
           watchlist_only = excluded.watchlist_only,
           preferred_format = excluded.preferred_format,
           preferred_time_slot = excluded.preferred_time_slot,
           weekend_only = excluded.weekend_only,
           max_price_bdt = excluded.max_price_bdt,
           alert_disabled_dates = excluded.alert_disabled_dates,
           alert_allowed_dates = excluded.alert_allowed_dates,
           alert_email = excluded.alert_email,
           whatsapp_phone = excluded.whatsapp_phone,
           whatsapp_apikey = excluded.whatsapp_apikey,
           ntfy_topic = excluded.ntfy_topic,
           high_alert_dates = excluded.high_alert_dates,
           high_alert_movie_ids = excluded.high_alert_movie_ids,
           high_alert_branch_ids = excluded.high_alert_branch_ids,
           notify_coming_soon = excluded.notify_coming_soon,
           notify_new_showtime = excluded.notify_new_showtime,
           notify_reopened = excluded.notify_reopened,
           is_active = excluded.is_active,
           updated_at = excluded.updated_at`
      )
      .bind(
        String(sub.chatId),
        sub.chatType,
        sub.title,
        JSON.stringify(sub.preferredBranchIds),
        Math.min(6, Math.max(1, Math.trunc(sub.preferredSeatCount))),
        JSON.stringify(sub.watchlistMovieIds),
        sub.watchlistOnly ? 1 : 0,
        sub.preferredFormat,
        sub.preferredTimeSlot,
        sub.weekendOnly ? 1 : 0,
        sub.maxPriceBdt,
        JSON.stringify(sub.alertDisabledDates ?? []),
        JSON.stringify(sub.alertAllowedDates ?? []),
        sub.alertEmail ?? null,
        sub.whatsappPhone ?? null,
        sub.whatsappApiKey ?? null,
        sub.ntfyTopic ?? null,
        JSON.stringify(sub.highAlertDates ?? []),
        JSON.stringify(sub.highAlertMovieIds ?? []),
        JSON.stringify(sub.highAlertBranchIds ?? []),
        sub.notifyComingSoon ? 1 : 0,
        sub.notifyNewShowtime ? 1 : 0,
        sub.notifyReopened ? 1 : 0,
        sub.isActive ? 1 : 0,
        sub.createdAt,
        sub.updatedAt
      )
      .run();
    return (await this.getSubscriber(sub.chatId)) ?? sub;
  }

  async updateSubscriber(
    chatId: string,
    patch: Partial<SubscriberRecord>
  ): Promise<SubscriberRecord | null> {
    const existing = await this.getSubscriber(chatId);
    if (!existing) return null;
    const merged: SubscriberRecord = {
      ...existing,
      ...patch,
      chatId: existing.chatId,
      preferredBranchIds: patch.preferredBranchIds
        ? [...patch.preferredBranchIds]
        : existing.preferredBranchIds,
      watchlistMovieIds: patch.watchlistMovieIds
        ? [...patch.watchlistMovieIds]
        : existing.watchlistMovieIds,
      alertDisabledDates: patch.alertDisabledDates
        ? [...patch.alertDisabledDates]
        : existing.alertDisabledDates,
      alertAllowedDates: patch.alertAllowedDates
        ? [...patch.alertAllowedDates]
        : existing.alertAllowedDates,
      highAlertDates: patch.highAlertDates
        ? [...patch.highAlertDates]
        : existing.highAlertDates,
      highAlertMovieIds: patch.highAlertMovieIds
        ? [...patch.highAlertMovieIds]
        : existing.highAlertMovieIds,
      highAlertBranchIds: patch.highAlertBranchIds
        ? [...patch.highAlertBranchIds]
        : existing.highAlertBranchIds,
      preferredSeatCount:
        patch.preferredSeatCount !== undefined
          ? Math.min(6, Math.max(1, Math.trunc(patch.preferredSeatCount)))
          : existing.preferredSeatCount,
      updatedAt: patch.updatedAt ?? new Date().toISOString()
    };
    return this.upsertSubscriber(merged);
  }

  async getShowWatches(): Promise<ShowWatchRecord[]> {
    const { results } = await this.db
      .prepare(
        "SELECT chat_id, show_id, low_seat_threshold, last_alerted_state, created_at FROM show_watches"
      )
      .all<{
        chat_id: string;
        show_id: string;
        low_seat_threshold: number;
        last_alerted_state: string;
        created_at: string;
      }>();
    return results.map((r) => ({
      chatId: r.chat_id,
      showId: r.show_id,
      lowSeatThreshold: r.low_seat_threshold,
      lastAlertedState: (r.last_alerted_state || "") as ShowWatchRecord["lastAlertedState"],
      createdAt: r.created_at
    }));
  }

  async getShowWatchesByChat(chatId: string): Promise<ShowWatchRecord[]> {
    const { results } = await this.db
      .prepare(
        "SELECT chat_id, show_id, low_seat_threshold, last_alerted_state, created_at FROM show_watches WHERE chat_id = ?"
      )
      .bind(String(chatId))
      .all<{
        chat_id: string;
        show_id: string;
        low_seat_threshold: number;
        last_alerted_state: string;
        created_at: string;
      }>();
    return results.map((r) => ({
      chatId: r.chat_id,
      showId: r.show_id,
      lowSeatThreshold: r.low_seat_threshold,
      lastAlertedState: (r.last_alerted_state || "") as ShowWatchRecord["lastAlertedState"],
      createdAt: r.created_at
    }));
  }

  async upsertShowWatch(watch: ShowWatchRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO show_watches (chat_id, show_id, low_seat_threshold, last_alerted_state, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(chat_id, show_id) DO UPDATE SET
           low_seat_threshold = excluded.low_seat_threshold,
           last_alerted_state = excluded.last_alerted_state`
      )
      .bind(
        String(watch.chatId),
        watch.showId,
        watch.lowSeatThreshold,
        watch.lastAlertedState,
        watch.createdAt
      )
      .run();
  }

  async deleteShowWatch(chatId: string, showId: string): Promise<void> {
    await this.db
      .prepare("DELETE FROM show_watches WHERE chat_id = ? AND show_id = ?")
      .bind(String(chatId), showId)
      .run();
  }

  async deleteShowWatchesByShowIds(showIds: string[]): Promise<void> {
    if (showIds.length === 0) return;
    const stmts = chunkArray(showIds, 50).map((chunk) => {
      const placeholders = chunk.map(() => "?").join(", ");
      return this.db
        .prepare(`DELETE FROM show_watches WHERE show_id IN (${placeholders})`)
        .bind(...chunk);
    });
    for (const batch of chunkArray(stmts, 20)) {
      await this.db.batch(batch);
    }
  }
}
