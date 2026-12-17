import {
  BOOKABLE_STATUSES,
  DEFAULT_CUTOFF_MINUTES,
  DHAKA_UTC_OFFSET_MS,
  ONLINE_SALES_CHANNELS,
  STAR_CINEPLEX_WEB_BASE
} from "./constants.js";
import type { MovieRecord, ShowRecord } from "./types.js";

/**
 * Parses a YYYY-MM-DD date and HH:MM (24h) Asia/Dhaka wall-clock time into UTC epoch ms.
 * Uses pure UTC arithmetic so execution never depends on host OS timezone.
 */
export function parseDhakaDateTimeToUtcMs(date: string, time: string): number | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  const timeMatch = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!dateMatch || !timeMatch) {
    return null;
  }

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59
  ) {
    return null;
  }

  const dhakaWallMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  return dhakaWallMs - DHAKA_UTC_OFFSET_MS;
}

/**
 * Evaluates whether a show is currently bookable online on starcineplex.com.
 */
export function isShowBookable(
  show: Pick<
    ShowRecord,
    | "status"
    | "salesChannel"
    | "onlineSeats"
    | "availableSeats"
    | "showDate"
    | "showTime"
    | "cutoffMinutes"
  >,
  nowUtcMs: number
): boolean {
  const statusNorm = show.status.trim().toLowerCase();
  if (!BOOKABLE_STATUSES.has(statusNorm)) {
    return false;
  }

  const channelNorm = show.salesChannel.trim().toLowerCase();
  if (!ONLINE_SALES_CHANNELS.has(channelNorm)) {
    return false;
  }

  if (show.onlineSeats <= 0 || show.availableSeats <= 0) {
    return false;
  }

  const showStartUtcMs = parseDhakaDateTimeToUtcMs(show.showDate, show.showTime);
  if (showStartUtcMs === null) {
    return false;
  }

  const cutoffMin =
    Number.isFinite(show.cutoffMinutes) && show.cutoffMinutes > 0
      ? show.cutoffMinutes
      : DEFAULT_CUTOFF_MINUTES;

  return nowUtcMs < showStartUtcMs - cutoffMin * 60_000;
}

export function isShowCurrentlyBookable(
  show: Pick<
    ShowRecord,
    | "isBookable"
    | "status"
    | "salesChannel"
    | "onlineSeats"
    | "availableSeats"
    | "showDate"
    | "showTime"
    | "cutoffMinutes"
  >,
  nowUtcMs: number
): boolean {
  return show.isBookable && isShowBookable(show, nowUtcMs);
}

export function isComingSoonMovie(
  movie: Pick<MovieRecord, "bdReleaseMode" | "releaseClassification">
): boolean {
  const mode = (movie.bdReleaseMode ?? "").trim().toLowerCase();
  const classification = movie.releaseClassification.trim().toLowerCase();
  return mode === "coming-soon" || classification === "comingsoon";
}

export function buildShowBookingUrl(showId: string): string {
  return `${STAR_CINEPLEX_WEB_BASE}/shows/${encodeURIComponent(showId)}/seats`;
}

export function buildMovieUrl(slug: string): string {
  return `${STAR_CINEPLEX_WEB_BASE}/movies/${encodeURIComponent(slug)}`;
}

export function formatTime12h(time24: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time24.trim());
  if (!match) {
    return time24;
  }
  const hour24 = Number(match[1]);
  const minute = match[2];
  if (hour24 < 0 || hour24 > 23) {
    return time24;
  }
  const suffix = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${minute} ${suffix}`;
}

export function formatPriceBdt(
  minBdt: number | null,
  maxBdt: number | null
): string | null {
  if (minBdt === null && maxBdt === null) {
    return null;
  }
  if (minBdt !== null && maxBdt !== null) {
    return minBdt === maxBdt ? `BDT ${minBdt}` : `BDT ${minBdt}–${maxBdt}`;
  }
  const single = minBdt ?? maxBdt;
  return single !== null ? `BDT ${single}` : null;
}

export function getDhakaDateString(utcMs: number, offsetDays = 0): string {
  const shifted = new Date(utcMs + DHAKA_UTC_OFFSET_MS + offsetDays * 86_400_000);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const day = String(shifted.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function getDhakaWeekDates(
  utcMs: number,
  days = 7
): Array<{ date: string; dayShort: string; label: string }> {
  const result: Array<{ date: string; dayShort: string; label: string }> = [];
  for (let i = 0; i < days; i++) {
    const shifted = new Date(utcMs + DHAKA_UTC_OFFSET_MS + i * 86_400_000);
    const year = shifted.getUTCFullYear();
    const month = String(shifted.getUTCMonth() + 1).padStart(2, "0");
    const day = String(shifted.getUTCDate()).padStart(2, "0");
    const dayShort = WEEKDAYS_SHORT[shifted.getUTCDay()] ?? "Day";
    result.push({
      date: `${year}-${month}-${day}`,
      dayShort,
      label: `${dayShort} ${day}`
    });
  }
  return result;
}

export function formatDateDdMm(dateStr: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return dateStr;
  return `${m[3]}/${m[2]}`;
}

export function formatDateDdMmYyyy(dateStr: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return dateStr;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function formatHumanDateLabel(
  dateStr: string,
  nowUtcMs: number
): string {
  const today = getDhakaDateString(nowUtcMs, 0);
  if (dateStr === today) return "Today";
  const tomorrow = getDhakaDateString(nowUtcMs, 1);
  if (dateStr === tomorrow) return "Tomorrow";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return dateStr;
  const day = new Date(
    Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  ).getUTCDay();
  return `${WEEKDAYS_SHORT[day] ?? "Day"} ${m[3]}/${m[2]}`;
}

export function formatDhakaTimestamp(isoOrMs: string | number | null): string {
  if (isoOrMs === null || isoOrMs === "") {
    return "Never";
  }
  const utcMs =
    typeof isoOrMs === "number" ? isoOrMs : Date.parse(isoOrMs);
  if (!Number.isFinite(utcMs)) {
    return String(isoOrMs);
  }
  const dhaka = new Date(utcMs + DHAKA_UTC_OFFSET_MS);
  const year = dhaka.getUTCFullYear();
  const month = String(dhaka.getUTCMonth() + 1).padStart(2, "0");
  const day = String(dhaka.getUTCDate()).padStart(2, "0");
  const hour24 = dhaka.getUTCHours();
  const minute = String(dhaka.getUTCMinutes()).padStart(2, "0");
  const suffix = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${day}/${month}/${year} ${hour12}:${minute} ${suffix} BST`;
}

