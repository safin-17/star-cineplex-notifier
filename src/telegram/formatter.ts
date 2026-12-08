import {
  buildMovieUrl,
  buildShowBookingUrl,
  formatDhakaTimestamp,
  formatPriceBdt,
  formatTime12h,
  getDhakaWeekDates,
  isComingSoonMovie
} from "../core/bookability.js";
import {
  describeActiveFilters,
  hasActiveExtraFilters,
  matchesSubscriberShowFilters
} from "../core/filters.js";
import { renderAsciiSeatMap } from "../core/seats.js";
import type {
  DetectedEvent,
  MonitorSettings,
  MovieRecord,
  RawShowAvailability,
  SeatBlockOption,
  ShowRecord,
  ShowWatchRecord,
  SubscriberRecord,
  VenueRecord
} from "../core/types.js";

export interface TelegramInlineButton {
  text: string;
  url?: string;
  callback_data?: string;
}

export type TelegramInlineKeyboard = TelegramInlineButton[][];

export interface FormattedTelegramEvent {
  text: string;
  photoUrl: string | null;
  inlineKeyboard: TelegramInlineKeyboard;
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function eventHeader(eventType: DetectedEvent["eventType"]): string {
  switch (eventType) {
    case "movie_bookable":
      return "🎬 <b>TICKETS NOW BOOKABLE!</b>";
    case "new_showtimes":
      return "🆕 <b>NEW SHOWTIME ADDED</b>";
    case "show_reopened":
      return "🔓 <b>TICKETS RE-OPENED</b>";
    case "new_coming_soon":
      return "📣 <b>NEW COMING SOON MOVIE</b>";
  }
}

export function formatEventMessage(
  event: DetectedEvent
): FormattedTelegramEvent {
  const { movie, shows, venuesById } = event;
  const lines: string[] = [
    ...(event.isWatchlistHit ? ["⭐ <b>WATCHLIST ALERT!</b>"] : []),
    eventHeader(event.eventType),
    `<b>${escapeHtml(movie.titleEn)}</b>`
  ];

  if (event.eventType === "new_coming_soon") {
    const relDate = movie.localReleaseDate ?? movie.releaseDate;
    if (relDate) {
      lines.push(`📅 Expected Release: <b>${escapeHtml(relDate)}</b>`);
    }
    if (movie.genres.length > 0) {
      lines.push(`🎭 Genres: ${escapeHtml(movie.genres.join(", "))}`);
    }
    lines.push("", "<i>Status: Coming Soon (not yet bookable)</i>");

    return {
      text: lines.join("\n"),
      photoUrl: movie.posterUrl,
      inlineKeyboard: [
        [{ text: "🎬 View on Star Cineplex", url: buildMovieUrl(movie.slug) }]
      ]
    };
  }

  // Group shows by venue -> date
  const maxDisplayedShows = 12;
  const displayedShows = shows.slice(0, maxDisplayedShows);
  const hiddenCount = Math.max(0, shows.length - displayedShows.length);

  // Price summary across shows
  const minPrices = shows
    .map((s) => s.minPriceBdt)
    .filter((p): p is number => p !== null);
  const maxPrices = shows
    .map((s) => s.maxPriceBdt)
    .filter((p): p is number => p !== null);
  const priceText =
    minPrices.length > 0
      ? formatPriceBdt(
          Math.min(...minPrices),
          maxPrices.length > 0 ? Math.max(...maxPrices) : null
        )
      : null;

  const formats = Array.from(new Set(shows.map((s) => s.format))).join(" / ");
  if (formats || priceText) {
    const meta = [formats ? `🎞 ${escapeHtml(formats)}` : null, priceText]
      .filter(Boolean)
      .join(" · ");
    lines.push(meta);
  }

  lines.push("");

  // Group by venueId -> date -> ShowRecord[]
  const byVenue = new Map<string, Map<string, ShowRecord[]>>();
  for (const show of displayedShows) {
    let byDate = byVenue.get(show.venueId);
    if (!byDate) {
      byDate = new Map<string, ShowRecord[]>();
      byVenue.set(show.venueId, byDate);
    }
    const list = byDate.get(show.showDate) ?? [];
    list.push(show);
    byDate.set(show.showDate, list);
  }

  for (const [venueId, byDate] of byVenue.entries()) {
    const venue = venuesById[venueId];
    const venueLabel = venue
      ? `${venue.nameEn} (${venue.shortCode})`
      : venueId;
    lines.push(`📍 <b>${escapeHtml(venueLabel)}</b>`);

    for (const [date, dateShows] of byDate.entries()) {
      const slots = dateShows
        .map((s) => {
          const fmt = s.format && s.format !== "2D" ? ` ${s.format}` : "";
          return `${formatTime12h(s.showTime)}${fmt} (${s.availableSeats} seats)`;
        })
        .join(", ");
      lines.push(`  • <b>${escapeHtml(date)}:</b> ${escapeHtml(slots)}`);
    }
  }

  if (hiddenCount > 0) {
    lines.push(`\n<i>+ ${hiddenCount} more showtime(s) available on site</i>`);
  }

  if (event.seatRecommendations && event.seatRecommendations.length > 0) {
    const seatCount = event.seatRecommendations[0]!.seatCount;
    lines.push("", `🎯 <b>Best ${seatCount} Middle Seat${seatCount === 1 ? "" : "s"}:</b>`);
    for (const rec of event.seatRecommendations) {
      const primary = rec.bestOptions[0];
      if (!primary) continue;
      const alt = rec.bestOptions[1];
      const altText = alt ? ` · alt: <b>${escapeHtml(alt.labels.join(", "))}</b>` : "";
      lines.push(
        `  • ${escapeHtml(rec.venueShortCode)} ${escapeHtml(formatTime12h(rec.showTime))}: <b>${escapeHtml(primary.labels.join(", "))}</b> (${escapeHtml(primary.category)})${altText}`
      );
    }
  }

  const inlineKeyboard: TelegramInlineKeyboard = [];
  for (const show of shows.slice(0, 3)) {
    const venue = venuesById[show.venueId];
    const code = venue?.shortCode ?? "";
    const btnLabel = `🎟 Book ${formatTime12h(show.showTime)}${code ? ` (${code})` : ""} · ${show.showDate.slice(5)}`;
    inlineKeyboard.push([
      { text: btnLabel, url: buildShowBookingUrl(show.id) }
    ]);
  }
  inlineKeyboard.push([
    { text: "🎬 All Showtimes", url: buildMovieUrl(movie.slug) }
  ]);

  return {
    text: lines.join("\n"),
    photoUrl: movie.posterUrl,
    inlineKeyboard
  };
}

export function buildQuickNavRows(
  activeTab?:
    | "movies"
    | "week"
    | "watch"
    | "filters"
    | "comingsoon"
    | "branches"
    | "seats"
    | "status"
): TelegramInlineKeyboard {
  return [
    [
      {
        text: `${activeTab === "movies" ? "• " : ""}🎬 Movies`,
        callback_data: "nav:movies"
      },
      {
        text: `${activeTab === "week" ? "• " : ""}📅 Week`,
        callback_data: "nav:week"
      },
      {
        text: `${activeTab === "watch" ? "• " : ""}⭐ Watch`,
        callback_data: "nav:watch"
      },
      {
        text: `${activeTab === "filters" ? "• " : ""}🎛 Filters`,
        callback_data: "nav:filters"
      }
    ],
    [
      {
        text: `${activeTab === "branches" ? "• " : ""}📍 Branches`,
        callback_data: "nav:branches"
      },
      {
        text: `${activeTab === "seats" ? "• " : ""}🎯 Seats`,
        callback_data: "nav:seats"
      },
      {
        text: `${activeTab === "comingsoon" ? "• " : ""}📣 Soon`,
        callback_data: "nav:comingsoon"
      },
      {
        text: `${activeTab === "status" ? "• " : ""}📊 Status`,
        callback_data: "nav:status"
      }
    ]
  ];
}

function truncateLabel(text: string, maxLen = 28): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1)}…`;
}

export function formatStatusMessage(input: {
  settings: MonitorSettings;
  venues: VenueRecord[];
  movies: MovieRecord[];
  shows: ShowRecord[];
  preferredBranchIds?: string[];
  preferredSeatCount?: number;
  isSubscribed?: boolean;
  isOwner?: boolean;
}): { text: string; inlineKeyboard: TelegramInlineKeyboard } {
  const { settings, venues, movies, shows } = input;
  const branchIds = input.preferredBranchIds ?? settings.preferredBranchIds;
  const seatCount = input.preferredSeatCount ?? settings.preferredSeatCount;
  const isSubscribed = input.isSubscribed ?? true;
  const isOwner = input.isOwner ?? true;

  const bookableShows = shows.filter((s) => s.isBookable);
  const bookableMovieIds = new Set(bookableShows.map((s) => s.movieId));
  const comingSoonCount = movies.filter(
    (m) => !bookableMovieIds.has(m.id) && isComingSoonMovie(m)
  ).length;

  const branchSummary =
    branchIds.length === 0
      ? `All ${venues.length} branches`
      : branchIds
          .map((id) => venues.find((v) => v.id === id)?.shortCode ?? id)
          .join(", ");

  const statusEmoji = settings.enabled ? "🟢 Active" : "⏸ Paused";

  const lines = [
    `🍿 <b>Star Cineplex Notifier Status</b>`,
    "",
    `• <b>Global Monitor:</b> ${statusEmoji} (every ${settings.intervalMinutes} min${settings.intervalMinutes === 1 ? " · Turbo" : ""})`,
    `• <b>This Chat Alerts:</b> ${isSubscribed ? "🔔 Subscribed" : "🔕 Unsubscribed (/start to enable)"}`,
    `• <b>Preferred Seats:</b> ${seatCount} side-by-side middle`,
    `• <b>Branches:</b> ${escapeHtml(branchSummary)}`,
    `• <b>Last Check:</b> ${escapeHtml(formatDhakaTimestamp(settings.lastSuccessfulCheckAt))}`,
    `• <b>Last Release Alert:</b> ${escapeHtml(formatDhakaTimestamp(settings.lastDetectedUpdateAt))}`,
    `• <b>Catalog:</b> ${bookableMovieIds.size} bookable movies (${bookableShows.length} bookable shows), ${comingSoonCount} coming soon`,
    `• <b>Consecutive Errors:</b> ${settings.consecutiveErrors}`
  ];

  const inlineKeyboard: TelegramInlineKeyboard = [];
  if (isOwner) {
    inlineKeyboard.push([
      settings.enabled
        ? { text: "⏸ Pause Monitoring", callback_data: "monitor:pause" }
        : { text: "▶️ Resume Monitoring", callback_data: "monitor:resume" }
    ]);
  }
  inlineKeyboard.push(...buildQuickNavRows("status"));

  return { text: lines.join("\n"), inlineKeyboard };
}

export function formatNowShowingMessage(input: {
  movies: MovieRecord[];
  shows: ShowRecord[];
  venues: VenueRecord[];
  settings: MonitorSettings;
  subscriber?: SubscriberRecord;
  preferredBranchIds?: string[];
  preferredSeatCount?: number;
}): { text: string; inlineKeyboard: TelegramInlineKeyboard } {
  const { movies, shows, venues, settings, subscriber } = input;
  const branchIds =
    subscriber?.preferredBranchIds ??
    input.preferredBranchIds ??
    settings.preferredBranchIds;
  const seatCount =
    subscriber?.preferredSeatCount ??
    input.preferredSeatCount ??
    settings.preferredSeatCount;
  const filterSub: Pick<
    SubscriberRecord,
    | "preferredBranchIds"
    | "preferredFormat"
    | "preferredTimeSlot"
    | "weekendOnly"
    | "maxPriceBdt"
  > = subscriber ?? {
    preferredBranchIds: branchIds,
    preferredFormat: "all",
    preferredTimeSlot: "all",
    weekendOnly: false,
    maxPriceBdt: null
  };

  const movieMap = new Map(movies.map((m) => [m.id, m]));
  const venueMap = new Map(venues.map((v) => [v.id, v]));

  const byMovie = new Map<string, ShowRecord[]>();
  for (const s of shows) {
    if (!s.isBookable) continue;
    if (!matchesSubscriberShowFilters(s, filterSub)) continue;
    const list = byMovie.get(s.movieId) ?? [];
    list.push(s);
    byMovie.set(s.movieId, list);
  }

  const filterSummary = describeActiveFilters(filterSub, venues);

  if (byMovie.size === 0) {
    return {
      text: `🎬 <b>Currently Bookable Movies</b>\n🎛 Active Filters: <b>${escapeHtml(filterSummary)}</b>\n\nNo bookable showtimes match your current branch/format/time/budget filters.`,
      inlineKeyboard: [
        [
          { text: "📍 Branches", callback_data: "nav:branches" },
          { text: "🎛 Filters", callback_data: "nav:filters" }
        ],
        ...buildQuickNavRows("movies")
      ]
    };
  }

  const lines = [
    `🎬 <b>Currently Bookable Movies (${byMovie.size})</b>`,
    `🎛 <b>${escapeHtml(filterSummary)}</b> · 🎯 <b>${seatCount}</b> seats`,
    "<i>Tap any movie below to see its showtimes &amp; direct seat-map links:</i>",
    ""
  ];

  const movieButtons: TelegramInlineButton[] = [];
  for (const [movieId, movieShows] of byMovie.entries()) {
    const movie = movieMap.get(movieId);
    if (!movie) continue;
    const branches = Array.from(
      new Set(
        movieShows.map((s) => venueMap.get(s.venueId)?.shortCode ?? s.venueId)
      )
    ).join(", ");
    const dates = Array.from(new Set(movieShows.map((s) => s.showDate))).sort();
    lines.push(
      `• <a href="${buildMovieUrl(movie.slug)}"><b>${escapeHtml(movie.titleEn)}</b></a> — ${movieShows.length} shows (${escapeHtml(branches)}) [${escapeHtml(dates.join(", "))}]`
    );
    if (movieButtons.length < 12) {
      movieButtons.push({
        text: `🎟 ${truncateLabel(movie.titleEn, 24)} (${movieShows.length})`,
        callback_data: `movie:${movie.id}`
      });
    }
  }

  const inlineKeyboard: TelegramInlineKeyboard = [];
  for (let i = 0; i < movieButtons.length; i += 2) {
    inlineKeyboard.push(movieButtons.slice(i, i + 2));
  }
  inlineKeyboard.push(...buildQuickNavRows("movies"));

  return { text: lines.join("\n"), inlineKeyboard };
}

export function formatMovieShowtimesMessage(input: {
  movie: MovieRecord;
  shows: ShowRecord[];
  venues: VenueRecord[];
  subscriber?: SubscriberRecord;
  preferredBranchIds: string[];
  preferredSeatCount: number;
  seatRecsByShowId: Map<string, SeatBlockOption[]>;
  selectedDate?: string | null;
}): { text: string; inlineKeyboard: TelegramInlineKeyboard } {
  const {
    movie,
    shows,
    venues,
    subscriber,
    preferredBranchIds,
    preferredSeatCount,
    seatRecsByShowId,
    selectedDate = null
  } = input;
  const venueMap = new Map(venues.map((v) => [v.id, v]));
  const filterSub: Pick<
    SubscriberRecord,
    | "preferredBranchIds"
    | "preferredFormat"
    | "preferredTimeSlot"
    | "weekendOnly"
    | "maxPriceBdt"
  > = subscriber ?? {
    preferredBranchIds,
    preferredFormat: "all",
    preferredTimeSlot: "all",
    weekendOnly: false,
    maxPriceBdt: null
  };

  const allMovieShows = shows
    .filter(
      (s) =>
        s.movieId === movie.id &&
        s.isBookable &&
        matchesSubscriberShowFilters(s, filterSub)
    )
    .sort((a, b) => {
      if (a.showDate !== b.showDate) return a.showDate.localeCompare(b.showDate);
      if (a.showTime !== b.showTime) return a.showTime.localeCompare(b.showTime);
      return a.id.localeCompare(b.id);
    });

  const availableDates = Array.from(
    new Set(allMovieShows.map((s) => s.showDate))
  ).sort();

  const filtered = selectedDate
    ? allMovieShows.filter((s) => s.showDate === selectedDate)
    : allMovieShows;

  const filterSummary = describeActiveFilters(filterSub, venues);
  const inWatchlist = subscriber?.watchlistMovieIds.includes(movie.id) ?? false;

  if (filtered.length === 0) {
    return {
      text: `🎬 <b>${escapeHtml(movie.titleEn)}</b>\n🎛 <b>${escapeHtml(filterSummary)}</b>${selectedDate ? ` · 📅 <b>${escapeHtml(selectedDate)}</b>` : ""}\n\nNo bookable showtimes match your current filters right now.`,
      inlineKeyboard: [
        [
          { text: "« Movies", callback_data: "nav:movies" },
          { text: "🎛 Filters", callback_data: "nav:filters" },
          { text: "📍 Branches", callback_data: "nav:branches" }
        ],
        [
          { text: "ℹ️ Movie Info", callback_data: `minfo:${movie.id}` },
          {
            text: inWatchlist ? "✅ Watchlisted" : "⭐ Watchlist",
            callback_data: `witog:${movie.id}`
          }
        ],
        [{ text: "🎬 Full Movie Page", url: buildMovieUrl(movie.slug) }]
      ]
    };
  }

  const lines = [
    `🎬 <b>${escapeHtml(movie.titleEn)}</b>`,
    `🎛 <b>${escapeHtml(filterSummary)}</b>${selectedDate ? ` · 📅 <b>${escapeHtml(selectedDate)}</b>` : ""} · 🎯 Best <b>${preferredSeatCount}</b> seats`,
    ""
  ];

  // Group by venue -> date
  const byVenue = new Map<string, Map<string, ShowRecord[]>>();
  for (const s of filtered.slice(0, 14)) {
    let byDate = byVenue.get(s.venueId);
    if (!byDate) {
      byDate = new Map<string, ShowRecord[]>();
      byVenue.set(s.venueId, byDate);
    }
    const list = byDate.get(s.showDate) ?? [];
    list.push(s);
    byDate.set(s.showDate, list);
  }

  for (const [venueId, byDate] of byVenue.entries()) {
    const venue = venueMap.get(venueId);
    const vLabel = venue ? `${venue.nameEn} (${venue.shortCode})` : venueId;
    lines.push(`📍 <b>${escapeHtml(vLabel)}</b>`);
    for (const [date, dShows] of byDate.entries()) {
      for (const s of dShows) {
        const fmt = s.format && s.format !== "2D" ? ` ${s.format}` : "";
        const price = formatPriceBdt(s.minPriceBdt, s.maxPriceBdt);
        const recs = seatRecsByShowId.get(s.id);
        const recText =
          recs && recs.length > 0
            ? ` → 🎯 <b>${escapeHtml(recs[0]!.labels.join(", "))}</b> (${escapeHtml(recs[0]!.category)})`
            : "";
        lines.push(
          `  • ${escapeHtml(date.slice(5))} <b>${escapeHtml(formatTime12h(s.showTime))}</b>${escapeHtml(fmt)} (${s.availableSeats} seats${price ? `, ${price}` : ""})${recText}`
        );
      }
    }
  }

  if (filtered.length > 14) {
    lines.push(`\n<i>+ ${filtered.length - 14} more showtime(s) on Star Cineplex</i>`);
  }

  lines.push("", "<i>Tap 🎟 to open the seat map, or 🗺 to preview seats in Telegram:</i>");

  const inlineKeyboard: TelegramInlineKeyboard = [];
  for (const s of filtered.slice(0, 10)) {
    const code = venueMap.get(s.venueId)?.shortCode ?? "";
    const recs = seatRecsByShowId.get(s.id);
    const seatHint =
      recs && recs.length > 0 ? ` · 🎯 ${recs[0]!.labels.join(",")}` : "";
    const btnText = `🎟 ${code} ${s.showDate.slice(5)} ${formatTime12h(s.showTime)}${seatHint}`;
    inlineKeyboard.push([
      { text: btnText, url: buildShowBookingUrl(s.id) },
      { text: "🗺 Map", callback_data: `smap:${s.id}` }
    ]);
  }

  if (availableDates.length > 1) {
    const dateRow: TelegramInlineButton[] = [
      {
        text: `${selectedDate === null ? "• " : ""}All Dates`,
        callback_data: `movie:${movie.id}`
      },
      ...availableDates.slice(0, 4).map((d) => ({
        text: `${selectedDate === d ? "• " : ""}${d.slice(5)}`,
        callback_data: `wmov:${d}:${movie.id}`
      }))
    ];
    inlineKeyboard.push(dateRow);
  }

  inlineKeyboard.push([
    { text: "ℹ️ Info & Trailer", callback_data: `minfo:${movie.id}` },
    {
      text: inWatchlist ? "✅ Watchlisted" : "⭐ Add to Watchlist",
      callback_data: `witog:${movie.id}`
    }
  ]);
  inlineKeyboard.push([
    { text: "« Movies", callback_data: "nav:movies" },
    { text: "📅 Week", callback_data: "nav:week" },
    { text: "🎛 Filters", callback_data: "nav:filters" },
    { text: `🎯 Seats (${preferredSeatCount})`, callback_data: "nav:seats" }
  ]);
  inlineKeyboard.push([
    { text: "🎬 All Showtimes on Website", url: buildMovieUrl(movie.slug) }
  ]);

  return { text: lines.join("\n"), inlineKeyboard };
}

export function formatWeekScheduleMessage(input: {
  movies: MovieRecord[];
  shows: ShowRecord[];
  venues: VenueRecord[];
  subscriber?: SubscriberRecord;
  preferredBranchIds: string[];
  preferredSeatCount: number;
  selectedDate: string | null;
  visibilityHorizonDays: number | null;
  nowUtcMs: number;
}): { text: string; inlineKeyboard: TelegramInlineKeyboard } {
  const {
    movies,
    shows,
    venues,
    subscriber,
    preferredBranchIds,
    preferredSeatCount,
    selectedDate,
    visibilityHorizonDays,
    nowUtcMs
  } = input;

  const movieMap = new Map(movies.map((m) => [m.id, m]));
  const venueMap = new Map(venues.map((v) => [v.id, v]));
  const filterSub: Pick<
    SubscriberRecord,
    | "preferredBranchIds"
    | "preferredFormat"
    | "preferredTimeSlot"
    | "weekendOnly"
    | "maxPriceBdt"
  > = subscriber ?? {
    preferredBranchIds,
    preferredFormat: "all",
    preferredTimeSlot: "all",
    weekendOnly: false,
    maxPriceBdt: null
  };

  const weekDates = getDhakaWeekDates(nowUtcMs, 7);
  const weekDateSet = new Set(weekDates.map((d) => d.date));

  const bookableByDate = new Map<string, ShowRecord[]>();
  for (const s of shows) {
    if (!s.isBookable) continue;
    if (!matchesSubscriberShowFilters(s, filterSub)) continue;
    const list = bookableByDate.get(s.showDate) ?? [];
    list.push(s);
    bookableByDate.set(s.showDate, list);
  }

  // Include any extra advance-published date beyond day 7
  const extraDates = Array.from(bookableByDate.keys())
    .filter((d) => !weekDateSet.has(d))
    .sort()
    .map((d) => ({ date: d, dayShort: d.slice(5), label: d.slice(5) }));
  const allDays = [...weekDates, ...extraDates];

  const branchLabel = describeActiveFilters(filterSub, venues);

  const dayTabs: TelegramInlineButton[] = weekDates.map((d) => {
    const count = bookableByDate.get(d.date)?.length ?? 0;
    const prefix =
      selectedDate === d.date ? "• " : count > 0 ? "✅ " : "";
    return {
      text: `${prefix}${d.label}`,
      callback_data: `week:day:${d.date}`
    };
  });
  const dayRows: TelegramInlineKeyboard = [
    dayTabs.slice(0, 4),
    dayTabs.slice(4, 7)
  ];

  // Mode A: 7-Day Overview
  if (!selectedDate) {
    const horizonText =
      visibilityHorizonDays !== null
        ? `Star Cineplex currently publishes schedules <b>${visibilityHorizonDays + 1} day(s)</b> at a time (today + ${visibilityHorizonDays}d) and I scan every <b>1 min</b> for newly opened days.`
        : "I scan every <b>1 min</b> and alert you the instant new days open.";

    const lines = [
      "📅 <b>Weekly Schedule (Next 7 Days)</b>",
      `📍 Filter: <b>${escapeHtml(branchLabel)}</b> · 🎯 <b>${preferredSeatCount}</b> seats`,
      "",
      horizonText,
      ""
    ];

    for (const d of allDays) {
      const dayShows = bookableByDate.get(d.date) ?? [];
      if (dayShows.length > 0) {
        const mCount = new Set(dayShows.map((s) => s.movieId)).size;
        lines.push(
          `✅ <b>${escapeHtml(d.dayShort)} ${escapeHtml(d.date.slice(5))}</b> — ${mCount} movie(s), ${dayShows.length} shows`
        );
      } else {
        const releasing = movies.filter(
          (m) =>
            isComingSoonMovie(m) &&
            (m.localReleaseDate === d.date || m.releaseDate === d.date)
        );
        const relNote =
          releasing.length > 0
            ? ` (Expected: ${releasing.map((m) => escapeHtml(m.titleEn)).join(", ")})`
            : "";
        lines.push(
          `⏳ <b>${escapeHtml(d.dayShort)} ${escapeHtml(d.date.slice(5))}</b> — Not published yet${relNote}`
        );
      }
    }

    lines.push("", "<i>Tap any day below to view its movies &amp; book:</i>");

    return {
      text: lines.join("\n"),
      inlineKeyboard: [...dayRows, ...buildQuickNavRows("week")]
    };
  }

  // Mode B: Selected Day Drill-Down
  const dayMeta = allDays.find((d) => d.date === selectedDate);
  const dayTitle = dayMeta
    ? `${dayMeta.dayShort} ${selectedDate}`
    : selectedDate;
  const dayShows = bookableByDate.get(selectedDate) ?? [];

  const byMovie = new Map<string, ShowRecord[]>();
  for (const s of dayShows) {
    const list = byMovie.get(s.movieId) ?? [];
    list.push(s);
    byMovie.set(s.movieId, list);
  }

  const lines = [
    `📅 <b>Schedule · ${escapeHtml(dayTitle)}</b>`,
    `📍 Filter: <b>${escapeHtml(branchLabel)}</b> · 🎯 <b>${preferredSeatCount}</b> seats`,
    ""
  ];

  const movieButtons: TelegramInlineButton[] = [];
  if (byMovie.size === 0) {
    lines.push(
      "⏳ <b>No shows published by Star Cineplex for this date yet.</b>",
      "The monitor checks every <b>1 minute</b> and will alert you immediately when tickets open for this day."
    );
    const releasing = movies.filter(
      (m) =>
        isComingSoonMovie(m) &&
        (m.localReleaseDate === selectedDate || m.releaseDate === selectedDate)
    );
    if (releasing.length > 0) {
      lines.push(
        "",
        `📣 Expected release on this date: <b>${releasing.map((m) => escapeHtml(m.titleEn)).join(", ")}</b>`
      );
    }
  } else {
    lines.push("<i>Tap a movie below to view its showtimes &amp; seat-map links:</i>", "");
    for (const [movieId, mShows] of byMovie.entries()) {
      const movie = movieMap.get(movieId);
      if (!movie) continue;
      const branches = Array.from(
        new Set(mShows.map((s) => venueMap.get(s.venueId)?.shortCode ?? s.venueId))
      ).join(", ");
      lines.push(
        `• <b>${escapeHtml(movie.titleEn)}</b> — ${mShows.length} shows (${escapeHtml(branches)})`
      );
      if (movieButtons.length < 10) {
        movieButtons.push({
          text: `🎟 ${truncateLabel(movie.titleEn, 24)} (${mShows.length})`,
          callback_data: `wmov:${selectedDate}:${movie.id}`
        });
      }
    }
  }

  const inlineKeyboard: TelegramInlineKeyboard = [];
  for (let i = 0; i < movieButtons.length; i += 2) {
    inlineKeyboard.push(movieButtons.slice(i, i + 2));
  }
  inlineKeyboard.push(...dayRows);
  inlineKeyboard.push(...buildQuickNavRows("week"));

  return { text: lines.join("\n"), inlineKeyboard };
}

export function formatComingSoonMessage(movies: MovieRecord[]): {
  text: string;
  inlineKeyboard: TelegramInlineKeyboard;
} {
  const comingSoon = movies
    .filter((m) => isComingSoonMovie(m))
    .sort((a, b) =>
      (a.localReleaseDate ?? a.releaseDate ?? "9999").localeCompare(
        b.localReleaseDate ?? b.releaseDate ?? "9999"
      )
    );

  if (comingSoon.length === 0) {
    return {
      text: "📣 <b>Coming Soon Movies</b>\n\nNo upcoming movies listed right now.",
      inlineKeyboard: buildQuickNavRows("comingsoon")
    };
  }

  const lines = [`📣 <b>Coming Soon (${comingSoon.length})</b>`, "<i>Tap any title for synopsis, trailer &amp; watchlist:</i>", ""];
  const movieBtns: TelegramInlineButton[] = [];
  for (const m of comingSoon) {
    const rel = m.localReleaseDate ?? m.releaseDate ?? "TBA";
    lines.push(
      `• <a href="${buildMovieUrl(m.slug)}"><b>${escapeHtml(m.titleEn)}</b></a> — ${escapeHtml(rel)}`
    );
    if (movieBtns.length < 8) {
      movieBtns.push({
        text: `📣 ${truncateLabel(m.titleEn, 24)}`,
        callback_data: `minfo:${m.id}`
      });
    }
  }
  const inlineKeyboard: TelegramInlineKeyboard = [];
  for (let i = 0; i < movieBtns.length; i += 2) {
    inlineKeyboard.push(movieBtns.slice(i, i + 2));
  }
  inlineKeyboard.push(...buildQuickNavRows("comingsoon"));
  return {
    text: lines.join("\n"),
    inlineKeyboard
  };
}

export function formatWatchlistMessage(input: {
  movies: MovieRecord[];
  shows: ShowRecord[];
  venues: VenueRecord[];
  subscriber: SubscriberRecord;
  watchedShows: ShowWatchRecord[];
}): { text: string; inlineKeyboard: TelegramInlineKeyboard } {
  const { movies, shows, venues, subscriber, watchedShows } = input;
  const watchedSet = new Set(subscriber.watchlistMovieIds);
  const showMap = new Map(shows.map((s) => [s.id, s]));
  const movieMap = new Map(movies.map((m) => [m.id, m]));
  const venueMap = new Map(venues.map((v) => [v.id, v]));

  // Candidate movies: already watched + coming soon + currently bookable
  const bookableIds = new Set(
    shows.filter((s) => s.isBookable).map((s) => s.movieId)
  );
  const candidates = movies
    .filter(
      (m) =>
        watchedSet.has(m.id) ||
        isComingSoonMovie(m) ||
        bookableIds.has(m.id)
    )
    .sort((a, b) => {
      const aW = watchedSet.has(a.id) ? 0 : 1;
      const bW = watchedSet.has(b.id) ? 0 : 1;
      if (aW !== bW) return aW - bW;
      return a.titleEn.localeCompare(b.titleEn);
    });

  const lines = [
    "⭐ <b>Movie Watchlist &amp; Show Alerts</b>",
    `• <b>Watched Movies:</b> ${watchedSet.size}`,
    `• <b>Watchlist-Only Mode:</b> ${subscriber.watchlistOnly ? "🔒 ON (only watched movies alert)" : "🔔 OFF (all matching releases alert)"}`,
    ""
  ];

  if (watchedSet.size === 0) {
    lines.push("<i>No movies watched yet. Tap any movie below to star it:</i>");
  } else {
    for (const id of watchedSet) {
      const m = movieMap.get(id);
      if (m) {
        const rel = m.localReleaseDate ?? m.releaseDate ?? "";
        lines.push(
          `⭐ <b>${escapeHtml(m.titleEn)}</b>${bookableIds.has(id) ? " (Bookable now)" : rel ? ` (${escapeHtml(rel)})` : ""}`
        );
      }
    }
  }

  if (watchedShows.length > 0) {
    lines.push("", `👀 <b>Watched Showtimes (${watchedShows.length})</b> (low-seat &amp; seat-drop alerts):`);
    for (const w of watchedShows.slice(0, 6)) {
      const s = showMap.get(w.showId);
      if (!s) continue;
      const mTitle = movieMap.get(s.movieId)?.titleEn ?? "Show";
      const vCode = venueMap.get(s.venueId)?.shortCode ?? "";
      lines.push(
        `  • ${escapeHtml(mTitle)} · ${escapeHtml(vCode)} ${escapeHtml(s.showDate.slice(5))} ${escapeHtml(formatTime12h(s.showTime))} (${s.availableSeats} left)`
      );
    }
  }

  const inlineKeyboard: TelegramInlineKeyboard = [
    [
      {
        text: subscriber.watchlistOnly
          ? "🔒 Watchlist-Only: ON (tap to turn OFF)"
          : "🔔 Watchlist-Only: OFF (tap to turn ON)",
        callback_data: "wonly:toggle"
      }
    ]
  ];

  const movieBtns: TelegramInlineButton[] = candidates.slice(0, 12).map((m) => ({
    text: `${watchedSet.has(m.id) ? "⭐" : "☆"} ${truncateLabel(m.titleEn, 22)}`,
    callback_data: `wtog:${m.id}`
  }));
  for (let i = 0; i < movieBtns.length; i += 2) {
    inlineKeyboard.push(movieBtns.slice(i, i + 2));
  }

  for (const w of watchedShows.slice(0, 3)) {
    const s = showMap.get(w.showId);
    if (!s) continue;
    const vCode = venueMap.get(s.venueId)?.shortCode ?? "";
    inlineKeyboard.push([
      {
        text: `❌ Stop watching ${vCode} ${s.showDate.slice(5)} ${formatTime12h(s.showTime)}`,
        callback_data: `swatch:${s.id}`
      }
    ]);
  }

  inlineKeyboard.push(...buildQuickNavRows("watch"));
  return { text: lines.join("\n"), inlineKeyboard };
}

export function formatFiltersMessage(subscriber: SubscriberRecord): {
  text: string;
  inlineKeyboard: TelegramInlineKeyboard;
} {
  const active = hasActiveExtraFilters(subscriber);
  const lines = [
    "🎛 <b>Showtime &amp; Alert Filters</b>",
    "",
    `• <b>Format:</b> ${subscriber.preferredFormat === "all" ? "All (2D & 3D)" : subscriber.preferredFormat}`,
    `• <b>Time Window:</b> ${subscriber.preferredTimeSlot === "all" ? "All Day" : subscriber.preferredTimeSlot}`,
    `• <b>Days:</b> ${subscriber.weekendOnly ? "Weekend Only (Fri–Sat)" : "All Days"}`,
    `• <b>Max Price:</b> ${subscriber.maxPriceBdt !== null ? `≤ BDT ${subscriber.maxPriceBdt}` : "Any"}`,
    "",
    active
      ? "<i>These filters apply to /movies, /week, and release alerts for this chat.</i>"
      : "<i>All formats, times, and prices are currently shown.</i>"
  ];

  const fmtRow: TelegramInlineButton[] = (["all", "2D", "3D"] as const).map(
    (f) => ({
      text: `${subscriber.preferredFormat === f ? "✅ " : ""}${f === "all" ? "All Formats" : f}`,
      callback_data: `flt:fmt:${f}`
    })
  );

  const timeRow1: TelegramInlineButton[] = (
    [
      ["all", "All Times"],
      ["morning", "<12PM"],
      ["afternoon", "12–5PM"]
    ] as const
  ).map(([k, lbl]) => ({
    text: `${subscriber.preferredTimeSlot === k ? "✅ " : ""}${lbl}`,
    callback_data: `flt:time:${k}`
  }));

  const timeRow2: TelegramInlineButton[] = (
    [
      ["evening", "5–9PM"],
      ["night", "9PM+"]
    ] as const
  ).map(([k, lbl]) => ({
    text: `${subscriber.preferredTimeSlot === k ? "✅ " : ""}${lbl}`,
    callback_data: `flt:time:${k}`
  }));

  const dayRow: TelegramInlineButton[] = [
    {
      text: `${!subscriber.weekendOnly ? "✅ " : ""}All Days`,
      callback_data: "flt:wknd:0"
    },
    {
      text: `${subscriber.weekendOnly ? "✅ " : ""}Fri–Sat Only`,
      callback_data: "flt:wknd:1"
    }
  ];

  const priceRow: TelegramInlineButton[] = (
    [
      [0, "Any ৳"],
      [500, "≤৳500"],
      [700, "≤৳700"],
      [1000, "≤৳1000"]
    ] as const
  ).map(([p, lbl]) => {
    const isSel =
      p === 0 ? subscriber.maxPriceBdt === null : subscriber.maxPriceBdt === p;
    return {
      text: `${isSel ? "✅ " : ""}${lbl}`,
      callback_data: `flt:price:${p}`
    };
  });

  const inlineKeyboard: TelegramInlineKeyboard = [
    fmtRow,
    timeRow1,
    timeRow2,
    dayRow,
    priceRow,
    [{ text: "♻️ Reset All Filters", callback_data: "flt:reset" }],
    ...buildQuickNavRows("filters")
  ];

  return { text: lines.join("\n"), inlineKeyboard };
}

export function formatSeatMapPreviewMessage(input: {
  movie: MovieRecord;
  show: ShowRecord;
  venue: VenueRecord | undefined;
  availability: RawShowAvailability;
  bestOptions: SeatBlockOption[];
  seatCount: number;
  isWatching: boolean;
}): { text: string; inlineKeyboard: TelegramInlineKeyboard } {
  const { movie, show, venue, availability, bestOptions, seatCount, isWatching } =
    input;
  const ascii = renderAsciiSeatMap(availability, bestOptions);
  const total = availability.totalSeats ?? show.totalSeats;
  const avail = availability.availableSeats ?? show.availableSeats;
  const venueLabel = venue ? `${venue.nameEn} (${venue.shortCode})` : show.venueId;

  const primary = bestOptions[0];
  const alt = bestOptions[1];
  const recText = primary
    ? `🎯 <b>Best ${seatCount} Middle Seats:</b> <b>${escapeHtml(primary.labels.join(", "))}</b> (${escapeHtml(primary.category)})${alt ? ` · alt: <b>${escapeHtml(alt.labels.join(", "))}</b>` : ""}`
    : `⚠️ No ${seatCount} contiguous middle seats left.`;

  const text = [
    `🗺 <b>Live Seat Map · ${escapeHtml(movie.titleEn)}</b>`,
    `📍 ${escapeHtml(venueLabel)}`,
    `📅 ${escapeHtml(show.showDate)} · <b>${escapeHtml(formatTime12h(show.showTime))}</b> (${escapeHtml(show.format)}) · ${avail}/${total} seats free`,
    "",
    `<pre>${escapeHtml(ascii)}</pre>`,
    "<i>★ = best middle · · = open · × = taken</i>",
    recText
  ].join("\n");

  const inlineKeyboard: TelegramInlineKeyboard = [
    [
      {
        text: `🎟 Book Now (${primary ? primary.labels.join(",") : "Open Seat Map"})`,
        url: buildShowBookingUrl(show.id)
      }
    ],
    [
      {
        text: isWatching ? "✅ Watching Show (tap to stop)" : "👀 Watch Show (Low Seats / Drops)",
        callback_data: `swatch:${show.id}`
      },
      { text: "🔄 Refresh", callback_data: `smap:${show.id}` }
    ],
    [
      { text: "« Back to Showtimes", callback_data: `movie:${movie.id}` },
      { text: "🎬 Movies", callback_data: "nav:movies" }
    ]
  ];

  return { text, inlineKeyboard };
}

export function formatMovieInfoMessage(input: {
  movie: MovieRecord;
  shows: ShowRecord[];
  venues: VenueRecord[];
  subscriber: SubscriberRecord;
}): { text: string; inlineKeyboard: TelegramInlineKeyboard } {
  const { movie, shows, venues, subscriber } = input;
  const venueMap = new Map(venues.map((v) => [v.id, v]));
  const bookableShows = shows.filter((s) => s.movieId === movie.id && s.isBookable);
  const inWatchlist = subscriber.watchlistMovieIds.includes(movie.id);

  const metaParts: string[] = [];
  if (movie.duration > 0) metaParts.push(`${movie.duration} min`);
  if (movie.certificate) metaParts.push(movie.certificate);
  if (movie.language) metaParts.push(movie.language.toUpperCase());
  if (movie.genres.length > 0) metaParts.push(movie.genres.join(", "));

  const relDate = movie.localReleaseDate ?? movie.releaseDate;
  const lines = [
    `🎬 <b>${escapeHtml(movie.titleEn)}</b>`,
    metaParts.length > 0 ? `ℹ️ ${escapeHtml(metaParts.join(" · "))}` : "",
    relDate ? `📅 Release: <b>${escapeHtml(relDate)}</b>` : ""
  ].filter(Boolean);

  if (movie.synopsisEn) {
    const cleanSyn =
      movie.synopsisEn.length > 420
        ? `${movie.synopsisEn.slice(0, 417)}...`
        : movie.synopsisEn;
    lines.push("", escapeHtml(cleanSyn));
  }

  if (bookableShows.length > 0) {
    const byBranch = new Map<string, ShowRecord[]>();
    for (const s of bookableShows) {
      const list = byBranch.get(s.venueId) ?? [];
      list.push(s);
      byBranch.set(s.venueId, list);
    }
    lines.push("", `🎟 <b>Bookable Now (${bookableShows.length} shows):</b>`);
    for (const [vid, vShows] of byBranch.entries()) {
      const code = venueMap.get(vid)?.shortCode ?? vid;
      const mins = vShows
        .map((s) => s.minPriceBdt)
        .filter((p): p is number => p !== null);
      const maxs = vShows
        .map((s) => s.maxPriceBdt)
        .filter((p): p is number => p !== null);
      const pStr =
        mins.length > 0
          ? formatPriceBdt(
              Math.min(...mins),
              maxs.length > 0 ? Math.max(...maxs) : null
            )
          : null;
      lines.push(
        `  • <b>${escapeHtml(code)}</b>: ${vShows.length} shows${pStr ? ` (${escapeHtml(pStr)})` : ""}`
      );
    }
  } else {
    lines.push("", "<i>Status: Coming Soon (not yet bookable online)</i>");
  }

  const inlineKeyboard: TelegramInlineKeyboard = [];
  const actionRow: TelegramInlineButton[] = [];
  if (bookableShows.length > 0) {
    actionRow.push({
      text: `🎟 Showtimes (${bookableShows.length})`,
      callback_data: `movie:${movie.id}`
    });
  }
  actionRow.push({
    text: inWatchlist ? "✅ In Watchlist" : "⭐ Add to Watchlist",
    callback_data: `witog:${movie.id}`
  });
  inlineKeyboard.push(actionRow);

  const linkRow: TelegramInlineButton[] = [];
  if (movie.trailerUrl) {
    linkRow.push({ text: "▶️ Watch Trailer", url: movie.trailerUrl });
  }
  linkRow.push({
    text: "🎬 Star Cineplex Page",
    url: buildMovieUrl(movie.slug)
  });
  inlineKeyboard.push(linkRow);
  inlineKeyboard.push(...buildQuickNavRows());

  return { text: lines.join("\n"), inlineKeyboard };
}

export function formatSeatsPickerMessage(currentCount: number): {
  text: string;
  inlineKeyboard: TelegramInlineKeyboard;
} {
  const text = [
    "🎯 <b>Preferred Middle Seats</b>",
    "",
    `Currently recommending <b>${currentCount} side-by-side middle seat${currentCount === 1 ? "" : "s"}</b> in alerts &amp; showtime details.`,
    "Tap a number below to change:"
  ].join("\n");

  const row: TelegramInlineButton[] = [1, 2, 3, 4, 5, 6].map((n) => ({
    text: n === currentCount ? `✅ ${n}` : `${n}`,
    callback_data: `seats:set:${n}`
  }));

  return {
    text,
    inlineKeyboard: [row, ...buildQuickNavRows("seats")]
  };
}

export function formatBranchesMessage(
  venues: VenueRecord[],
  preferredBranchIds: string[]
): { text: string; inlineKeyboard: TelegramInlineKeyboard } {
  const selected = new Set(preferredBranchIds);
  const allSelected = selected.size === 0;

  const lines = [
    "📍 <b>Star Cineplex Branch Filter</b>",
    "",
    allSelected
      ? "Currently monitoring <b>ALL branches</b>. Tap a branch below to filter, or use <code>/branches BSC SKS</code>."
      : `Monitoring <b>${selected.size}</b> selected branch(es). Tap to toggle:`
  ];

  const inlineKeyboard: TelegramInlineKeyboard = [
    [
      {
        text: `${allSelected ? "✅" : "⬜"} Monitor All Branches`,
        callback_data: "branch:all"
      }
    ]
  ];

  for (let i = 0; i < venues.length; i += 2) {
    const row: TelegramInlineButton[] = [];
    for (const v of venues.slice(i, i + 2)) {
      const isSelected = allSelected || selected.has(v.id);
      const shortName = v.nameEn.split(",")[0] ?? v.nameEn;
      row.push({
        text: `${isSelected ? "✅" : "⬜"} ${v.shortCode} · ${shortName}`,
        callback_data: `branch:toggle:${v.shortCode}`
      });
    }
    inlineKeyboard.push(row);
  }

  inlineKeyboard.push(...buildQuickNavRows("branches"));

  return { text: lines.join("\n"), inlineKeyboard };
}

export function formatHelpMessage(isOwner = true): string {
  const lines = [
    "🍿 <b>Star Cineplex Smart Ticket Notifier</b>",
    "",
    "<b>Commands:</b>",
    "/start — Subscribe this chat/group to ticket release alerts",
    "/stop — Unsubscribe this chat/group from alerts",
    "/status — Monitor health &amp; this chat's active filters",
    "/movies — Currently bookable movies &amp; show counts",
    "/week — Browse the whole 7-day weekly schedule by day",
    "/watch — Manage your Movie Watchlist &amp; Watchlist-Only mode",
    "/filters — Set 2D/3D, time-of-day, weekend &amp; max price filters",
    "/search &lt;name&gt; — Movie info, synopsis, trailer &amp; prices",
    "/comingsoon — Upcoming movies being watched",
    "/branches — Toggle preferred cinema branches for this chat",
    "/seats &lt;1-6&gt; — Set preferred side-by-side middle seat count",
    "/help — Show this help message"
  ];

  if (isOwner) {
    lines.push(
      "",
      "<b>Admin Commands:</b>",
      "/pause — Pause global monitoring",
      "/resume — Resume global monitoring",
      "/interval &lt;1|2|3|5|10&gt; — Set check interval in minutes",
      "/check — Run an immediate live check now",
      "/subscribers — View active subscriber chats &amp; groups"
    );
  }

  return lines.join("\n");
}
