export interface LocalizedText {
  en?: string | null;
  bn?: string | null;
}

export interface RawVenue {
  id: string;
  ownerOrgId?: string | null;
  name?: LocalizedText | string | null;
  slug: string;
  cityName?: string | null;
  address?: LocalizedText | string | null;
  isActive?: boolean;
  shortCode?: string | null;
}

export interface RawMovie {
  id: string;
  title?: LocalizedText | string | null;
  slug: string;
  synopsis?: LocalizedText | string | null;
  posterUrl?: string | null;
  trailerUrl?: string | null;
  releaseDate?: string | null;
  localReleaseDate?: string | null;
  bdReleaseMode?: string | null;
  releaseClassification?: string | null;
  language?: string | null;
  certificate?: string | null;
  genres?: string[] | null;
  duration?: number | null;
}

export interface RawPriceRange {
  minPaisa?: number | null;
  maxPaisa?: number | null;
}

export interface RawShow {
  id: string;
  movieId: string;
  venueId: string;
  ownerOrgId?: string | null;
  date: string;
  time: string;
  format?: string | null;
  language?: string | null;
  status?: string | null;
  salesChannel?: string | null;
  effectiveSalesChannel?: string | null;
  totalSeats?: number | null;
  availableSeats?: number | null;
  onlineSeats?: number | null;
  effectiveOnlineSalesCutoffMinutes?: number | null;
  onlineSalesCutoffMinutes?: number | null;
  priceRange?: RawPriceRange | null;
}

export interface RawScheduleWindow {
  visibilityHorizonDays?: number | null;
}

export interface VenueRecord {
  id: string;
  shortCode: string;
  nameEn: string;
  nameBn: string;
  slug: string;
  cityName: string;
  addressEn: string;
  isActive: boolean;
  updatedAt: string;
}

export interface MovieRecord {
  id: string;
  slug: string;
  titleEn: string;
  titleBn: string;
  synopsisEn: string;
  posterUrl: string | null;
  trailerUrl: string | null;
  releaseDate: string | null;
  localReleaseDate: string | null;
  bdReleaseMode: string | null;
  releaseClassification: string;
  language: string;
  certificate: string;
  genres: string[];
  duration: number;
  firstSeenAt: string;
  lastSeenAt: string;
  wasEverBookable: boolean;
}

export interface ShowRecord {
  id: string;
  movieId: string;
  venueId: string;
  showDate: string;
  showTime: string;
  format: string;
  language: string;
  status: string;
  salesChannel: string;
  totalSeats: number;
  availableSeats: number;
  onlineSeats: number;
  cutoffMinutes: number;
  minPriceBdt: number | null;
  maxPriceBdt: number | null;
  isBookable: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
  lastBookableAt: string | null;
}

export type EventType =
  | "movie_bookable"
  | "new_showtimes"
  | "show_reopened"
  | "new_coming_soon";

export interface RawSeat {
  seatId: string;
  row: string;
  column: number;
  label: string;
  category?: string | null;
  status?: string | null;
  wheelchair?: boolean;
  onlineLocked?: boolean;
  onlineHold?: boolean;
}

export interface RawShowAvailability {
  showId: string;
  totalSeats?: number;
  availableSeats?: number;
  seats: RawSeat[];
}

export interface SeatBlockOption {
  row: string;
  labels: string[];
  category: string;
  score: number;
}

export interface ShowSeatRecommendation {
  showId: string;
  venueShortCode: string;
  showDate: string;
  showTime: string;
  seatCount: number;
  totalAvailable: number;
  bestOptions: SeatBlockOption[];
}

export interface DetectedEvent {
  dedupeKey: string;
  eventType: EventType;
  movie: MovieRecord;
  shows: ShowRecord[];
  venuesById: Record<string, VenueRecord>;
  bookingUrl: string;
  summary: string;
  seatRecommendations?: ShowSeatRecommendation[];
  isWatchlistHit?: boolean;
  isHighAlert?: boolean;
}

export interface NotificationRecord {
  id?: number;
  dedupeKey: string;
  eventType:
    | EventType
    | "system_alert"
    | "system_recovery"
    | "external_email"
    | "external_whatsapp"
    | "external_ntfy";
  movieId: string;
  movieTitle: string;
  venueIds: string[];
  showIds: string[];
  summary: string;
  bookingUrl: string;
  status: "sent" | "failed" | "skipped";
  errorMessage: string | null;
  createdAt: string;
}

export interface CheckRunRecord {
  id?: number;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  status: "ok" | "skipped" | "error";
  moviesCount: number;
  showsCount: number;
  bookableShowsCount: number;
  eventsDetected: number;
  notificationsSent: number;
  errorMessage: string | null;
}

export interface MonitorSettings {
  enabled: boolean;
  intervalMinutes: number;
  preferredBranchIds: string[];
  preferredSeatCount: number;
  notifyComingSoon: boolean;
  notifyNewShowtime: boolean;
  notifyReopened: boolean;
  isSeeded: boolean;
  lastSuccessfulCheckAt: string | null;
  lastDetectedUpdateAt: string | null;
  lastVenuesSyncAt: string | null;
  visibilityHorizonDays: number | null;
  consecutiveErrors: number;
  externalAlertDates: string[];
  emailAlertsEnabled: boolean;
  whatsappAlertsEnabled: boolean;
  ntfyAlertsEnabled: boolean;
}

export type FormatFilter = "all" | "2D" | "3D";
export type TimeSlotFilter = "all" | "morning" | "afternoon" | "evening" | "night";

export interface SubscriberRecord {
  chatId: string;
  chatType: string;
  title: string;
  preferredBranchIds: string[];
  preferredSeatCount: number;
  watchlistMovieIds: string[];
  watchlistOnly: boolean;
  preferredFormat: FormatFilter;
  preferredTimeSlot: TimeSlotFilter;
  weekendOnly: boolean;
  maxPriceBdt: number | null;
  alertDisabledDates: string[];
  alertAllowedDates: string[];
  alertEmail: string | null;
  whatsappPhone: string | null;
  whatsappApiKey: string | null;
  ntfyTopic: string | null;
  highAlertDates: string[];
  highAlertMovieIds: string[];
  highAlertBranchIds: string[];
  notifyComingSoon: boolean;
  notifyNewShowtime: boolean;
  notifyReopened: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ShowWatchRecord {
  chatId: string;
  showId: string;
  lowSeatThreshold: number;
  lastAlertedState: "" | "low_seats" | "sold_out" | "reopened";
  createdAt: string;
}

export interface MonitorRunResult {
  status: "ok" | "skipped" | "error";
  reason?: string;
  isInitialSeed: boolean;
  moviesCount: number;
  showsCount: number;
  bookableShowsCount: number;
  eventsDetected: number;
  notificationsSent: number;
  events: DetectedEvent[];
  errorMessage?: string;
}
