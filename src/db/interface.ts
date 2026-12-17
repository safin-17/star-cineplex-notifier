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

export interface StorageAdapter {
  getSettings(): Promise<MonitorSettings>;
  updateSettings(patch: Partial<MonitorSettings>): Promise<MonitorSettings>;

  getVenues(): Promise<VenueRecord[]>;
  upsertVenues(venues: VenueRecord[]): Promise<void>;

  getMovies(): Promise<MovieRecord[]>;
  upsertMovies(movies: MovieRecord[]): Promise<void>;

  getShows(): Promise<ShowRecord[]>;
  upsertShows(shows: ShowRecord[]): Promise<void>;
  deleteShows(showIds: string[]): Promise<void>;

  hasNotificationKey(dedupeKey: string): Promise<boolean>;
  insertNotification(record: NotificationRecord): Promise<void>;
  getRecentNotifications(limit?: number): Promise<NotificationRecord[]>;

  insertCheckRun(record: CheckRunRecord): Promise<void>;
  getRecentCheckRuns(limit?: number): Promise<CheckRunRecord[]>;

  pruneOldLogs(keepLimit?: number): Promise<void>;

  getSubscriber(chatId: string): Promise<SubscriberRecord | null>;
  getActiveSubscribers(): Promise<SubscriberRecord[]>;
  upsertSubscriber(sub: SubscriberRecord): Promise<SubscriberRecord>;
  updateSubscriber(
    chatId: string,
    patch: Partial<SubscriberRecord>
  ): Promise<SubscriberRecord | null>;

  getShowWatches(): Promise<ShowWatchRecord[]>;
  getShowWatchesByChat(chatId: string): Promise<ShowWatchRecord[]>;
  upsertShowWatch(watch: ShowWatchRecord): Promise<void>;
  deleteShowWatch(chatId: string, showId: string): Promise<void>;
  deleteShowWatchesByShowIds(showIds: string[]): Promise<void>;

  getActiveDateAlerts(): Promise<DateAlertRecord[]>;
  getDateAlertsByChat(chatId: string): Promise<DateAlertRecord[]>;
  upsertDateAlert(alert: Omit<DateAlertRecord, "id">): Promise<DateAlertRecord>;
  updateDateAlertShowIds(id: number, showIds: string[]): Promise<void>;
  deleteDateAlert(chatId: string, id: number): Promise<void>;
  deleteDateAlertByMovieDate(
    chatId: string,
    movieId: string,
    targetDate: string
  ): Promise<void>;
  pruneExpiredDateAlerts(beforeDate: string): Promise<void>;
}
