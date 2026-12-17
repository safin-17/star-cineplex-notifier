import type {
  CheckRunRecord,
  DateAlertRecord,
  MonitorSettings,
  MovieRecord,
  NotificationRecord,
  ShowRecord,
  ShowWatchRecord,
  SubscriberRecord,
  VenueRecord
} from "../core/types.js";
import type { StorageAdapter } from "./interface.js";

export interface SerializedMemoryState {
  settings: MonitorSettings;
  venues: VenueRecord[];
  movies: MovieRecord[];
  shows: ShowRecord[];
  notifications: NotificationRecord[];
  checkRuns: CheckRunRecord[];
}

export class InMemoryStorageAdapter implements StorageAdapter {
  private settings: MonitorSettings = {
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
    consecutiveErrors: 0
  };

  private venues = new Map<string, VenueRecord>();
  private movies = new Map<string, MovieRecord>();
  private shows = new Map<string, ShowRecord>();
  private notifications: NotificationRecord[] = [];
  private notificationKeys = new Set<string>();
  private checkRuns: CheckRunRecord[] = [];
  private subscribers = new Map<string, SubscriberRecord>();
  private showWatches = new Map<string, ShowWatchRecord>();
  private dateAlerts = new Map<number, DateAlertRecord>();
  private nextNotifId = 1;
  private nextRunId = 1;
  private nextDateAlertId = 1;

  async getSettings(): Promise<MonitorSettings> {
    return {
      ...this.settings,
      preferredBranchIds: [...this.settings.preferredBranchIds]
    };
  }

  async updateSettings(
    patch: Partial<MonitorSettings>
  ): Promise<MonitorSettings> {
    this.settings = {
      ...this.settings,
      ...patch,
      preferredBranchIds: patch.preferredBranchIds
        ? [...patch.preferredBranchIds]
        : [...this.settings.preferredBranchIds],
      preferredSeatCount:
        patch.preferredSeatCount !== undefined
          ? Math.min(6, Math.max(1, Math.trunc(patch.preferredSeatCount)))
          : this.settings.preferredSeatCount
    };
    return this.getSettings();
  }

  async getVenues(): Promise<VenueRecord[]> {
    return Array.from(this.venues.values()).sort((a, b) =>
      a.shortCode.localeCompare(b.shortCode)
    );
  }

  async upsertVenues(venues: VenueRecord[]): Promise<void> {
    for (const v of venues) {
      this.venues.set(v.id, { ...v });
    }
  }

  async getMovies(): Promise<MovieRecord[]> {
    return Array.from(this.movies.values());
  }

  async upsertMovies(movies: MovieRecord[]): Promise<void> {
    for (const m of movies) {
      const prev = this.movies.get(m.id);
      this.movies.set(m.id, {
        ...m,
        genres: [...m.genres],
        wasEverBookable: Boolean(prev?.wasEverBookable || m.wasEverBookable)
      });
    }
  }

  async getShows(): Promise<ShowRecord[]> {
    return Array.from(this.shows.values());
  }

  async upsertShows(shows: ShowRecord[]): Promise<void> {
    for (const s of shows) {
      const prev = this.shows.get(s.id);
      this.shows.set(s.id, {
        ...s,
        lastBookableAt: s.lastBookableAt ?? prev?.lastBookableAt ?? null
      });
    }
  }

  async deleteShows(showIds: string[]): Promise<void> {
    for (const id of showIds) {
      this.shows.delete(id);
    }
  }

  async hasNotificationKey(dedupeKey: string): Promise<boolean> {
    return this.notificationKeys.has(dedupeKey);
  }

  async insertNotification(record: NotificationRecord): Promise<void> {
    if (this.notificationKeys.has(record.dedupeKey)) {
      return;
    }
    this.notificationKeys.add(record.dedupeKey);
    this.notifications.unshift({
      ...record,
      id: this.nextNotifId++,
      venueIds: [...record.venueIds],
      showIds: [...record.showIds]
    });
  }

  async getRecentNotifications(limit = 50): Promise<NotificationRecord[]> {
    return this.notifications.slice(0, limit);
  }

  async insertCheckRun(record: CheckRunRecord): Promise<void> {
    this.checkRuns.unshift({ ...record, id: this.nextRunId++ });
  }

