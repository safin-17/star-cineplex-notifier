import {
  buildMovieUrl,
  buildShowBookingUrl,
  formatAlertDateLabel,
  formatDateDdMm,
  formatDateDdMmYyyy,
  formatDhakaTimestamp,
  formatHumanDateLabel,
  formatPriceBdt,
  formatTime12h,
  getDhakaWeekDates,
  isComingSoonMovie,
  isFillingFast,
  isShowCurrentlyBookable
} from "../core/bookability.js";
import {
  describeActiveFilters,
  hasActiveExtraFilters,
  matchesSubscriberShowFilters
} from "../core/filters.js";
import type {
  DateAlertRecord,
  DetectedEvent,
  MonitorSettings,
  MovieRecord,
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

const ALERT_DIVIDER = "━━━━━━━━━━━━━━";

function visibleLength(html: string): number {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;|&lt;|&gt;|&quot;/g, "x").length;
}

function eventHeader(event: DetectedEvent): string {
  if (event.targetDateHit) {
    return `🚨 <b>TARGET DATE OPEN · ${escapeHtml(formatAlertDateLabel(event.targetDateHit))}</b>`;
  }
  const star = event.isWatchlistHit ? "⭐ " : "";
  switch (event.eventType) {
    case "movie_bookable":
      return `${star}🎟 <b>BOOKING OPEN</b>`;
    case "new_showtimes":
      return `${star}🆕 <b>NEW SHOWTIMES</b>`;
    case "show_reopened":
      return `${star}🔓 <b>SEATS REOPENED</b>`;
    case "new_coming_soon":
      return `${star}📣 <b>COMING SOON</b>`;
  }
}