export type SeatIntensity = "plenty" | "filling" | "low" | "sold_out";

export function getSeatIntensity(
  show: Pick<ShowRecord, "availableSeats" | "totalSeats">
): SeatIntensity {
  if (show.availableSeats <= 0) {
    return "sold_out";
  }
  if (
    show.availableSeats <= 25 ||
    (show.totalSeats > 0 && show.availableSeats / show.totalSeats <= 0.25)
  ) {
    return "low";
  }
  if (show.totalSeats > 0 && show.availableSeats / show.totalSeats <= 0.5) {
    return "filling";
  }
  return "plenty";
}

export function getSeatIntensityIcon(intensity: SeatIntensity): string {
  switch (intensity) {
    case "plenty":
      return "🟢";
    case "filling":
      return "🟡";
    case "low":
      return "🔥";
    case "sold_out":
      return "🔴";
  }
}

export function formatSeatCountLabel(
  show: Pick<ShowRecord, "availableSeats" | "totalSeats">
): string {
  if (show.availableSeats <= 0) {
    return "Sold out";
  }
  if (show.totalSeats > 0) {
    return `${show.availableSeats}/${show.totalSeats}`;
  }
  return `${show.availableSeats} left`;
}

export function formatIntensitySummary(
  shows: Array<Pick<ShowRecord, "availableSeats" | "totalSeats">>
): string {
  const counts: Record<SeatIntensity, number> = {
    plenty: 0,
    filling: 0,
    low: 0,
    sold_out: 0
  };
  for (const s of shows) {
    counts[getSeatIntensity(s)]++;
  }
  const parts: string[] = [];
  if (counts.plenty > 0) parts.push(`🟢 ${counts.plenty}`);
  if (counts.filling > 0) parts.push(`🟡 ${counts.filling}`);
  if (counts.low > 0) parts.push(`🔥 ${counts.low}`);
  if (counts.sold_out > 0) parts.push(`🔴 ${counts.sold_out}`);
  return parts.join(" · ");
}

export function isFillingFast(
  show: Pick<ShowRecord, "availableSeats" | "totalSeats">
): boolean {
  return getSeatIntensity(show) === "low";
}

export function isShowUpcomingOnline(
  show: Pick<
    ShowRecord,
    | "status"
    | "salesChannel"
    | "onlineSeats"
    | "showDate"
    | "showTime"
    | "cutoffMinutes"
  >,
  nowUtcMs: number
): boolean {
  const statusNorm = show.status.trim().toLowerCase();
  if (!BOOKABLE_STATUSES.has(statusNorm)) {
    return false;
  }

  const channelNorm = show.salesChannel.trim().toLowerCase();
  if (!ONLINE_SALES_CHANNELS.has(channelNorm)) {
    return false;
  }

  if (show.onlineSeats <= 0) {
    return false;
  }

  const showStartUtcMs = parseDhakaDateTimeToUtcMs(show.showDate, show.showTime);
  if (showStartUtcMs === null) {
    return false;
  }

  const cutoffMin =
    Number.isFinite(show.cutoffMinutes) && show.cutoffMinutes > 0
      ? show.cutoffMinutes
      : DEFAULT_CUTOFF_MINUTES;

  return nowUtcMs < showStartUtcMs - cutoffMin * 60_000;
}

export function formatAlertDateLabel(dateStr: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return dateStr;
  const weekday = new Date(
    Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  ).getUTCDay();
  return `${WEEKDAYS_SHORT[weekday] ?? "Day"} ${m[3]}/${m[2]}`;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

export function parseFlexibleDateInput(
  token: string,
  nowUtcMs: number
): string | null {
  const trimmed = token.trim();
  const todayDhaka = getDhakaDateString(nowUtcMs, 0);
  const currentYear = Number(todayDhaka.slice(0, 4));

  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (!isValidCalendarDate(year, month, day)) return null;
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  const dmyYearMatch = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(trimmed);
  if (dmyYearMatch) {
    const day = Number(dmyYearMatch[1]);
    const month = Number(dmyYearMatch[2]);
    const year = Number(dmyYearMatch[3]);
    if (!isValidCalendarDate(year, month, day)) return null;
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  const dmyShortMatch = /^(\d{1,2})[/-](\d{1,2})$/.exec(trimmed);
  if (dmyShortMatch) {
    const day = Number(dmyShortMatch[1]);
    const month = Number(dmyShortMatch[2]);
    if (!isValidCalendarDate(currentYear, month, day)) return null;
    const candidate = `${currentYear}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    if (candidate >= todayDhaka) {
      return candidate;
    }
    const nextYear = currentYear + 1;
    if (!isValidCalendarDate(nextYear, month, day)) return null;
    return `${nextYear}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  return null;
}
