import {
  buildMovieUrl,
  buildShowBookingUrl,
  formatAlertDateLabel,
  formatDateDdMm,
  formatDateDdMmYyyy,
  formatDhakaTimestamp,
  formatHumanDateLabel,
  formatIntensitySummary,
  formatPriceBdt,
  formatSeatCountLabel,
  formatTime12h,
  getDhakaDateString,
  getDhakaWeekDates,
  getSeatIntensity,
  getSeatIntensityIcon,
  isComingSoonMovie,
  isShowCurrentlyBookable,
  isShowUpcomingOnline
} from "../core/bookability.js";
import {
  describeActiveFilters,
  describeAlertDayFilter,
  hasActiveExtraFilters,
  matchesSubscriberShowFilters
} from "../core/filters.js";
import type {
  DetectedEvent,
  MonitorSettings,
  MovieRecord,
  ShowRecord,
  ShowWatchRecord,
  SubscriberRecord,
  VenueRecord
} from "../core/types.js";

export const BOT_USERNAME = "MoviePagluu_bot";

export function buildBotDeepLink(startParam: string): string {
  return `https://t.me/${BOT_USERNAME}?start=${encodeURIComponent(startParam)}`;
}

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
  const high = event.isHighAlert ? "🚨 <b>HIGH ALERT · " : "";
  const star = !event.isHighAlert && event.isWatchlistHit ? "⭐ " : "";
  switch (event.eventType) {
    case "movie_bookable":
      return event.isHighAlert
        ? `${high}BOOKING OPEN</b>`
        : `${star}🎟 <b>BOOKING OPEN</b>`;
    case "new_showtimes":
      return event.isHighAlert
        ? `${high}NEW SHOWTIMES</b>`
        : `${star}🆕 <b>NEW SHOWTIMES</b>`;
    case "show_reopened":
      return event.isHighAlert
        ? `${high}SEATS REOPENED</b>`
        : `${star}🔓 <b>SEATS REOPENED</b>`;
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
    lines.push("<i>Tap below to configure alert days or view movie</i>");

    return {
      text: lines.join("\n"),
      photoUrl: movie.posterUrl,
      inlineKeyboard: [
        [
          { text: "📅 Alert Days", callback_data: "nav:days" },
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
        for (const s of vShows) {
          const icon = getSeatIntensityIcon(getSeatIntensity(s));
          const seatLabel = formatSeatCountLabel(s);
          const fmtTag =
            mixedFormats && s.format && s.format !== "2D"
              ? ` ${escapeHtml(s.format)}`
              : "";
          quoteLines.push(
            `${icon} <a href="${buildShowBookingUrl(s.id)}">${escapeHtml(formatTime12h(s.showTime))}${fmtTag}</a> · ${escapeHtml(seatLabel)}`
          );
        }
      }
      bodyLines.push(`<blockquote>${quoteLines.join("\n")}</blockquote>`);
    }

    if (hiddenCount > 0) {
      bodyLines.push(`<i>+ ${hiddenCount} more show(s) on Star Cineplex</i>`);
    }

    bodyLines.push(
      "<i>Tap a time to book · 🟢 plenty · 🟡 filling · 🔥 low · 🔴 sold out</i>"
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

  const inlineKeyboard: TelegramInlineKeyboard = [];
  if (sortedShows.length >= 1 && sortedShows.length <= 4) {
    const btns: TelegramInlineButton[] = sortedShows.map((s) => {
      const code = venuesById[s.venueId]?.shortCode ?? "";
      const icon = getSeatIntensityIcon(getSeatIntensity(s));
      return {
        text: `${icon} ${code ? `${code} · ` : ""}${formatTime12h(s.showTime)}`,
        url: buildShowBookingUrl(s.id)
      };
    });
    btns.push({ text: "🎬 All Showtimes", url: buildMovieUrl(movie.slug) });
    for (let i = 0; i < btns.length; i += 2) {
      inlineKeyboard.push(btns.slice(i, i + 2));
    }
  } else {
    inlineKeyboard.push([
      { text: "🎬 All Showtimes", url: buildMovieUrl(movie.slug) }
    ]);
  }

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
  nowUtcMs?: number;
}): { text: string; inlineKeyboard: TelegramInlineKeyboard } {
  const { subscriber, venues, settings, isOwner } = input;
  const todayDhaka = getDhakaDateString(input.nowUtcMs ?? Date.now(), 0);
  const filterSummary = describeActiveFilters(subscriber, venues);
  const daySummary = describeAlertDayFilter(subscriber, todayDhaka);

  const text = [
    "⚙️ <b>Settings &amp; Tools</b>",
    ALERT_DIVIDER,
    `<blockquote>• <b>Filters:</b> ${escapeHtml(filterSummary)}\n• <b>Alert Days:</b> ${escapeHtml(daySummary)}\n• <b>Monitor:</b> ${settings.enabled ? "🟢 Active" : "⏸ Paused"} (every ${settings.intervalMinutes} min)</blockquote>`
  ].join("\n");

  const inlineKeyboard: TelegramInlineKeyboard = [
    [
      { text: "📍 Branches", callback_data: "nav:branches" },
      { text: "🎛 Filters", callback_data: "nav:filters" }
    ],
    [
      { text: "📅 Alert Days", callback_data: "nav:days" },
      { text: "📣 Coming Soon", callback_data: "nav:comingsoon" }
    ],
    [
      { text: "📊 Monitor Status", callback_data: "nav:status" },
      { text: "🚨 High Alerts", callback_data: "nav:highalerts" }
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
    `<blockquote>• <b>Monitor:</b> ${statusEmoji} (${settings.intervalMinutes}m${settings.intervalMinutes === 1 ? " · Turbo" : ""})\n• <b>This Chat:</b> ${isSubscribed ? "🔔 Subscribed" : "🔕 Unsubscribed (/start)"}\n• <b>Branches:</b> ${escapeHtml(branchSummary)}\n• <b>Last Check:</b> ${escapeHtml(formatDhakaTimestamp(settings.lastSuccessfulCheckAt))}\n• <b>Last Alert:</b> ${escapeHtml(formatDhakaTimestamp(settings.lastDetectedUpdateAt))}\n• <b>Catalog:</b> ${bookableMovieIds.size} bookable (${bookableShows.length} shows), ${comingSoonCount} coming soon\n• <b>Errors:</b> ${settings.consecutiveErrors}</blockquote>`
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
    `<i>🎛 ${escapeHtml(filterSummary)} · Tap a movie below</i>`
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
  selectedDate?: string | null;
  nowUtcMs?: number;
}): { text: string; inlineKeyboard: TelegramInlineKeyboard } {
  const {
    movie,
    shows,
    venues,
    subscriber,
    preferredBranchIds,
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
        isShowUpcomingOnline(s, nowUtcMs) &&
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
  const intensitySummary = formatIntensitySummary(filtered);
  const lines = [
    `🎬 <b>${escapeHtml(movie.titleEn)}</b>`,
    `🗓 <b>${escapeHtml(dayLabel)} (${escapeHtml(formatDateDdMm(activeDate))})</b> · ${filtered.length} show${filtered.length === 1 ? "" : "s"}`,
    ...(intensitySummary ? [`📊 ${intensitySummary}`] : []),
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
      const icon = getSeatIntensityIcon(getSeatIntensity(s));
      const seatLabel = formatSeatCountLabel(s);
      quoteLines.push(
        `${icon} <a href="${buildShowBookingUrl(s.id)}">${escapeHtml(formatTime12h(s.showTime))}</a>${fmt} · ${escapeHtml(seatLabel)}`
      );
    }
  }
  lines.push(`<blockquote>${quoteLines.join("\n")}</blockquote>`);

  if (filtered.length > 14) {
    lines.push(`<i>+ ${filtered.length - 14} more show(s) on Star Cineplex</i>`);
  }

  lines.push(
    "<i>Tap a time to book · 🟢 plenty · 🟡 filling · 🔥 low · 🔴 sold out</i>"
  );

  const inlineKeyboard: TelegramInlineKeyboard = [];
  const bookableFiltered = filtered.filter((s) => s.availableSeats > 0);
  if (bookableFiltered.length <= 3) {
    for (const s of bookableFiltered) {
      const code = venueMap.get(s.venueId)?.shortCode ?? "";
      const fmt = s.format && s.format !== "2D" ? ` (${s.format})` : "";
      const icon = getSeatIntensityIcon(getSeatIntensity(s));
      const seatLabel = formatSeatCountLabel(s);
      const btnText = `${icon} ${code} · ${formatTime12h(s.showTime)}${fmt} · ${seatLabel}`;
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
    { text: "📅 Alert Days", callback_data: "nav:days" },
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
        isShowUpcomingOnline(s, nowUtcMs) &&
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
      const icon = getSeatIntensityIcon(getSeatIntensity(s));
      const seatLabel = formatSeatCountLabel(s);
      return [
        {
          text: `${isW ? "✅ Watching · " : `${icon} `}${code} · ${formatTime12h(s.showTime)} (${seatLabel})`,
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

  // Mode A: 7-Day Overview
  if (!selectedDate) {
    const horizonText =
      visibilityHorizonDays !== null
        ? `Publishes <b>${visibilityHorizonDays + 1} day(s)</b> ahead · scans every <b>1m</b>`
        : "Scans every <b>1m</b> for newly opened days";

    const lines = [
      "📅 <b>Weekly Schedule (Next 7 Days)</b>",
      `🎛 <b>${escapeHtml(branchLabel)}</b> · ${horizonText}`,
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
      if (dayShows.length > 0) {
        const mCount = new Set(dayShows.map((s) => s.movieId)).size;
        quoteLines.push(
          `✅ <b>${escapeHtml(dayDisplay)}</b> — ${mCount} movie(s), ${dayShows.length} shows`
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
          `⏳ <b>${escapeHtml(dayDisplay)}</b> — Not published${relNote}`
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
    `📍 Filter: <b>${escapeHtml(branchLabel)}</b>`,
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
  nowUtcMs?: number;
}): { text: string; inlineKeyboard: TelegramInlineKeyboard } {
  const { movies, shows, venues, subscriber, watchedShows } = input;
  const nowUtcMs = input.nowUtcMs ?? Date.now();
  const todayDhaka = getDhakaDateString(nowUtcMs, 0);
  const dayFilterLabel = describeAlertDayFilter(subscriber, todayDhaka);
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
    `• <b>Mode:</b> ${subscriber.watchlistOnly ? "🔒 Watchlist-Only" : "🔔 All Releases"} · <b>Days:</b> ${escapeHtml(dayFilterLabel)}`,
    ALERT_DIVIDER
  ];

  const quoteLines: string[] = [];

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
        text: "📅 Alert Days",
        callback_data: "nav:days"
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
    { text: "📅 Alert Days", callback_data: "nav:days" },
    { text: "🎬 Star Cineplex Page", url: buildMovieUrl(movie.slug) }
  ]);
  inlineKeyboard.push(...buildQuickNavRows());

  return { text: lines.join("\n"), inlineKeyboard };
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

export function formatAlertDaysMessage(input: {
  subscriber: SubscriberRecord;
  mode: "mute" | "only";
  nowUtcMs: number;
}): { text: string; inlineKeyboard: TelegramInlineKeyboard } {
  const { subscriber, mode, nowUtcMs } = input;
  const todayDhaka = getDhakaDateString(nowUtcMs, 0);
  const days = getDhakaWeekDates(nowUtcMs, 14);
  const disabledSet = new Set(subscriber.alertDisabledDates ?? []);
  const allowedSet = new Set(subscriber.alertAllowedDates ?? []);
  const summary = describeAlertDayFilter(subscriber, todayDhaka);

  const lines = [
    "📅 <b>Alert Day Filter</b>",
    ALERT_DIVIDER,
    `<blockquote>• <b>Active Rule:</b> ${escapeHtml(summary)}\n• <b>Mode:</b> ${mode === "only" ? "🎯 Only Selected Days" : "🔕 Mute Specific Days"}</blockquote>`,
    mode === "only"
      ? "<i>Tap dates below to receive alerts ONLY on those days (overrides Weekend Only):</i>"
      : "<i>Tap any date below to mute/unmute ticket alerts for that day:</i>"
  ];

  const inlineKeyboard: TelegramInlineKeyboard = [
    [
      {
        text: `${mode === "mute" ? "• " : ""}🔕 Mute Days`,
        callback_data: "daym:mute"
      },
      {
        text: `${mode === "only" ? "• " : ""}🎯 Only Selected`,
        callback_data: "daym:only"
      }
    ]
  ];

  const btns: TelegramInlineButton[] = days.map((d) => {
    if (mode === "only") {
      const selected = allowedSet.has(d.date);
      return {
        text: `${selected ? "🎯 " : "⬜ "}${d.dayShort} ${formatDateDdMm(d.date)}`,
        callback_data: `dayo:${d.date}`
      };
    }
    const muted = disabledSet.has(d.date);
    return {
      text: `${muted ? "🔕 " : "✅ "}${d.dayShort} ${formatDateDdMm(d.date)}`,
      callback_data: `dayx:${d.date}`
    };
  });

  for (let i = 0; i < btns.length; i += 3) {
    inlineKeyboard.push(btns.slice(i, i + 3));
  }

  inlineKeyboard.push([
    { text: "🔕 Mute Today", callback_data: "day:mutetoday" },
    { text: "♻️ All Days", callback_data: "day:reset" }
  ]);
  inlineKeyboard.push(...buildQuickNavRows("watch"));

  return { text: lines.join("\n"), inlineKeyboard };
}

export function formatEmailSetupMessage(subscriber: SubscriberRecord): {
  text: string;
  inlineKeyboard: TelegramInlineKeyboard;
} {
  const current = subscriber.alertEmail
    ? `<b>${escapeHtml(subscriber.alertEmail)}</b>`
    : "<i>Not set</i>";
  const text = [
    "📧 <b>Personal High-Alert Email</b>",
    ALERT_DIVIDER,
    `Current: ${current}`,
    "",
    "<b>3-Step Setup:</b>",
    "1. Send <code>/myemail yourname@gmail.com</code> in this private chat",
    "2. Tap <b>🚨 High Alerts</b> to pick the movies, dates &amp; branches you want emailed",
    "3. Tap <b>🧪 Test Email</b> to verify delivery",
    "",
    "• Remove: <code>/myemail off</code>",
    "<i>Only your chosen High Alerts go to Email; normal alerts stay in Telegram. Already in a group? Send <code>/alertdays only 24/12</code> here so DM won't duplicate daily group alerts.</i>"
  ].join("\n");

  const inlineKeyboard: TelegramInlineKeyboard = [
    [
      { text: "🚨 High Alerts", callback_data: "nav:highalerts" },
      ...(subscriber.alertEmail
        ? [{ text: "🧪 Test Email", callback_data: "ha:test:email" }]
        : [])
    ],
    [{ text: "🔔 Setup ntfy Alarm", callback_data: "ha:guide:ntfy" }]
  ];

  return { text, inlineKeyboard };
}

export function formatNtfySetupMessage(subscriber: SubscriberRecord): {
  text: string;
  inlineKeyboard: TelegramInlineKeyboard;
} {
  const current = subscriber.ntfyTopic
    ? `<b>${escapeHtml(subscriber.ntfyTopic)}</b>`
    : "<i>Not set</i>";
  const text = [
    "🔔 <b>Personal High-Alert Phone Alarm (ntfy.sh — Free)</b>",
    ALERT_DIVIDER,
    `Current Topic: ${current}`,
    "",
    "<b>4-Step Setup:</b>",
    "1. Install the free <b>ntfy</b> app (Android / iPhone) or open <code>ntfy.sh</code> on PC",
    "2. Tap <b>+</b> and subscribe to your own private random topic (e.g. <code>cineplex-yourname-4821</code> — keep it secret!)",
    "3. Send <code>/myntfy cineplex-yourname-4821</code> in this private chat",
    "4. Tap <b>🚨 High Alerts</b> to choose your urgent movies, dates &amp; branches, then tap <b>🔔 Test ntfy</b>",
    "",
    "• Remove: <code>/myntfy off</code>",
    "<i>ntfy sends a loud urgent alarm (no links) telling you to book fast!</i>"
  ].join("\n");

  const inlineKeyboard: TelegramInlineKeyboard = [
    [
      { text: "🚨 High Alerts", callback_data: "nav:highalerts" },
      ...(subscriber.ntfyTopic
        ? [{ text: "🔔 Test ntfy", callback_data: "ha:test:ntfy" }]
        : [])
    ],
    [{ text: "📧 Setup Email", callback_data: "ha:guide:email" }]
  ];

  return { text, inlineKeyboard };
}

export function formatHighAlertsGuideMessage(): {
  text: string;
  inlineKeyboard: TelegramInlineKeyboard;
} {
  const text = [
    "📖 <b>High Alerts Setup Guide</b>",
    ALERT_DIVIDER,
    "<b>📧 Email Alerts:</b>",
    "1. Send <code>/myemail yourname@gmail.com</code> in this private chat",
    "2. Pick your target movies, dates &amp; branches in <b>🚨 High Alerts</b>",
    "3. Tap <b>🧪 Test Email</b> to verify",
    "",
    "<b>🔔 ntfy Loud Phone Alarm (Free):</b>",
    "1. Install the <b>ntfy</b> app (Android / iPhone) or open <code>ntfy.sh</code>",
    "2. Tap <b>+</b> and subscribe to a private topic (e.g. <code>cineplex-yourname-4821</code>)",
    "3. Send <code>/myntfy cineplex-yourname-4821</code> in this private chat",
    "4. Tap <b>🔔 Test ntfy</b> to hear the urgent alarm",
    "",
    "<i>Tip: Using the bot in a group too? Send <code>/alertdays only 24/12</code> in DM so your DM only fires High Alerts without duplicate daily group messages.</i>"
  ].join("\n");

  return {
    text,
    inlineKeyboard: [[{ text: "« Back to High Alerts", callback_data: "nav:highalerts" }]]
  };
}

export function formatHighAlertsHubMessage(input: {
  subscriber: SubscriberRecord;
  movies: MovieRecord[];
  venues?: VenueRecord[];
  emailBackendReady: boolean;
  emailProvider: string | null;
  defaultOwnerEmail: string | null;
  hasDefaultOwnerWa: boolean;
  hasDefaultOwnerNtfy: boolean;
  isOwner: boolean;
  isGroupChat?: boolean;
  nowUtcMs: number;
}): { text: string; inlineKeyboard: TelegramInlineKeyboard } {
  const {
    subscriber,
    movies,
    venues,
    emailBackendReady,
    emailProvider,
    defaultOwnerEmail,
    hasDefaultOwnerWa,
    hasDefaultOwnerNtfy,
    isOwner,
    isGroupChat,
    nowUtcMs
  } = input;

  if (isGroupChat) {
    const lines = [
      "🚨 <b>Personal High Alerts (Email &amp; ntfy Alarm)</b>",
      ALERT_DIVIDER,
      "Email &amp; ntfy alarms are <b>private per person</b> — configure yours in DM with @" +
        BOT_USERNAME +
        " so nobody else in this group sees your email or ntfy topic.",
      "",
      "<blockquote><b>📧 Email Setup:</b>\n1. Tap <b>Setup / Test My Email</b> below\n2. Send <code>/myemail yourname@gmail.com</code> in DM\n3. Pick your High Alert movies, dates &amp; branches\n\n<b>🔔 ntfy Alarm Setup (Free loud phone alarm):</b>\n1. Install the free <b>ntfy</b> app (Android / iPhone) or open <code>ntfy.sh</code>\n2. Tap <b>+</b> and subscribe to a private topic (e.g. <code>cineplex-yourname-4821</code>)\n3. Tap <b>Setup / Test My ntfy</b> below and send <code>/myntfy your-topic</code></blockquote>",
      `<i>Tap any button below — Telegram will open your own private chat with @${BOT_USERNAME}!</i>`
    ];

    const inlineKeyboard: TelegramInlineKeyboard = [
      [
        { text: "📧 Setup / Test My Email", url: buildBotDeepLink("setup_email") },
        { text: "🔔 Setup / Test My ntfy", url: buildBotDeepLink("setup_ntfy") }
      ],
      [
        { text: "🚨 Manage My High Alerts in DM", url: buildBotDeepLink("highalerts") }
      ],
      [{ text: "« Settings", callback_data: "nav:settings" }],
      ...buildQuickNavRows("settings")
    ];

    return { text: lines.join("\n"), inlineKeyboard };
  }

  const todayDhaka = getDhakaDateString(nowUtcMs, 0);
  const movieMap = new Map(movies.map((m) => [m.id, m.titleEn]));

  const effectiveEmail =
    subscriber.alertEmail || (isOwner ? defaultOwnerEmail : null);
  const emailDisplay = effectiveEmail
    ? `${effectiveEmail}${emailBackendReady ? ` (${emailProvider})` : " (email sender not configured yet)"}`
    : "Not set — send /myemail you@gmail.com";

  const ntfyDisplay = subscriber.ntfyTopic
    ? `Connected (${subscriber.ntfyTopic})`
    : isOwner && hasDefaultOwnerNtfy
      ? "Connected (owner default)"
      : "Not set — DM /myntfy <topic>";

  const hasOwnWa = Boolean(subscriber.whatsappPhone && subscriber.whatsappApiKey);
  const waDisplay = hasOwnWa
    ? `Connected (${subscriber.whatsappPhone})`
    : isOwner && hasDefaultOwnerWa
      ? "Connected (owner default)"
      : "Optional — DM /mywhatsapp <phone> <key>";

  const activeDates = (subscriber.highAlertDates ?? [])
    .filter((d) => d >= todayDhaka)
    .sort();
  const dateSummary =
    activeDates.length > 0
      ? activeDates.map((d) => formatAlertDateLabel(d)).join(", ")
      : "Any date";

  const activeMovies = (subscriber.highAlertMovieIds ?? [])
    .map((id) => movieMap.get(id) ?? id);
  const movieSummary =
    activeMovies.length > 0 ? activeMovies.join(", ") : "Any movie";

  const venueMap = new Map((venues ?? []).map((v) => [v.id, v.shortCode]));
  const activeHighBranches = (subscriber.highAlertBranchIds ?? []).map(
    (id) => venueMap.get(id) ?? id
  );
  const branchSummary =
    activeHighBranches.length > 0
      ? activeHighBranches.join(", ")
      : subscriber.preferredBranchIds.length > 0
        ? `Same as Telegram (${subscriber.preferredBranchIds.map((id) => venueMap.get(id) ?? id).join(", ")})`
        : "Any branch";

  const isArmed =
    activeDates.length > 0 ||
    (subscriber.highAlertMovieIds ?? []).length > 0 ||
    (subscriber.highAlertBranchIds ?? []).length > 0;

  const lines = [
    "🚨 <b>High Alerts (Email &amp; ntfy Alarm)</b>",
    ALERT_DIVIDER,
    `<blockquote>• <b>Status:</b> ${isArmed ? "🚨 Armed" : "⚪ Off (pick movies, dates or branches below)"}\n• <b>High-Alert Movies:</b> ${escapeHtml(movieSummary)}\n• <b>High-Alert Dates:</b> ${escapeHtml(dateSummary)}\n• <b>High-Alert Branches:</b> ${escapeHtml(branchSummary)}\n• <b>Your Email:</b> ${escapeHtml(emailDisplay)}\n• <b>ntfy Alarm:</b> ${escapeHtml(ntfyDisplay)}\n• <b>WhatsApp:</b> ${escapeHtml(waDisplay)}</blockquote>`,
    "<i>Normal daily movie alerts stay in Telegram. Only your chosen High Alerts also send to Email &amp; ntfy alarm.</i>"
  ];

  const inlineKeyboard: TelegramInlineKeyboard = [
    [
      {
        text: `🎬 Pick Movies (${(subscriber.highAlertMovieIds ?? []).length})`,
        callback_data: "ha:movies"
      },
      {
        text: `📅 Pick Dates (${activeDates.length})`,
        callback_data: "ha:dates"
      }
    ],
    [
      {
        text: `📍 Pick Branches (${(subscriber.highAlertBranchIds ?? []).length})`,
        callback_data: "ha:branches"
      },
      { text: "📖 Setup Guide", callback_data: "ha:guide" }
    ],
    [
      { text: "🧪 Test Email", callback_data: "ha:test:email" },
      { text: "🔔 Test ntfy", callback_data: "ha:test:ntfy" }
    ],
    [
      { text: "♻️ Clear High Alerts", callback_data: "ha:clear" },
      { text: "« Settings", callback_data: "nav:settings" }
    ],
    ...buildQuickNavRows("settings")
  ];

  return { text: lines.join("\n"), inlineKeyboard };
}

export function formatHighAlertMoviesPicker(input: {
  subscriber: SubscriberRecord;
  movies: MovieRecord[];
  shows: ShowRecord[];
  nowUtcMs: number;
}): { text: string; inlineKeyboard: TelegramInlineKeyboard } {
  const { subscriber, movies, shows, nowUtcMs } = input;
  const selected = new Set(subscriber.highAlertMovieIds ?? []);
  const bookableIds = new Set(
    shows.filter((s) => isShowCurrentlyBookable(s, nowUtcMs)).map((s) => s.movieId)
  );
  const candidates = movies
    .filter(
      (m) =>
        selected.has(m.id) || isComingSoonMovie(m) || bookableIds.has(m.id)
    )
    .sort((a, b) => {
      const aS = selected.has(a.id) ? 0 : 1;
      const bS = selected.has(b.id) ? 0 : 1;
      if (aS !== bS) return aS - bS;
      return a.titleEn.localeCompare(b.titleEn);
    });

  const lines = [
    "🎬 <b>High-Alert Movies</b>",
    ALERT_DIVIDER,
    "<blockquote>Tap movies below to mark them for Email &amp; ntfy High Alerts (leave empty for any movie on your chosen dates):</blockquote>"
  ];

  const inlineKeyboard: TelegramInlineKeyboard = [];
  const btns: TelegramInlineButton[] = candidates.slice(0, 14).map((m) => ({
    text: `${selected.has(m.id) ? "🚨 " : "⬜ "}${truncateLabel(m.titleEn, 22)}`,
    callback_data: `ham:${m.id}`
  }));
  for (let i = 0; i < btns.length; i += 2) {
    inlineKeyboard.push(btns.slice(i, i + 2));
  }

  inlineKeyboard.push([
    { text: "« High Alerts", callback_data: "nav:highalerts" },
    { text: "📅 Dates", callback_data: "ha:dates" },
    { text: "📍 Branches", callback_data: "ha:branches" }
  ]);

  return { text: lines.join("\n"), inlineKeyboard };
}

export function formatHighAlertDatesPicker(input: {
  subscriber: SubscriberRecord;
  nowUtcMs: number;
}): { text: string; inlineKeyboard: TelegramInlineKeyboard } {
  const { subscriber, nowUtcMs } = input;
  const selected = new Set(subscriber.highAlertDates ?? []);
  const days = getDhakaWeekDates(nowUtcMs, 14);

  const lines = [
    "📅 <b>High-Alert Dates</b>",
    ALERT_DIVIDER,
    "<blockquote>Tap dates below to mark them for Email &amp; ntfy High Alerts:</blockquote>"
  ];

  const inlineKeyboard: TelegramInlineKeyboard = [];
  const btns: TelegramInlineButton[] = days.map((d) => ({
    text: `${selected.has(d.date) ? "🚨 " : "⬜ "}${d.dayShort} ${formatDateDdMm(d.date)}`,
    callback_data: `had:${d.date}`
  }));
  for (let i = 0; i < btns.length; i += 3) {
    inlineKeyboard.push(btns.slice(i, i + 3));
  }

  inlineKeyboard.push([
    { text: "« High Alerts", callback_data: "nav:highalerts" },
    { text: "🎬 Movies", callback_data: "ha:movies" },
    { text: "📍 Branches", callback_data: "ha:branches" }
  ]);

  return { text: lines.join("\n"), inlineKeyboard };
}

export function formatHighAlertBranchesPicker(input: {
  subscriber: SubscriberRecord;
  venues: VenueRecord[];
}): { text: string; inlineKeyboard: TelegramInlineKeyboard } {
  const { subscriber, venues } = input;
  const selected = new Set(subscriber.highAlertBranchIds ?? []);
  const activeVenues = venues
    .filter((v) => v.isActive)
    .sort((a, b) => a.shortCode.localeCompare(b.shortCode));

  const lines = [
    "📍 <b>High-Alert Branches</b>",
    ALERT_DIVIDER,
    "<blockquote>Tap branches below so Email &amp; ntfy High Alerts fire ONLY for your chosen branch(es) (leave empty for any branch):</blockquote>"
  ];

  const inlineKeyboard: TelegramInlineKeyboard = [
    [
      {
        text: selected.size === 0 ? "✅ Any Branch (All)" : "⬜ Any Branch (All)",
        callback_data: "hab:all"
      }
    ]
  ];

  const btns: TelegramInlineButton[] = activeVenues.map((v) => ({
    text: `${selected.has(v.id) ? "🚨 " : "⬜ "}${v.shortCode} · ${truncateLabel(v.nameEn, 18)}`,
    callback_data: `hab:${v.id}`
  }));
  for (let i = 0; i < btns.length; i += 2) {
    inlineKeyboard.push(btns.slice(i, i + 2));
  }

  inlineKeyboard.push([
    { text: "« High Alerts", callback_data: "nav:highalerts" },
    { text: "🎬 Movies", callback_data: "ha:movies" },
    { text: "📅 Dates", callback_data: "ha:dates" }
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
    "/alertdays — Mute any day or filter ONLY specific days (e.g. <code>/alertdays only 24/12</code>, <code>/alertdays mute today</code>)",
    "/highalerts — Personal Email &amp; ntfy High Alerts (opens in DM from groups)",
    "/myemail &lt;email|off&gt; — Set your private High-Alert email (DM only)",
    "/myntfy &lt;topic|off&gt; — Loud phone alarm via ntfy app (DM only)",
    "/mywhatsapp &lt;phone&gt; &lt;key|off&gt; — Set CallMeBot WhatsApp (DM only)",
    "/watch — Watchlist &amp; show alerts",
    "/filters — Format, time, weekend &amp; budget filters",
    "/branches — Filter cinema branches",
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