export function formatEventMessage(
  event: DetectedEvent
): FormattedTelegramEvent {
  const { movie, shows, venuesById } = event;

  if (event.eventType === "new_coming_soon") {
    const lines: string[] = [
      eventHeader(event),
      ALERT_DIVIDER,
      `🎬 <b>${escapeHtml(movie.titleEn)}</b>`,
      ALERT_DIVIDER
    ];
    const relDate = movie.localReleaseDate ?? movie.releaseDate;
    const quoteLines: string[] = [];
    if (relDate) {
      quoteLines.push(`📅 Expected Release: <b>${escapeHtml(formatDateDdMmYyyy(relDate))}</b>`);
    }
    if (movie.genres.length > 0) {
      quoteLines.push(`🎭 ${escapeHtml(movie.genres.join(", "))}`);
    }
    if (quoteLines.length > 0) {
      lines.push(`<blockquote>${quoteLines.join("\n")}</blockquote>`);
    }
    lines.push("<i>Tap below to set a target date alert</i>");

    return {
      text: lines.join("\n"),
      photoUrl: movie.posterUrl,
      inlineKeyboard: [
        [
          { text: "📅 Set Date Alert", callback_data: `dapick:${movie.id}` },
          { text: "🎬 View Movie", url: buildMovieUrl(movie.slug) }
        ]
      ]
    };
  }

  const sortedShows = [...shows].sort((a, b) => {
    if (a.showDate !== b.showDate) return a.showDate.localeCompare(b.showDate);
    const vA = venuesById[a.venueId]?.nameEn ?? a.venueId;
    const vB = venuesById[b.venueId]?.nameEn ?? b.venueId;
    if (vA !== vB) return vA.localeCompare(vB);
    if (a.showTime !== b.showTime) return a.showTime.localeCompare(b.showTime);
    return a.id.localeCompare(b.id);
  });

  const uniqueFormats = Array.from(
    new Set(sortedShows.map((s) => s.format).filter(Boolean))
  );
  const singleNon2dFormat =
    uniqueFormats.length === 1 && uniqueFormats[0] !== "2D"
      ? ` · ${escapeHtml(uniqueFormats[0]!)}`
      : "";
  const mixedFormats = uniqueFormats.length > 1;

  const headerLines = [
    eventHeader(event),
    ALERT_DIVIDER,
    `🎬 <b>${escapeHtml(movie.titleEn)}</b> · ${sortedShows.length} show${sortedShows.length === 1 ? "" : "s"}${singleNon2dFormat}`,
    ALERT_DIVIDER
  ];

  const buildBody = (subset: ShowRecord[], hiddenCount: number): string => {
    const byDate = new Map<string, Map<string, ShowRecord[]>>();
    for (const s of subset) {
      let byVenue = byDate.get(s.showDate);
      if (!byVenue) {
        byVenue = new Map<string, ShowRecord[]>();
        byDate.set(s.showDate, byVenue);
      }
      const list = byVenue.get(s.venueId) ?? [];
      list.push(s);
      byVenue.set(s.venueId, list);
    }

    const bodyLines: string[] = [];
    for (const [date, byVenue] of byDate.entries()) {
      bodyLines.push(`🗓 <b>${escapeHtml(formatAlertDateLabel(date))}</b>`);
      const quoteLines: string[] = [];
      for (const [venueId, vShows] of byVenue.entries()) {
        const venue = venuesById[venueId];
        const venueName = venue ? venue.nameEn : venueId;
        quoteLines.push(`📍 <b>${escapeHtml(venueName)}</b>`);
        const timeLinks = vShows
          .map((s) => {
            const fmtTag =
              mixedFormats && s.format && s.format !== "2D"
                ? ` ${escapeHtml(s.format)}`
                : "";
            const hot = isFillingFast(s) ? " 🔥" : "";
            return `<a href="${buildShowBookingUrl(s.id)}">${escapeHtml(formatTime12h(s.showTime))}${fmtTag}</a>${hot}`;
          })
          .join(" · ");
        quoteLines.push(`🕒 ${timeLinks}`);
      }
      bodyLines.push(`<blockquote>${quoteLines.join("\n")}</blockquote>`);
    }

    if (hiddenCount > 0) {
      bodyLines.push(`<i>+ ${hiddenCount} more show(s) on Star Cineplex</i>`);
    }

    const hasHot = subset.some((s) => isFillingFast(s));
    bodyLines.push(
      hasHot
        ? "<i>Tap a time to open its seat page · 🔥 filling fast</i>"
        : "<i>Tap a time to open its seat page</i>"
    );

    return [...headerLines, ...bodyLines].join("\n");
  };

  let limit = Math.min(24, sortedShows.length);
  let text = buildBody(
    sortedShows.slice(0, limit),
    Math.max(0, sortedShows.length - limit)
  );
  while (limit > 4 && visibleLength(text) > 950) {
    limit = Math.max(4, limit - 3);
    text = buildBody(
      sortedShows.slice(0, limit),
      Math.max(0, sortedShows.length - limit)
    );
  }

  const inlineKeyboard: TelegramInlineKeyboard =
    sortedShows.length > 0
      ? [
          [
            { text: "🎟 Quick Book", url: buildShowBookingUrl(sortedShows[0]!.id) },
            { text: "🎬 All Showtimes", url: buildMovieUrl(movie.slug) }
          ]
        ]
      : [[{ text: "🎬 All Showtimes", url: buildMovieUrl(movie.slug) }]];

  return {
    text,
    photoUrl: movie.posterUrl,
    inlineKeyboard
  };
}

export function buildQuickNavRows(
  activeTab?:
    | "movies"
    | "week"
    | "watch"
    | "settings"
    | "filters"
    | "comingsoon"
    | "branches"
    | "seats"
    | "status"
): TelegramInlineKeyboard {
  const isSettingsSub =
    activeTab === "settings" ||
    activeTab === "filters" ||
    activeTab === "branches" ||
    activeTab === "seats" ||
    activeTab === "comingsoon" ||
    activeTab === "status";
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
        text: `${isSettingsSub ? "• " : ""}⚙️ Settings`,
        callback_data: "nav:settings"
      }
    ]
  ];
}