  async getRecentCheckRuns(limit = 30): Promise<CheckRunRecord[]> {
    return this.checkRuns.slice(0, limit);
  }

  async pruneOldLogs(keepLimit = 500): Promise<void> {
    if (this.notifications.length > keepLimit) {
      this.notifications = this.notifications.slice(0, keepLimit);
      this.notificationKeys = new Set(
        this.notifications.map((n) => n.dedupeKey)
      );
    }
    if (this.checkRuns.length > keepLimit) {
      this.checkRuns = this.checkRuns.slice(0, keepLimit);
    }
  }

  exportState(): SerializedMemoryState {
    return {
      settings: {
        ...this.settings,
        preferredBranchIds: [...this.settings.preferredBranchIds]
      },
      venues: Array.from(this.venues.values()),
      movies: Array.from(this.movies.values()),
      shows: Array.from(this.shows.values()),
      notifications: [...this.notifications],
      checkRuns: [...this.checkRuns]
    };
  }

  importState(state: SerializedMemoryState): void {
    this.settings = {
      ...state.settings,
      preferredBranchIds: [...state.settings.preferredBranchIds]
    };
    this.venues = new Map(state.venues.map((v) => [v.id, v]));
    this.movies = new Map(state.movies.map((m) => [m.id, m]));
    this.shows = new Map(state.shows.map((s) => [s.id, s]));
    this.notifications = [...state.notifications];
    this.notificationKeys = new Set(
      state.notifications.map((n) => n.dedupeKey)
    );
    this.checkRuns = [...state.checkRuns];
    this.nextNotifId =
      this.notifications.reduce((max, n) => Math.max(max, n.id ?? 0), 0) + 1;
    this.nextRunId =
      this.checkRuns.reduce((max, r) => Math.max(max, r.id ?? 0), 0) + 1;
  }

  async getSubscriber(chatId: string): Promise<SubscriberRecord | null> {
    const s = this.subscribers.get(String(chatId));
    return s
      ? {
          ...s,
          preferredBranchIds: [...s.preferredBranchIds],
          watchlistMovieIds: [...s.watchlistMovieIds]
        }
      : null;
  }

  async getActiveSubscribers(): Promise<SubscriberRecord[]> {
    return Array.from(this.subscribers.values())
      .filter((s) => s.isActive)
      .map((s) => ({
        ...s,
        preferredBranchIds: [...s.preferredBranchIds],
        watchlistMovieIds: [...s.watchlistMovieIds]
      }));
  }

  async upsertSubscriber(sub: SubscriberRecord): Promise<SubscriberRecord> {
    const copy: SubscriberRecord = {
      ...sub,
      chatId: String(sub.chatId),
      preferredBranchIds: [...sub.preferredBranchIds],
      watchlistMovieIds: [...(sub.watchlistMovieIds ?? [])],
      watchlistOnly: Boolean(sub.watchlistOnly),
      preferredFormat: sub.preferredFormat ?? "all",
      preferredTimeSlot: sub.preferredTimeSlot ?? "all",
      weekendOnly: Boolean(sub.weekendOnly),
      maxPriceBdt: sub.maxPriceBdt ?? null,
      preferredSeatCount: Math.min(6, Math.max(1, Math.trunc(sub.preferredSeatCount)))
    };
    this.subscribers.set(copy.chatId, copy);
    return {
      ...copy,
      preferredBranchIds: [...copy.preferredBranchIds],
      watchlistMovieIds: [...copy.watchlistMovieIds]
    };
  }

  async updateSubscriber(
    chatId: string,
    patch: Partial<SubscriberRecord>
  ): Promise<SubscriberRecord | null> {
    const existing = this.subscribers.get(String(chatId));
    if (!existing) return null;
    return this.upsertSubscriber({
      ...existing,
      ...patch,
      chatId: existing.chatId,
      preferredBranchIds: patch.preferredBranchIds
        ? [...patch.preferredBranchIds]
        : existing.preferredBranchIds,
      watchlistMovieIds: patch.watchlistMovieIds
        ? [...patch.watchlistMovieIds]
        : existing.watchlistMovieIds,
      updatedAt: patch.updatedAt ?? new Date().toISOString()
    });
  }

