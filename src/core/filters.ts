import { formatDateDdMm } from "./bookability.js";
import type {
  DetectedEvent,
  ShowRecord,
  SubscriberRecord,
  TimeSlotFilter,
  VenueRecord
} from "./types.js";

/**
 * Returns true if YYYY-MM-DD falls on a Bangladesh weekend (Friday = 5, Saturday = 6).
 */
export function isBangladeshWeekend(dateStr: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return false;
  const day = new Date(
    Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  ).getUTCDay();
  return day === 5 || day === 6;
}

export function getTimeSlot(time24: string): Exclude<TimeSlotFilter, "all"> {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time24.trim());
  const hour = m ? Number(m[1]) : 12;
  if (hour < 12) return "morning";
  if (hour < 17) return "afternoon";
  if (hour < 21) return "evening";
  return "night";
}

export function matchesSubscriberShowFilters(
  show: ShowRecord,
  sub: Pick<
    SubscriberRecord,
    | "preferredBranchIds"
    | "preferredFormat"
    | "preferredTimeSlot"
    | "weekendOnly"
    | "maxPriceBdt"
  >
): boolean {
  if (
    sub.preferredBranchIds.length > 0 &&
    !sub.preferredBranchIds.includes(show.venueId)
  ) {
    return false;
  }

  if (sub.preferredFormat !== "all") {
    const showFmt = (show.format || "2D").trim().toUpperCase();
    if (showFmt !== sub.preferredFormat.toUpperCase()) {
      return false;
    }
  }

  if (sub.preferredTimeSlot !== "all") {
    if (getTimeSlot(show.showTime) !== sub.preferredTimeSlot) {
      return false;
    }
  }

  if (sub.weekendOnly && !isBangladeshWeekend(show.showDate)) {
    return false;
  }

  if (
    sub.maxPriceBdt !== null &&
    show.minPriceBdt !== null &&
    show.minPriceBdt > sub.maxPriceBdt
  ) {
    return false;
  }

  return true;
}

export function matchesSubscriberAlertFilters(
  show: ShowRecord,
  sub: Pick<
    SubscriberRecord,
    | "preferredBranchIds"
    | "preferredFormat"
    | "preferredTimeSlot"
    | "weekendOnly"
    | "maxPriceBdt"
    | "alertDisabledDates"
    | "alertAllowedDates"
  >
): boolean {
  if (
    sub.preferredBranchIds.length > 0 &&
    !sub.preferredBranchIds.includes(show.venueId)
  ) {
    return false;
  }

  if (sub.preferredFormat !== "all") {
    const showFmt = (show.format || "2D").trim().toUpperCase();
    if (showFmt !== sub.preferredFormat.toUpperCase()) {
      return false;
    }
  }

  if (sub.preferredTimeSlot !== "all") {
    if (getTimeSlot(show.showTime) !== sub.preferredTimeSlot) {
      return false;
    }
  }

  if (
    sub.maxPriceBdt !== null &&
    show.minPriceBdt !== null &&
    show.minPriceBdt > sub.maxPriceBdt
  ) {
    return false;
  }

  if (sub.alertAllowedDates.length > 0) {
    return sub.alertAllowedDates.includes(show.showDate);
  }

  if (sub.alertDisabledDates.includes(show.showDate)) {
    return false;
  }

  if (sub.weekendOnly && !isBangladeshWeekend(show.showDate)) {
    return false;
  }

  return true;
}

export function describeAlertDayFilter(
  sub: Pick<SubscriberRecord, "alertDisabledDates" | "alertAllowedDates">,
  todayDhaka?: string
): string {
  const allowed = (sub.alertAllowedDates ?? [])
    .filter((d) => !todayDhaka || d >= todayDhaka)
    .sort();
  if (allowed.length > 0) {
    return `Only ${allowed.map((d) => formatDateDdMm(d)).join(", ")}`;
  }

  const disabled = (sub.alertDisabledDates ?? [])
    .filter((d) => !todayDhaka || d >= todayDhaka)
    .sort();
  if (disabled.length > 0) {
    return `All except ${disabled.map((d) => formatDateDdMm(d)).join(", ")}`;
  }

  return "All days";
}

export function isValidEmail(email: string): boolean {
  const trimmed = email.trim();
  if (trimmed.length === 0 || trimmed.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed);
}

export function matchHighAlertShows(
  event: Pick<DetectedEvent, "eventType" | "movie" | "shows">,
  sub: Pick<
    SubscriberRecord,
    "preferredBranchIds" | "highAlertDates" | "highAlertMovieIds" | "highAlertBranchIds"
  >,
  todayDhaka?: string
): ShowRecord[] {
  if (event.eventType === "new_coming_soon" || event.shows.length === 0) {
    return [];
  }

  const dates = (sub.highAlertDates ?? []).filter(
    (d) => !todayDhaka || d >= todayDhaka
  );
  const movies = sub.highAlertMovieIds ?? [];
  const highBranches = sub.highAlertBranchIds ?? [];
  if (dates.length === 0 && movies.length === 0 && highBranches.length === 0) {
    return [];
  }

  if (movies.length > 0 && !movies.includes(event.movie.id)) {
    return [];
  }

  const dateSet = dates.length > 0 ? new Set(dates) : null;
  const effectiveBranches =
    highBranches.length > 0 ? highBranches : sub.preferredBranchIds;
  const branchSet =
    effectiveBranches.length > 0 ? new Set(effectiveBranches) : null;

  return event.shows.filter(
    (s) =>
      (!branchSet || branchSet.has(s.venueId)) &&
      (!dateSet || dateSet.has(s.showDate))
  );
}

export function hasActiveExtraFilters(
  sub: Pick<
    SubscriberRecord,
    "preferredFormat" | "preferredTimeSlot" | "weekendOnly" | "maxPriceBdt"
  >
): boolean {
  return (
    sub.preferredFormat !== "all" ||
    sub.preferredTimeSlot !== "all" ||
    sub.weekendOnly ||
    sub.maxPriceBdt !== null
  );
}

const TIME_LABELS: Record<Exclude<TimeSlotFilter, "all">, string> = {
  morning: "Morning (<12 PM)",
  afternoon: "Afternoon (12–5 PM)",
  evening: "Evening (5–9 PM)",
  night: "Night (9 PM+)"
};

export function describeActiveFilters(
  sub: Pick<
    SubscriberRecord,
    | "preferredBranchIds"
    | "preferredFormat"
    | "preferredTimeSlot"
    | "weekendOnly"
    | "maxPriceBdt"
  >,
  venues: VenueRecord[]
): string {
  const parts: string[] = [];

  if (sub.preferredBranchIds.length === 0) {
    parts.push("All branches");
  } else {
    const venueMap = new Map(venues.map((v) => [v.id, v]));
    parts.push(
      sub.preferredBranchIds
        .map((id) => venueMap.get(id)?.shortCode ?? id)
        .join(", ")
    );
  }

  if (sub.preferredFormat !== "all") parts.push(sub.preferredFormat);
  if (sub.preferredTimeSlot !== "all") {
    parts.push(TIME_LABELS[sub.preferredTimeSlot]);
  }
  if (sub.weekendOnly) parts.push("Fri–Sat only");
  if (sub.maxPriceBdt !== null) parts.push(`≤৳${sub.maxPriceBdt}`);

  return parts.join(" · ");
}