export function formatSettingsHubMessage(input: {
  subscriber: SubscriberRecord;
  venues: VenueRecord[];
  settings: MonitorSettings;
  isOwner: boolean;
}): { text: string; inlineKeyboard: TelegramInlineKeyboard } {
  const { subscriber, venues, settings, isOwner } = input;
  const filterSummary = describeActiveFilters(subscriber, venues);

  const text = [
    "⚙️ <b>Settings &amp; Tools</b>",
    ALERT_DIVIDER,
    `<blockquote>• <b>Filters:</b> ${escapeHtml(filterSummary)}\n• <b>Middle Seats:</b> ${subscriber.preferredSeatCount} side-by-side\n• <b>Monitor:</b> ${settings.enabled ? "🟢 Active" : "⏸ Paused"} (every ${settings.intervalMinutes} min)</blockquote>`
  ].join("\n");

  const inlineKeyboard: TelegramInlineKeyboard = [
    [
      { text: "📍 Branches", callback_data: "nav:branches" },
      { text: "🎛 Filters", callback_data: "nav:filters" }
    ],
    [
      {
        text: `🎯 Middle Seats (${subscriber.preferredSeatCount})`,
        callback_data: "nav:seats"
      },
      { text: "📅 Date Alerts", callback_data: "nav:datealerts" }
    ],
    [
      { text: "📣 Coming Soon", callback_data: "nav:comingsoon" },
      { text: "📊 Monitor Status", callback_data: "nav:status" }
    ],
    ...(isOwner
      ? [
          [
            settings.enabled
              ? { text: "⏸ Pause Monitor", callback_data: "monitor:pause" }
              : { text: "▶️ Resume Monitor", callback_data: "monitor:resume" }
          ]
        ]
      : []),
    ...buildQuickNavRows("settings")
  ];

  return { text, inlineKeyboard };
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
  nowUtcMs?: number;
}): { text: string; inlineKeyboard: TelegramInlineKeyboard } {
  const { settings, venues, movies, shows } = input;
  const nowUtcMs = input.nowUtcMs ?? Date.now();
  const branchIds = input.preferredBranchIds ?? settings.preferredBranchIds;
  const seatCount = input.preferredSeatCount ?? settings.preferredSeatCount;
  const isSubscribed = input.isSubscribed ?? true;
  const isOwner = input.isOwner ?? true;

  const bookableShows = shows.filter((s) => isShowCurrentlyBookable(s, nowUtcMs));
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
    `🍿 <b>Monitor Status</b>`,
    ALERT_DIVIDER,
    `<blockquote>• <b>Monitor:</b> ${statusEmoji} (${settings.intervalMinutes}m${settings.intervalMinutes === 1 ? " · Turbo" : ""})\n• <b>This Chat:</b> ${isSubscribed ? "🔔 Subscribed" : "🔕 Unsubscribed (/start)"}\n• <b>Branches:</b> ${escapeHtml(branchSummary)} · 🎯 ${seatCount} seats\n• <b>Last Check:</b> ${escapeHtml(formatDhakaTimestamp(settings.lastSuccessfulCheckAt))}\n• <b>Last Alert:</b> ${escapeHtml(formatDhakaTimestamp(settings.lastDetectedUpdateAt))}\n• <b>Catalog:</b> ${bookableMovieIds.size} bookable (${bookableShows.length} shows), ${comingSoonCount} coming soon\n• <b>Errors:</b> ${settings.consecutiveErrors}</blockquote>`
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
  nowUtcMs?: number;
}): { text: string; inlineKeyboard: TelegramInlineKeyboard } {
  const { movies, shows, venues, settings, subscriber } = input;
  const nowUtcMs = input.nowUtcMs ?? Date.now();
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
    if (!isShowCurrentlyBookable(s, nowUtcMs)) continue;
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
    `🎬 <b>Now Showing (${byMovie.size})</b>`,
    ALERT_DIVIDER
  ];

  const quoteLines: string[] = [];
  const movieButtons: TelegramInlineButton[] = [];
  for (const [movieId, movieShows] of byMovie.entries()) {
    const movie = movieMap.get(movieId);
    if (!movie) continue;
    const branches = Array.from(
      new Set(
        movieShows.map((s) => venueMap.get(s.venueId)?.shortCode ?? s.venueId)
      )
    ).join(", ");
    quoteLines.push(
      `• <a href="${buildMovieUrl(movie.slug)}"><b>${escapeHtml(movie.titleEn)}</b></a> · ${movieShows.length} show${movieShows.length === 1 ? "" : "s"} (${escapeHtml(branches)})`
    );
    if (movieButtons.length < 12) {
      movieButtons.push({
        text: `🎟 ${truncateLabel(movie.titleEn, 24)} (${movieShows.length})`,
        callback_data: `movie:${movie.id}`
      });
    }
  }
  lines.push(
    `<blockquote>${quoteLines.join("\n")}</blockquote>`,
    `<i>🎛 ${escapeHtml(filterSummary)} · 🎯 ${seatCount} seats · Tap a movie below</i>`
  );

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
  nowUtcMs?: number;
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
  const nowUtcMs = input.nowUtcMs ?? Date.now();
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
        isShowCurrentlyBookable(s, nowUtcMs) &&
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

  // Always show a single day at a time (default to earliest available date, e.g. Today or Tomorrow)
  const activeDate =
    selectedDate && availableDates.includes(selectedDate)
      ? selectedDate
      : (availableDates[0] ?? null);

  const filtered = activeDate
    ? allMovieShows.filter((s) => s.showDate === activeDate)
    : [];

  const filterSummary = describeActiveFilters(filterSub, venues);
  const inWatchlist = subscriber?.watchlistMovieIds.includes(movie.id) ?? false;

  if (!activeDate || filtered.length === 0) {
    return {
      text: `🎬 <b>${escapeHtml(movie.titleEn)}</b>\n🎛 <b>${escapeHtml(filterSummary)}</b>\n\nNo upcoming bookable showtimes match your current filters right now.`,
      inlineKeyboard: [
        [
          { text: "« Movies", callback_data: "nav:movies" },
          { text: "⚙️ Settings", callback_data: "nav:settings" }
        ],
        [
          { text: "ℹ️ Movie Info", callback_data: `minfo:${movie.id}` },
          {
            text: inWatchlist ? "✅ Watchlisted" : "⭐ Watchlist",
            callback_data: `witog:${movie.id}`
          }
        ]
      ]
    };
  }

  const dayLabel = formatHumanDateLabel(activeDate, nowUtcMs);
  const lines = [
    `🎬 <b>${escapeHtml(movie.titleEn)}</b>`,
    `🗓 <b>${escapeHtml(dayLabel)} (${escapeHtml(formatDateDdMm(activeDate))})</b> · ${filtered.length} show${filtered.length === 1 ? "" : "s"}`,
    ALERT_DIVIDER
  ];

  // Group by venue for the selected day
  const byVenue = new Map<string, ShowRecord[]>();
  for (const s of filtered.slice(0, 14)) {
    const list = byVenue.get(s.venueId) ?? [];
    list.push(s);
    byVenue.set(s.venueId, list);
  }

  const quoteLines: string[] = [];
  for (const [venueId, vShows] of byVenue.entries()) {
    const venue = venueMap.get(venueId);
    const vLabel = venue ? `${venue.nameEn} (${venue.shortCode})` : venueId;
    quoteLines.push(`📍 <b>${escapeHtml(vLabel)}</b>`);
    for (const s of vShows) {
      const fmt = s.format && s.format !== "2D" ? ` ${escapeHtml(s.format)}` : "";
      const hot = isFillingFast(s) ? " 🔥" : "";
      const recs = seatRecsByShowId.get(s.id);
      const recText =
        recs && recs.length > 0
          ? ` · 🎯 <b>${escapeHtml(recs[0]!.labels.join(", "))}</b>`
          : "";
      quoteLines.push(
        `🕒 <a href="${buildShowBookingUrl(s.id)}">${escapeHtml(formatTime12h(s.showTime))}</a>${fmt}${hot}${recText}`
      );
    }
  }
  lines.push(`<blockquote>${quoteLines.join("\n")}</blockquote>`);

  if (filtered.length > 14) {
    lines.push(`<i>+ ${filtered.length - 14} more show(s) on Star Cineplex</i>`);
  }

  const hasHot = filtered.some((s) => isFillingFast(s));
  lines.push(
    `<i>Tap any time to open its seat page${hasHot ? " · 🔥 filling fast" : ""}</i>`
  );

  const inlineKeyboard: TelegramInlineKeyboard = [];
  if (filtered.length <= 3) {
    for (const s of filtered) {
      const code = venueMap.get(s.venueId)?.shortCode ?? "";
      const fmt = s.format && s.format !== "2D" ? ` (${s.format})` : "";
      const recs = seatRecsByShowId.get(s.id);
      const seatHint =
        recs && recs.length > 0 ? ` · 🎯 ${recs[0]!.labels.join(",")}` : "";
      const btnText = `🎟 ${code} · ${formatTime12h(s.showTime)}${fmt}${seatHint}`;
      inlineKeyboard.push([{ text: btnText, url: buildShowBookingUrl(s.id) }]);
    }
  }

  if (availableDates.length > 1) {
    const dateRow: TelegramInlineButton[] = availableDates
      .slice(0, 4)
      .map((d) => ({
        text: `${activeDate === d ? "• " : ""}${formatHumanDateLabel(d, nowUtcMs)}`,
        callback_data: `wmov:${d}:${movie.id}`
      }));
    inlineKeyboard.push(dateRow);
  }

  inlineKeyboard.push([
    {
      text: inWatchlist ? "✅ Watchlist" : "⭐ Watchlist",
      callback_data: `witog:${movie.id}`
    },
    { text: "📅 Alert Date", callback_data: `dapick:${movie.id}` },
    { text: "👀 Watch Show", callback_data: `swpick:${activeDate}:${movie.id}` }
  ]);
  inlineKeyboard.push([
    { text: "« Movies", callback_data: "nav:movies" },
    { text: "⚙️ Settings", callback_data: "nav:settings" }
  ]);

  return { text: lines.join("\n"), inlineKeyboard };
}