  async getShowWatches(): Promise<ShowWatchRecord[]> {
    return Array.from(this.showWatches.values()).map((w) => ({ ...w }));
  }

  async getShowWatchesByChat(chatId: string): Promise<ShowWatchRecord[]> {
    const cid = String(chatId);
    return Array.from(this.showWatches.values())
      .filter((w) => w.chatId === cid)
      .map((w) => ({ ...w }));
  }

  async upsertShowWatch(watch: ShowWatchRecord): Promise<void> {
    const key = `${watch.chatId}:${watch.showId}`;
    this.showWatches.set(key, { ...watch, chatId: String(watch.chatId) });
  }

  async deleteShowWatch(chatId: string, showId: string): Promise<void> {
    this.showWatches.delete(`${String(chatId)}:${showId}`);
  }

  async deleteShowWatchesByShowIds(showIds: string[]): Promise<void> {
    const set = new Set(showIds);
    for (const [key, w] of this.showWatches.entries()) {
      if (set.has(w.showId)) {
        this.showWatches.delete(key);
      }
    }
  }

  async getActiveDateAlerts(): Promise<DateAlertRecord[]> {
    return Array.from(this.dateAlerts.values())
      .filter((a) => a.isActive)
      .sort((a, b) =>
        a.targetDate !== b.targetDate
          ? a.targetDate.localeCompare(b.targetDate)
          : a.id - b.id
      )
      .map((a) => ({ ...a, lastAlertedShowIds: [...a.lastAlertedShowIds] }));
  }

  async getDateAlertsByChat(chatId: string): Promise<DateAlertRecord[]> {
    const cid = String(chatId);
    return Array.from(this.dateAlerts.values())
      .filter((a) => a.chatId === cid && a.isActive)
      .sort((a, b) =>
        a.targetDate !== b.targetDate
          ? a.targetDate.localeCompare(b.targetDate)
          : a.id - b.id
      )
      .map((a) => ({ ...a, lastAlertedShowIds: [...a.lastAlertedShowIds] }));
  }

  async upsertDateAlert(
    alert: Omit<DateAlertRecord, "id">
  ): Promise<DateAlertRecord> {
    const cid = String(alert.chatId);
    for (const [id, existing] of this.dateAlerts.entries()) {
      if (
        existing.chatId === cid &&
        existing.movieId === alert.movieId &&
        existing.targetDate === alert.targetDate
      ) {
        const updated: DateAlertRecord = {
          ...existing,
          movieTitle: alert.movieTitle,
          isActive: true
        };
        this.dateAlerts.set(id, updated);
        return {
          ...updated,
          lastAlertedShowIds: [...updated.lastAlertedShowIds]
        };
      }
    }

    const id = this.nextDateAlertId++;
    const created: DateAlertRecord = {
      ...alert,
      id,
      chatId: cid,
      lastAlertedShowIds: [...alert.lastAlertedShowIds]
    };
    this.dateAlerts.set(id, created);
    return {
      ...created,
      lastAlertedShowIds: [...created.lastAlertedShowIds]
    };
  }

  async updateDateAlertShowIds(id: number, showIds: string[]): Promise<void> {
    const existing = this.dateAlerts.get(id);
    if (!existing) return;
    this.dateAlerts.set(id, {
      ...existing,
      lastAlertedShowIds: [...showIds]
    });
  }

  async deleteDateAlert(chatId: string, id: number): Promise<void> {
    const existing = this.dateAlerts.get(id);
    if (existing && existing.chatId === String(chatId)) {
      this.dateAlerts.delete(id);
    }
  }

  async deleteDateAlertByMovieDate(
    chatId: string,
    movieId: string,
    targetDate: string
  ): Promise<void> {
    const cid = String(chatId);
    for (const [id, existing] of this.dateAlerts.entries()) {
      if (
        existing.chatId === cid &&
        existing.movieId === movieId &&
        existing.targetDate === targetDate
      ) {
        this.dateAlerts.delete(id);
      }
    }
  }

  async pruneExpiredDateAlerts(beforeDate: string): Promise<void> {
    for (const [id, existing] of this.dateAlerts.entries()) {
      if (existing.targetDate < beforeDate) {
        this.dateAlerts.delete(id);
      }
    }
  }
}