export function formatShowWatchPickerMessage(input: {
  movie: MovieRecord;
  shows: ShowRecord[];
  venues: VenueRecord[];
  subscriber: SubscriberRecord;
  selectedDate: string;
  watchedShowIds: Set<string>;
  nowUtcMs?: number;
}): { text: string; inlineKeyboard: TelegramInlineKeyboard } {
  const { movie, shows, venues, subscriber, selectedDate, watchedShowIds } = input;
  const nowUtcMs = input.nowUtcMs ?? Date.now();
  const venueMap = new Map(venues.map((v) => [v.id, v]));
  const dayShows = shows
    .filter(
      (s) =>
        s.movieId === movie.id &&
        s.showDate === selectedDate &&
        isShowCurrentlyBookable(s, nowUtcMs) &&
        matchesSubscriberShowFilters(s, subscriber)
    )
    .sort((a, b) => a.showTime.localeCompare(b.showTime));

  const dayLabel = formatHumanDateLabel(selectedDate, nowUtcMs);
  const text = [
    `👀 <b>Watch Showtimes · ${escapeHtml(movie.titleEn)}</b>`,
    `📅 <b>${escapeHtml(dayLabel)} (${escapeHtml(formatDateDdMm(selectedDate))})</b>`,
    "",
    "Tap a showtime to get alerted if seats drop to <b>≤20 left</b> or if a sold-out show reopens:"
  ].join("\n");

  const inlineKeyboard: TelegramInlineKeyboard = dayShows
    .slice(0, 10)
    .map((s) => {
      const code = venueMap.get(s.venueId)?.shortCode ?? "";
      const isW = watchedShowIds.has(s.id);
      return [
        {
          text: `${isW ? "✅ Watching · " : "👀 "}${code} · ${formatTime12h(s.showTime)} (${s.availableSeats} seats)`,
          callback_data: `swatch:${s.id}`
        }
      ];
    });

  inlineKeyboard.push([
    {
      text: "« Back to Showtimes",
      callback_data: `wmov:${selectedDate}:${movie.id}`
    },
    { text: "⭐ Watchlist", callback_data: "nav:watch" }
  ]);

  return { text, inlineKeyboard };
}

export function formatWeekScheduleMessage(input: {
  movies: MovieRecord[];
  shows: ShowRecord[];
  venues: VenueRecord[];
  subscriber?: SubscriberRecord;
  dateAlerts?: DateAlertRecord[];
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
    dateAlerts = [],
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
    if (!isShowCurrentlyBookable(s, nowUtcMs)) continue;
    if (!matchesSubscriberShowFilters(s, filterSub)) continue;
    const list = bookableByDate.get(s.showDate) ?? [];
    list.push(s);
    bookableByDate.set(s.showDate, list);
  }

  // Include any extra advance-published date beyond day 7
  const extraDates = Array.from(bookableByDate.keys())
    .filter((d) => !weekDateSet.has(d))
    .sort()
    .map((d) => ({
      date: d,
      dayShort: formatDateDdMm(d),
      label: formatDateDdMm(d)
    }));
  const allDays = [...weekDates, ...extraDates];

  const branchLabel = describeActiveFilters(filterSub, venues);

  const dayTabs: TelegramInlineButton[] = weekDates.map((d) => {
    const count = bookableByDate.get(d.date)?.length ?? 0;
    const human = formatHumanDateLabel(d.date, nowUtcMs);
    const prefix =
      selectedDate === d.date ? "• " : count > 0 ? "✅ " : "";
    return {
      text: `${prefix}${human}`,
      callback_data: `week:day:${d.date}`
    };
  });
  const dayRows: TelegramInlineKeyboard = [
    dayTabs.slice(0, 4),
    dayTabs.slice(4, 7)
  ];

  const alertsByDate = new Map<string, DateAlertRecord[]>();
  for (const a of dateAlerts) {
    const list = alertsByDate.get(a.targetDate) ?? [];
    list.push(a);
    alertsByDate.set(a.targetDate, list);
  }

  // Mode A: 7-Day Overview
  if (!selectedDate) {
    const horizonText =
      visibilityHorizonDays !== null
        ? `Publishes <b>${visibilityHorizonDays + 1} day(s)</b> ahead · scans every <b>1m</b>`
        : "Scans every <b>1m</b> for newly opened days";

    const lines = [
      "📅 <b>Weekly Schedule (Next 7 Days)</b>",
      `🎛 <b>${escapeHtml(branchLabel)}</b> · 🎯 ${preferredSeatCount} seats · ${horizonText}`,
      ALERT_DIVIDER
    ];

    const quoteLines: string[] = [];
    for (const d of allDays) {
      const dayShows = bookableByDate.get(d.date) ?? [];
      const human = formatHumanDateLabel(d.date, nowUtcMs);
      const dayDisplay =
        human === "Today" || human === "Tomorrow"
          ? `${human} (${formatDateDdMm(d.date)})`
          : `${d.dayShort} ${formatDateDdMm(d.date)}`;
      const dayAlerts = alertsByDate.get(d.date) ?? [];
      const alertBadge =
        dayAlerts.length > 0
          ? ` · 🚨 ${dayAlerts.map((a) => escapeHtml(a.movieTitle)).join(", ")}`
          : "";
      if (dayShows.length > 0) {
        const mCount = new Set(dayShows.map((s) => s.movieId)).size;
        quoteLines.push(
          `✅ <b>${escapeHtml(dayDisplay)}</b> — ${mCount} movie(s), ${dayShows.length} shows${alertBadge}`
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
        quoteLines.push(
          `⏳ <b>${escapeHtml(dayDisplay)}</b> — Not published${relNote}${alertBadge}`
        );
      }
    }

    lines.push(
      `<blockquote>${quoteLines.join("\n")}</blockquote>`,
      "<i>Tap any day below to view its movies &amp; book</i>"
    );

    return {
      text: lines.join("\n"),
      inlineKeyboard: [...dayRows, ...buildQuickNavRows("week")]
    };
  }

  // Mode B: Selected Day Drill-Down
  const dayMeta = allDays.find((d) => d.date === selectedDate);
  const dayTitle = dayMeta
    ? `${dayMeta.dayShort} ${formatDateDdMm(selectedDate)}`
    : formatDateDdMm(selectedDate);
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

  const lines = [`📣 <b>Coming Soon (${comingSoon.length})</b>`, "<i>Tap any title for details &amp; watchlist:</i>", ""];
  const movieBtns: TelegramInlineButton[] = [];
  for (const m of comingSoon) {
    const rel = m.localReleaseDate ?? m.releaseDate;
    const relDisplay = rel ? formatDateDdMmYyyy(rel) : "TBA";
    lines.push(
      `• <a href="${buildMovieUrl(m.slug)}"><b>${escapeHtml(m.titleEn)}</b></a> — ${escapeHtml(relDisplay)}`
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
  dateAlerts?: DateAlertRecord[];
  nowUtcMs?: number;
}): { text: string; inlineKeyboard: TelegramInlineKeyboard } {
  const {
    movies,
    shows,
    venues,
    subscriber,
    watchedShows,
    dateAlerts = []
  } = input;
  const nowUtcMs = input.nowUtcMs ?? Date.now();
  const watchedSet = new Set(subscriber.watchlistMovieIds);
  const showMap = new Map(shows.map((s) => [s.id, s]));
  const movieMap = new Map(movies.map((m) => [m.id, m]));
  const venueMap = new Map(venues.map((v) => [v.id, v]));

  // Candidate movies: already watched + coming soon + currently bookable
  const bookableIds = new Set(
    shows.filter((s) => isShowCurrentlyBookable(s, nowUtcMs)).map((s) => s.movieId)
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
    "⭐ <b>Watchlist &amp; Alerts</b>",
    `• <b>Mode:</b> ${subscriber.watchlistOnly ? "🔒 Watchlist-Only" : "🔔 All Releases"}`,
    ALERT_DIVIDER
  ];

  const quoteLines: string[] = [];
  if (dateAlerts.length > 0) {
    quoteLines.push(`🚨 <b>Target Date Alerts (${dateAlerts.length}):</b>`);
    for (const a of dateAlerts.slice(0, 6)) {
      quoteLines.push(
        `  • <b>${escapeHtml(a.movieTitle)}</b> · ${escapeHtml(formatAlertDateLabel(a.targetDate))}`
      );
    }
  }

  if (watchedSet.size === 0) {
    quoteLines.push("<i>No movies starred yet. Tap any movie below to watch:</i>");
  } else {
    quoteLines.push(`⭐ <b>Watched Movies (${watchedSet.size}):</b>`);
    for (const id of watchedSet) {
      const m = movieMap.get(id);
      if (m) {
        const rel = m.localReleaseDate ?? m.releaseDate;
        quoteLines.push(
          `  • <b>${escapeHtml(m.titleEn)}</b>${bookableIds.has(id) ? " (Bookable)" : rel ? ` (${escapeHtml(formatDateDdMmYyyy(rel))})` : ""}`
        );
      }
    }
  }

  if (watchedShows.length > 0) {
    quoteLines.push(`👀 <b>Watched Showtimes (${watchedShows.length}):</b>`);
    for (const w of watchedShows.slice(0, 6)) {
      const s = showMap.get(w.showId);
      if (!s) continue;
      const mTitle = movieMap.get(s.movieId)?.titleEn ?? "Show";
      const vCode = venueMap.get(s.venueId)?.shortCode ?? "";
      quoteLines.push(
        `  • ${escapeHtml(mTitle)} · ${escapeHtml(vCode)} ${escapeHtml(formatDateDdMm(s.showDate))} ${escapeHtml(formatTime12h(s.showTime))} (${s.availableSeats} left)`
      );
    }
  }
  lines.push(`<blockquote>${quoteLines.join("\n")}</blockquote>`);

  const inlineKeyboard: TelegramInlineKeyboard = [
    [
      {
        text: subscriber.watchlistOnly
          ? "🔒 Watchlist-Only: ON"
          : "🔔 Watchlist-Only: OFF",
        callback_data: "wonly:toggle"
      },
      {
        text: `📅 Date Alerts (${dateAlerts.length})`,
        callback_data: "nav:datealerts"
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
        text: `❌ Stop watching ${vCode} ${formatDateDdMm(s.showDate)} ${formatTime12h(s.showTime)}`,
        callback_data: `wswatch:${s.id}`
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

export function formatMovieInfoMessage(input: {
  movie: MovieRecord;
  shows: ShowRecord[];
  venues: VenueRecord[];
  subscriber: SubscriberRecord;
  nowUtcMs?: number;
}): { text: string; inlineKeyboard: TelegramInlineKeyboard } {
  const { movie, shows, venues, subscriber } = input;
  const nowUtcMs = input.nowUtcMs ?? Date.now();
  const venueMap = new Map(venues.map((v) => [v.id, v]));
  const bookableShows = shows.filter(
    (s) => s.movieId === movie.id && isShowCurrentlyBookable(s, nowUtcMs)
  );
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
    relDate ? `📅 Release: <b>${escapeHtml(formatDateDdMmYyyy(relDate))}</b>` : ""
  ].filter(Boolean);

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

  inlineKeyboard.push([
    { text: "📅 Alert Specific Date", callback_data: `dapick:${movie.id}` },
    { text: "🎬 Star Cineplex Page", url: buildMovieUrl(movie.slug) }
  ]);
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

export function formatDateAlertsMessage(input: {
  dateAlerts: DateAlertRecord[];
  movies: MovieRecord[];
  shows: ShowRecord[];
  nowUtcMs: number;
}): { text: string; inlineKeyboard: TelegramInlineKeyboard } {
  const { dateAlerts, movies, shows, nowUtcMs } = input;
  const bookableIds = new Set(
    shows.filter((s) => isShowCurrentlyBookable(s, nowUtcMs)).map((s) => s.movieId)
  );
  const candidates = movies
    .filter((m) => isComingSoonMovie(m) || bookableIds.has(m.id))
    .sort((a, b) => a.titleEn.localeCompare(b.titleEn));

  const lines = [
    "📅 <b>Target Date Alerts</b>",
    ALERT_DIVIDER
  ];

  const quoteLines: string[] = [];
  if (dateAlerts.length === 0) {
    quoteLines.push(
      "<i>No active target date alerts.</i>",
      "Pick a movie below or send <code>/datealert 24/12 doomsday</code> so you never miss a specific day's release."
    );
  } else {
    for (const a of dateAlerts) {
      const sentNote =
        a.lastAlertedShowIds.length > 0
          ? ` (${a.lastAlertedShowIds.length} show${a.lastAlertedShowIds.length === 1 ? "" : "s"} alerted)`
          : " (watching)";
      quoteLines.push(
        `🚨 <b>${escapeHtml(a.movieTitle)}</b> · ${escapeHtml(formatAlertDateLabel(a.targetDate))}${sentNote}`
      );
    }
  }
  lines.push(
    `<blockquote>${quoteLines.join("\n")}</blockquote>`,
    "<i>Date alerts bypass weekend/watchlist filters and fire immediately when shows open.</i>"
  );

  const inlineKeyboard: TelegramInlineKeyboard = [];
  for (const a of dateAlerts.slice(0, 5)) {
    inlineKeyboard.push([
      {
        text: `❌ ${truncateLabel(a.movieTitle, 20)} · ${formatDateDdMm(a.targetDate)}`,
        callback_data: `dadel:${a.id}`
      }
    ]);
  }

  const movieBtns: TelegramInlineButton[] = candidates.slice(0, 10).map((m) => ({
    text: `📅 ${truncateLabel(m.titleEn, 22)}`,
    callback_data: `dapick:${m.id}`
  }));
  for (let i = 0; i < movieBtns.length; i += 2) {
    inlineKeyboard.push(movieBtns.slice(i, i + 2));
  }

  inlineKeyboard.push(...buildQuickNavRows("watch"));
  return { text: lines.join("\n"), inlineKeyboard };
}

export function formatDateAlertPickerMessage(input: {
  movie: MovieRecord;
  existingDates: Set<string>;
  nowUtcMs: number;
}): { text: string; inlineKeyboard: TelegramInlineKeyboard } {
  const { movie, existingDates, nowUtcMs } = input;
  const days = getDhakaWeekDates(nowUtcMs, 14);

  const lines = [
    `📅 <b>Pick Target Date · ${escapeHtml(movie.titleEn)}</b>`,
    ALERT_DIVIDER,
    `<blockquote>Tap any date below to arm or disarm a priority <b>🚨 TARGET DATE OPEN</b> alert for this movie.</blockquote>`
  ];

  const inlineKeyboard: TelegramInlineKeyboard = [];
  const btns: TelegramInlineButton[] = days.map((d) => {
    const active = existingDates.has(d.date);
    return {
      text: `${active ? "🚨 " : ""}${d.dayShort} ${formatDateDdMm(d.date)}`,
      callback_data: `daset:${d.date}:${movie.id}`
    };
  });
  for (let i = 0; i < btns.length; i += 3) {
    inlineKeyboard.push(btns.slice(i, i + 3));
  }

  inlineKeyboard.push([
    { text: "« Date Alerts", callback_data: "nav:datealerts" },
    { text: "« Movies", callback_data: "nav:movies" }
  ]);

  return { text: lines.join("\n"), inlineKeyboard };
}

export function formatHelpMessage(isOwner = true): string {
  const lines = [
    "🍿 <b>Star Cineplex Smart Ticket Notifier</b>",
    ALERT_DIVIDER,
    "<b>Browse &amp; Book:</b>",
    "/movies — Currently bookable movies",
    "/week — 7-day weekly schedule",
    "/search &lt;name&gt; — Search movies &amp; showtimes",
    "/comingsoon — Upcoming movies",
    "",
    "<b>Alerts &amp; Filters:</b>",
    "/datealert &lt;DD/MM&gt; &lt;movie&gt; — Alert for a specific day (e.g. <code>/datealert 24/12 doomsday</code>)",
    "/watch — Watchlist &amp; show alerts",
    "/filters — Format, time, weekend &amp; budget filters",
    "/branches — Filter cinema branches",
    "/seats &lt;1-6&gt; — Preferred middle seats",
    "/settings — Settings &amp; tools hub",
    "/status — Monitor health &amp; active filters",
    "/start | /stop — Subscribe or unsubscribe this chat"
  ];

  if (isOwner) {
    lines.push(
      "",
      "<b>Admin:</b>",
      "/pause | /resume — Global monitor control",
      "/interval &lt;1|2|3|5|10&gt; — Check interval (min)",
      "/check — Run immediate check",
      "/subscribers — Active chats &amp; groups"
    );
  }

  return lines.join("\n");
}
