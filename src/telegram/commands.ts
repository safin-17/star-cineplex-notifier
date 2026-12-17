import {
  buildShowBookingUrl,
  formatAlertDateLabel,
  formatTime12h,
  getDhakaDateString,
  isShowCurrentlyBookable,
  parseFlexibleDateInput
} from "../core/bookability.js";
import { matchesSubscriberShowFilters } from "../core/filters.js";
import type { KicholeClient } from "../core/kichole.js";
import { runMonitorCheck } from "../core/monitor.js";
import { findBestMiddleSeats } from "../core/seats.js";
import type {
  FormatFilter,
  MonitorSettings,
  SeatBlockOption,
  SubscriberRecord,
  TimeSlotFilter
} from "../core/types.js";
import type { StorageAdapter } from "../db/interface.js";
import { TelegramApiError, type TelegramClient } from "./client.js";
import {
  buildQuickNavRows,
  escapeHtml,
  formatBranchesMessage,
  formatComingSoonMessage,
  formatDateAlertPickerMessage,
  formatDateAlertsMessage,
  formatFiltersMessage,
  formatHelpMessage,
  formatMovieInfoMessage,
  formatMovieShowtimesMessage,
  formatNowShowingMessage,
  formatSeatsPickerMessage,
  formatSettingsHubMessage,
  formatShowWatchPickerMessage,
  formatStatusMessage,
  formatWatchlistMessage,
  formatWeekScheduleMessage,
  type TelegramInlineKeyboard
} from "./formatter.js";

export interface TelegramChat {
  id: number | string;
  type?: string;
  title?: string;
  first_name?: string;
  username?: string;
}

export interface TelegramUpdate {
  update_id?: number;
  message?: {
    message_id: number;
    from?: { id: number | string; first_name?: string; username?: string };
    chat: TelegramChat;
    text?: string;
  };
  callback_query?: {
    id: string;
    from?: { id: number | string };
    data?: string;
    message?: {
      message_id: number;
      chat: TelegramChat;
    };
  };
  my_chat_member?: {
    chat: TelegramChat;
    new_chat_member?: { status?: string };
  };
}

export interface HandleTelegramUpdateInput {
  update: TelegramUpdate;
  storage: StorageAdapter;
  telegram: TelegramClient;
  client: KicholeClient;
  authorizedChatId: string;
  nowUtcMs?: number;
}

const ALLOWED_INTERVALS = new Set([1, 2, 3, 5, 10]);

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12
};

function extractDateAndQueryFromArgs(
  args: string[],
  nowUtcMs: number
): { targetDate: string | null; query: string } {
  for (let i = 0; i < args.length; i++) {
    const parsed = parseFlexibleDateInput(args[i]!, nowUtcMs);
    if (parsed) {
      const rest = [...args.slice(0, i), ...args.slice(i + 1)];
      return { targetDate: parsed, query: rest.join(" ").trim() };
    }
    if (i + 1 < args.length) {
      const a = args[i]!.toLowerCase();
      const b = args[i + 1]!.toLowerCase();
      const dayFirst = /^\d{1,2}$/.test(a) && MONTH_MAP[b] !== undefined;
      const monthFirst = MONTH_MAP[a] !== undefined && /^\d{1,2}$/.test(b);
      if (dayFirst || monthFirst) {
        const day = dayFirst ? a : b;
        const month = dayFirst ? MONTH_MAP[b]! : MONTH_MAP[a]!;
        const parsedPair = parseFlexibleDateInput(`${day}/${month}`, nowUtcMs);
        if (parsedPair) {
          const rest = [...args.slice(0, i), ...args.slice(i + 2)];
          return { targetDate: parsedPair, query: rest.join(" ").trim() };
        }
      }
    }
  }
  return { targetDate: null, query: args.join(" ").trim() };
}

function chatLabel(chat: TelegramChat): string {
  return (
    chat.title ??
    chat.first_name ??
    (chat.username ? `@${chat.username}` : String(chat.id))
  );
}

async function safeEditMessage(
  telegram: TelegramClient,
  chatId: string | number,
  messageId: number,
  text: string,
  inlineKeyboard?: TelegramInlineKeyboard
): Promise<void> {
  try {
    await telegram.editMessageText(chatId, messageId, text, inlineKeyboard);
  } catch (err) {
    if (
      err instanceof TelegramApiError &&
      err.message.toLowerCase().includes("message is not modified")
    ) {
      return;
    }
    throw err;
  }
}

async function ensureSubscriber(
  storage: StorageAdapter,
  chat: TelegramChat,
  settings: MonitorSettings,
  nowIso: string
): Promise<SubscriberRecord> {
  const chatId = String(chat.id);
  const existing = await storage.getSubscriber(chatId);
  if (existing) {
    return existing;
  }
  return storage.upsertSubscriber({
    chatId,
    chatType: chat.type ?? "private",
    title: chatLabel(chat),
    preferredBranchIds: [],
    preferredSeatCount: settings.preferredSeatCount,
    watchlistMovieIds: [],
    watchlistOnly: false,
    preferredFormat: "all",
    preferredTimeSlot: "all",
    weekendOnly: false,
    maxPriceBdt: null,
    notifyComingSoon: true,
    notifyNewShowtime: true,
    notifyReopened: true,
    isActive: true,
    createdAt: nowIso,
    updatedAt: nowIso
  });
}

export async function handleTelegramUpdate(
  input: HandleTelegramUpdateInput
): Promise<{ handled: boolean; action?: string }> {
  const { update, storage, telegram, client, authorizedChatId } = input;
  const nowUtcMs = input.nowUtcMs ?? Date.now();
  const nowIso = new Date(nowUtcMs).toISOString();

  // 0. Handle bot added to or removed from a group
  if (update.my_chat_member) {
    const m = update.my_chat_member;
    const chatId = String(m.chat.id);
    const status = (m.new_chat_member?.status ?? "").toLowerCase();

    if (status === "member" || status === "administrator") {
      const settings = await storage.getSettings();
      const existing = await storage.getSubscriber(chatId);
      await storage.upsertSubscriber({
        chatId,
        chatType: m.chat.type ?? "group",
        title: chatLabel(m.chat),
        preferredBranchIds: existing?.preferredBranchIds ?? [],
        preferredSeatCount:
          existing?.preferredSeatCount ?? settings.preferredSeatCount,
        watchlistMovieIds: existing?.watchlistMovieIds ?? [],
        watchlistOnly: existing?.watchlistOnly ?? false,
        preferredFormat: existing?.preferredFormat ?? "all",
        preferredTimeSlot: existing?.preferredTimeSlot ?? "all",
        weekendOnly: existing?.weekendOnly ?? false,
        maxPriceBdt: existing?.maxPriceBdt ?? null,
        notifyComingSoon: existing?.notifyComingSoon ?? true,
        notifyNewShowtime: existing?.notifyNewShowtime ?? true,
        notifyReopened: existing?.notifyReopened ?? true,
        isActive: true,
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso
      });

      await telegram
        .sendMessage(
          `🍿 <b>Star Cineplex Notifier added to ${escapeHtml(chatLabel(m.chat))}!</b>\n\nI will alert this group when Star Cineplex tickets open.\nTap the tabs below to browse movies, filter branches, or set middle-seat count:`,
          { chatId, inlineKeyboard: buildQuickNavRows() }
        )
        .catch(() => {});

      return { handled: true, action: "my_chat_member:joined" };
    }

    if (status === "left" || status === "kicked") {
      await storage.updateSubscriber(chatId, {
        isActive: false,
        updatedAt: nowIso
      });
      return { handled: true, action: "my_chat_member:left" };
    }

    return { handled: false };
  }

  // 1. Handle inline keyboard callbacks
  if (update.callback_query) {
    const cb = update.callback_query;
    const chat = cb.message?.chat;
    if (!chat) {
      return { handled: false };
    }
    const chatId = String(chat.id);
    const actorId = String(cb.from?.id ?? chatId);
    const isOwner =
      actorId === String(authorizedChatId) ||
      chatId === String(authorizedChatId);
    const data = cb.data ?? "";
    const messageId = cb.message!.message_id;

    // Navigation tabs
    if (data === "nav:movies") {
      const [settings, venues, movies, shows, watches] = await Promise.all([
        storage.getSettings(),
        storage.getVenues(),
        storage.getMovies(),
        storage.getShows(),
        storage.getShowWatchesByChat(chatId)
      ]);
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const view = formatNowShowingMessage({
        movies,
        shows,
        venues,
        settings,
        subscriber: sub,
        preferredBranchIds: sub.preferredBranchIds,
        preferredSeatCount: sub.preferredSeatCount,
        nowUtcMs
      });
      await telegram.answerCallbackQuery(cb.id);
      await safeEditMessage(
        telegram,
        chatId,
        messageId,
        view.text,
        view.inlineKeyboard
      );
      return { handled: true, action: "nav:movies" };
    }

    if (data === "nav:week" || data.startsWith("week:day:")) {
      const selectedDate = data.startsWith("week:day:")
        ? data.slice("week:day:".length).trim()
        : null;
      const [settings, venues, movies, shows, dateAlerts] = await Promise.all([
        storage.getSettings(),
        storage.getVenues(),
        storage.getMovies(),
        storage.getShows(),
        storage.getDateAlertsByChat(chatId)
      ]);
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const view = formatWeekScheduleMessage({
        movies,
        shows,
        venues,
        subscriber: sub,
        dateAlerts,
        preferredBranchIds: sub.preferredBranchIds,
        preferredSeatCount: sub.preferredSeatCount,
        selectedDate,
        visibilityHorizonDays: settings.visibilityHorizonDays,
        nowUtcMs
      });
      await telegram.answerCallbackQuery(cb.id);
      await safeEditMessage(
        telegram,
        chatId,
        messageId,
        view.text,
        view.inlineKeyboard
      );
      return { handled: true, action: data };
    }

    if (data === "nav:settings") {
      const [settings, venues] = await Promise.all([
        storage.getSettings(),
        storage.getVenues()
      ]);
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const view = formatSettingsHubMessage({
        subscriber: sub,
        venues,
        settings,
        isOwner
      });
      await telegram.answerCallbackQuery(cb.id);
      await safeEditMessage(
        telegram,
        chatId,
        messageId,
        view.text,
        view.inlineKeyboard
      );
      return { handled: true, action: "nav:settings" };
    }

    if (data === "nav:watch" || data === "wonly:toggle" || data.startsWith("wtog:")) {
      const [settings, venues, movies, shows, watchedShows, dateAlerts] = await Promise.all([
        storage.getSettings(),
        storage.getVenues(),
        storage.getMovies(),
        storage.getShows(),
        storage.getShowWatchesByChat(chatId),
        storage.getDateAlertsByChat(chatId)
      ]);
      let sub = await ensureSubscriber(storage, chat, settings, nowIso);
      let cbNote: string | undefined;

      if (data === "wonly:toggle") {
        sub =
          (await storage.updateSubscriber(chatId, {
            watchlistOnly: !sub.watchlistOnly,
            updatedAt: nowIso
          })) ?? sub;
        cbNote = sub.watchlistOnly
          ? "Watchlist-Only mode ON"
          : "Watchlist-Only mode OFF";
      } else if (data.startsWith("wtog:")) {
        const movieId = data.slice("wtog:".length).trim();
        const set = new Set(sub.watchlistMovieIds);
        if (set.has(movieId)) {
          set.delete(movieId);
          cbNote = "Removed from Watchlist";
        } else {
          set.add(movieId);
          cbNote = "Added to Watchlist";
        }
        sub =
          (await storage.updateSubscriber(chatId, {
            watchlistMovieIds: Array.from(set),
            updatedAt: nowIso
          })) ?? sub;
      }

      const view = formatWatchlistMessage({
        movies,
        shows,
        venues,
        subscriber: sub,
        watchedShows,
        dateAlerts,
        nowUtcMs
      });
      await telegram.answerCallbackQuery(cb.id, cbNote);
      await safeEditMessage(
        telegram,
        chatId,
        messageId,
        view.text,
        view.inlineKeyboard
      );
      return { handled: true, action: data };
    }

    if (data === "nav:filters" || data.startsWith("flt:")) {
      const settings = await storage.getSettings();
      let sub = await ensureSubscriber(storage, chat, settings, nowIso);
      let cbNote: string | undefined;

      if (data === "flt:reset") {
        sub =
          (await storage.updateSubscriber(chatId, {
            preferredFormat: "all",
            preferredTimeSlot: "all",
            weekendOnly: false,
            maxPriceBdt: null,
            updatedAt: nowIso
          })) ?? sub;
        cbNote = "Filters reset";
      } else if (data.startsWith("flt:fmt:")) {
        const val = data.slice("flt:fmt:".length) as FormatFilter;
        sub =
          (await storage.updateSubscriber(chatId, {
            preferredFormat: val,
            updatedAt: nowIso
          })) ?? sub;
        cbNote = `Format: ${val}`;
      } else if (data.startsWith("flt:time:")) {
        const val = data.slice("flt:time:".length) as TimeSlotFilter;
        sub =
          (await storage.updateSubscriber(chatId, {
            preferredTimeSlot: val,
            updatedAt: nowIso
          })) ?? sub;
        cbNote = `Time: ${val}`;
      } else if (data.startsWith("flt:wknd:")) {
        const wknd = data.slice("flt:wknd:".length) === "1";
        sub =
          (await storage.updateSubscriber(chatId, {
            weekendOnly: wknd,
            updatedAt: nowIso
          })) ?? sub;
        cbNote = wknd ? "Weekend Only (Fri–Sat)" : "All Days";
      } else if (data.startsWith("flt:price:")) {
        const p = Number(data.slice("flt:price:".length));
        const maxPrice = p > 0 && Number.isFinite(p) ? p : null;
        sub =
          (await storage.updateSubscriber(chatId, {
            maxPriceBdt: maxPrice,
            updatedAt: nowIso
          })) ?? sub;
        cbNote = maxPrice ? `Max BDT ${maxPrice}` : "Any price";
      }

      const view = formatFiltersMessage(sub);
      await telegram.answerCallbackQuery(cb.id, cbNote);
      await safeEditMessage(
        telegram,
        chatId,
        messageId,
        view.text,
        view.inlineKeyboard
      );
      return { handled: true, action: data };
    }

    if (data.startsWith("minfo:") || data.startsWith("witog:")) {
      const isToggle = data.startsWith("witog:");
      const movieId = data
        .slice(isToggle ? "witog:".length : "minfo:".length)
        .trim();
      const [settings, venues, movies, shows, watches] = await Promise.all([
        storage.getSettings(),
        storage.getVenues(),
        storage.getMovies(),
        storage.getShows(),
        storage.getShowWatchesByChat(chatId)
      ]);
      const movie = movies.find((m) => m.id === movieId);
      if (!movie) {
        await telegram.answerCallbackQuery(cb.id, "Movie not found");
        return { handled: true, action: "minfo:not_found" };
      }
      let sub = await ensureSubscriber(storage, chat, settings, nowIso);
      let cbNote: string | undefined;
      if (isToggle) {
        const set = new Set(sub.watchlistMovieIds);
        if (set.has(movieId)) {
          set.delete(movieId);
          cbNote = "Removed from Watchlist";
        } else {
          set.add(movieId);
          cbNote = "Added to Watchlist";
        }
        sub =
          (await storage.updateSubscriber(chatId, {
            watchlistMovieIds: Array.from(set),
            updatedAt: nowIso
          })) ?? sub;
      }

      const view = formatMovieInfoMessage({
        movie,
        shows,
        venues,
        subscriber: sub,
        nowUtcMs
      });
      await telegram.answerCallbackQuery(cb.id, cbNote);
      await safeEditMessage(
        telegram,
        chatId,
        messageId,
        view.text,
        view.inlineKeyboard
      );
      return { handled: true, action: data };
    }

    if (data.startsWith("wswatch:")) {
      const showId = data.slice("wswatch:".length).trim();
      await storage.deleteShowWatch(chatId, showId);
      const [settings, venues, movies, shows, watchedShows, dateAlerts] = await Promise.all([
        storage.getSettings(),
        storage.getVenues(),
        storage.getMovies(),
        storage.getShows(),
        storage.getShowWatchesByChat(chatId),
        storage.getDateAlertsByChat(chatId)
      ]);
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const view = formatWatchlistMessage({
        movies,
        shows,
        venues,
        subscriber: sub,
        watchedShows,
        dateAlerts,
        nowUtcMs
      });
      await telegram.answerCallbackQuery(cb.id, "Stopped watching show");
      await safeEditMessage(
        telegram,
        chatId,
        messageId,
        view.text,
        view.inlineKeyboard
      );
      return { handled: true, action: data };
    }

    if (data.startsWith("swpick:")) {
      const rest = data.slice("swpick:".length);
      const colonIdx = rest.indexOf(":");
      const selectedDate = colonIdx > 0 ? rest.slice(0, colonIdx).trim() : "";
      const movieId = colonIdx > 0 ? rest.slice(colonIdx + 1).trim() : "";
      const [settings, venues, movies, shows, watches] = await Promise.all([
        storage.getSettings(),
        storage.getVenues(),
        storage.getMovies(),
        storage.getShows(),
        storage.getShowWatchesByChat(chatId)
      ]);
      const movie = movies.find((m) => m.id === movieId);
      if (!movie || !selectedDate) {
        await telegram.answerCallbackQuery(cb.id, "Movie not found");
        return { handled: true, action: "swpick:not_found" };
      }
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const view = formatShowWatchPickerMessage({
        movie,
        shows,
        venues,
        subscriber: sub,
        selectedDate,
        watchedShowIds: new Set(watches.map((w) => w.showId)),
        nowUtcMs
      });
      await telegram.answerCallbackQuery(cb.id);
      await safeEditMessage(
        telegram,
        chatId,
        messageId,
        view.text,
        view.inlineKeyboard
      );
      return { handled: true, action: data };
    }

    if (data.startsWith("swatch:")) {
      const showId = data.slice("swatch:".length).trim();
      const [settings, venues, movies, shows, watches] = await Promise.all([
        storage.getSettings(),
        storage.getVenues(),
        storage.getMovies(),
        storage.getShows(),
        storage.getShowWatchesByChat(chatId)
      ]);
      const show = shows.find((s) => s.id === showId);
      if (!show) {
        await telegram.answerCallbackQuery(cb.id, "Showtime no longer listed");
        return { handled: true, action: "swatch:not_found" };
      }
      const movie = movies.find((m) => m.id === show.movieId);
      if (!movie) {
        await telegram.answerCallbackQuery(cb.id, "Movie not found");
        return { handled: true, action: "swatch:movie_not_found" };
      }
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const watchedSet = new Set(watches.map((w) => w.showId));
      let cbNote: string;

      if (watchedSet.has(showId)) {
        await storage.deleteShowWatch(chatId, showId);
        watchedSet.delete(showId);
        cbNote = "Stopped watching show";
      } else {
        await storage.upsertShowWatch({
          chatId,
          showId,
          lowSeatThreshold: 20,
          lastAlertedState: show.availableSeats <= 0 ? "sold_out" : "",
          createdAt: nowIso
        });
        watchedSet.add(showId);
        cbNote = "Watching show for low seats & seat drops!";
      }

      const view = formatShowWatchPickerMessage({
        movie,
        shows,
        venues,
        subscriber: sub,
        selectedDate: show.showDate,
        watchedShowIds: watchedSet,
        nowUtcMs
      });
      await telegram.answerCallbackQuery(cb.id, cbNote);
      await safeEditMessage(
        telegram,
        chatId,
        messageId,
        view.text,
        view.inlineKeyboard
      );
      return { handled: true, action: data };
    }

    if (data === "nav:datealerts") {
      const [settings, movies, shows, dateAlerts] = await Promise.all([
        storage.getSettings(),
        storage.getMovies(),
        storage.getShows(),
        storage.getDateAlertsByChat(chatId)
      ]);
      await ensureSubscriber(storage, chat, settings, nowIso);
      const view = formatDateAlertsMessage({
        dateAlerts,
        movies,
        shows,
        nowUtcMs
      });
      await telegram.answerCallbackQuery(cb.id);
      await safeEditMessage(
        telegram,
        chatId,
        messageId,
        view.text,
        view.inlineKeyboard
      );
      return { handled: true, action: "nav:datealerts" };
    }

    if (data.startsWith("dapick:")) {
      const movieId = data.slice("dapick:".length).trim();
      const [settings, movies, dateAlerts] = await Promise.all([
        storage.getSettings(),
        storage.getMovies(),
        storage.getDateAlertsByChat(chatId)
      ]);
      await ensureSubscriber(storage, chat, settings, nowIso);
      const movie = movies.find((m) => m.id === movieId);
      if (!movie) {
        await telegram.answerCallbackQuery(cb.id, "Movie not found");
        return { handled: true, action: "dapick:not_found" };
      }
      const existingDates = new Set(
        dateAlerts.filter((a) => a.movieId === movie.id).map((a) => a.targetDate)
      );
      const view = formatDateAlertPickerMessage({
        movie,
        existingDates,
        nowUtcMs
      });
      await telegram.answerCallbackQuery(cb.id);
      await safeEditMessage(
        telegram,
        chatId,
        messageId,
        view.text,
        view.inlineKeyboard
      );
      return { handled: true, action: data };
    }

    if (data.startsWith("daset:")) {
      const rest = data.slice("daset:".length);
      const colonIdx = rest.indexOf(":");
      const targetDate = colonIdx > 0 ? rest.slice(0, colonIdx).trim() : "";
      const movieId = colonIdx > 0 ? rest.slice(colonIdx + 1).trim() : "";
      const [settings, movies, dateAlerts] = await Promise.all([
        storage.getSettings(),
        storage.getMovies(),
        storage.getDateAlertsByChat(chatId)
      ]);
      await ensureSubscriber(storage, chat, settings, nowIso);
      const movie = movies.find((m) => m.id === movieId);
      if (!movie || !targetDate) {
        await telegram.answerCallbackQuery(cb.id, "Movie or date not found");
        return { handled: true, action: "daset:invalid" };
      }

      const existing = dateAlerts.find(
        (a) => a.movieId === movie.id && a.targetDate === targetDate
      );
      let cbNote: string;
      if (existing) {
        await storage.deleteDateAlertByMovieDate(chatId, movie.id, targetDate);
        cbNote = `Removed alert for ${formatAlertDateLabel(targetDate)}`;
      } else {
        await storage.upsertDateAlert({
          chatId,
          movieId: movie.id,
          movieTitle: movie.titleEn,
          targetDate,
          lastAlertedShowIds: [],
          isActive: true,
          createdAt: nowIso
        });
        cbNote = `🚨 Alert set for ${formatAlertDateLabel(targetDate)}!`;
      }

      const updatedAlerts = await storage.getDateAlertsByChat(chatId);
      const existingDates = new Set(
        updatedAlerts.filter((a) => a.movieId === movie.id).map((a) => a.targetDate)
      );
      const view = formatDateAlertPickerMessage({
        movie,
        existingDates,
        nowUtcMs
      });
      await telegram.answerCallbackQuery(cb.id, cbNote);
      await safeEditMessage(
        telegram,
        chatId,
        messageId,
        view.text,
        view.inlineKeyboard
      );
      return { handled: true, action: data };
    }

    if (data.startsWith("dadel:")) {
      const alertId = Number(data.slice("dadel:".length).trim());
      if (Number.isInteger(alertId) && alertId > 0) {
        await storage.deleteDateAlert(chatId, alertId);
      }
      const [settings, movies, shows, dateAlerts] = await Promise.all([
        storage.getSettings(),
        storage.getMovies(),
        storage.getShows(),
        storage.getDateAlertsByChat(chatId)
      ]);
      await ensureSubscriber(storage, chat, settings, nowIso);
      const view = formatDateAlertsMessage({
        dateAlerts,
        movies,
        shows,
        nowUtcMs
      });
      await telegram.answerCallbackQuery(cb.id, "Date alert removed");
      await safeEditMessage(
        telegram,
        chatId,
        messageId,
        view.text,
        view.inlineKeyboard
      );
      return { handled: true, action: data };
    }

    if (data === "nav:comingsoon") {
      const movies = await storage.getMovies();
      const view = formatComingSoonMessage(movies);
      await telegram.answerCallbackQuery(cb.id);
      await safeEditMessage(
        telegram,
        chatId,
        messageId,
        view.text,
        view.inlineKeyboard
      );
      return { handled: true, action: "nav:comingsoon" };
    }

    if (data === "nav:branches") {
      const settings = await storage.getSettings();
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);
      let venues = await storage.getVenues();
      if (venues.length === 0) {
        venues = await client.fetchVenues(nowIso);
        await storage.upsertVenues(venues);
      }
      const view = formatBranchesMessage(venues, sub.preferredBranchIds);
      await telegram.answerCallbackQuery(cb.id);
      await safeEditMessage(
        telegram,
        chatId,
        messageId,
        view.text,
        view.inlineKeyboard
      );
      return { handled: true, action: "nav:branches" };
    }

    if (data === "nav:seats") {
      const settings = await storage.getSettings();
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const view = formatSeatsPickerMessage(sub.preferredSeatCount);
      await telegram.answerCallbackQuery(cb.id);
      await safeEditMessage(
        telegram,
        chatId,
        messageId,
        view.text,
        view.inlineKeyboard
      );
      return { handled: true, action: "nav:seats" };
    }

    if (data === "nav:status") {
      const [settings, venues, movies, shows, watches] = await Promise.all([
        storage.getSettings(),
        storage.getVenues(),
        storage.getMovies(),
        storage.getShows(),
        storage.getShowWatchesByChat(chatId)
      ]);
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const view = formatStatusMessage({
        settings,
        venues,
        movies,
        shows,
        preferredBranchIds: sub.preferredBranchIds,
        preferredSeatCount: sub.preferredSeatCount,
        isSubscribed: sub.isActive,
        isOwner,
        nowUtcMs
      });
      await telegram.answerCallbackQuery(cb.id);
      await safeEditMessage(
        telegram,
        chatId,
        messageId,
        view.text,
        view.inlineKeyboard
      );
      return { handled: true, action: "nav:status" };
    }

    if (data.startsWith("seats:set:")) {
      const count = Number(data.slice("seats:set:".length));
      if (!Number.isInteger(count) || count < 1 || count > 6) {
        await telegram.answerCallbackQuery(cb.id, "Invalid seat count");
        return { handled: true, action: "seats:invalid" };
      }
      const settings = await storage.getSettings();
      await ensureSubscriber(storage, chat, settings, nowIso);
      await storage.updateSubscriber(chatId, {
        preferredSeatCount: count,
        updatedAt: nowIso
      });
      if (chatId === String(authorizedChatId)) {
        await storage.updateSettings({ preferredSeatCount: count });
      }
      const view = formatSeatsPickerMessage(count);
      await telegram.answerCallbackQuery(
        cb.id,
        `Updated to ${count} middle seat${count === 1 ? "" : "s"}`
      );
      await safeEditMessage(
        telegram,
        chatId,
        messageId,
        view.text,
        view.inlineKeyboard
      );
      return { handled: true, action: `seats:set:${count}` };
    }

    if (data.startsWith("movie:") || data.startsWith("wmov:")) {
      let selectedDate: string | null = null;
      let movieId = "";
      if (data.startsWith("wmov:")) {
        const rest = data.slice("wmov:".length);
        const colonIdx = rest.indexOf(":");
        if (colonIdx > 0) {
          selectedDate = rest.slice(0, colonIdx).trim();
          movieId = rest.slice(colonIdx + 1).trim();
        }
      } else {
        movieId = data.slice("movie:".length).trim();
      }

      const [settings, venues, movies, shows] = await Promise.all([
        storage.getSettings(),
        storage.getVenues(),
        storage.getMovies(),
        storage.getShows()
      ]);
      const movie = movies.find((m) => m.id === movieId);
      if (!movie) {
        await telegram.answerCallbackQuery(cb.id, "Movie not found");
        return { handled: true, action: "movie:not_found" };
      }
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const matchingShows = shows
        .filter(
          (s) =>
            s.movieId === movie.id &&
            isShowCurrentlyBookable(s, nowUtcMs) &&
            matchesSubscriberShowFilters(s, sub)
        )
        .sort((a, b) => {
          if (a.showDate !== b.showDate)
            return a.showDate.localeCompare(b.showDate);
          return a.showTime.localeCompare(b.showTime);
        });

      const availableDates = Array.from(
        new Set(matchingShows.map((s) => s.showDate))
      ).sort();
      const activeDate =
        selectedDate && availableDates.includes(selectedDate)
          ? selectedDate
          : (availableDates[0] ?? null);

      const topShows = activeDate
        ? matchingShows.filter((s) => s.showDate === activeDate).slice(0, 10)
        : [];

      const seatRecsByShowId = new Map<string, SeatBlockOption[]>();
      if (
        topShows.length > 0 &&
        typeof client.fetchShowAvailability === "function"
      ) {
        const avails = await Promise.all(
          topShows.map((s) =>
            client.fetchShowAvailability(s.id).catch(() => null)
          )
        );
        for (let i = 0; i < topShows.length; i++) {
          const avail = avails[i];
          const show = topShows[i]!;
          if (!avail) continue;
          const rec = findBestMiddleSeats(avail, sub.preferredSeatCount);
          if (rec.bestOptions.length > 0) {
            seatRecsByShowId.set(show.id, rec.bestOptions);
          }
        }
      }

      const view = formatMovieShowtimesMessage({
        movie,
        shows,
        venues,
        subscriber: sub,
        preferredBranchIds: sub.preferredBranchIds,
        preferredSeatCount: sub.preferredSeatCount,
        seatRecsByShowId,
        selectedDate: activeDate,
        nowUtcMs
      });
      await telegram.answerCallbackQuery(cb.id);
      await safeEditMessage(
        telegram,
        chatId,
        messageId,
        view.text,
        view.inlineKeyboard
      );
      return {
        handled: true,
        action: selectedDate ? `wmov:${selectedDate}:${movie.id}` : `movie:${movie.id}`
      };
    }

    if (data === "monitor:pause" || data === "monitor:resume") {
      if (!isOwner) {
        await telegram.answerCallbackQuery(
          cb.id,
          "Only the bot owner can pause/resume global monitoring."
        );
        return { handled: true, action: "unauthorized_admin_cb" };
      }

      const enabled = data === "monitor:resume";
      const settings = await storage.updateSettings({ enabled });
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const [venues, movies, shows] = await Promise.all([
        storage.getVenues(),
        storage.getMovies(),
        storage.getShows()
      ]);
      const view = formatStatusMessage({
        settings,
        venues,
        movies,
        shows,
        preferredBranchIds: sub.preferredBranchIds,
        preferredSeatCount: sub.preferredSeatCount,
        isSubscribed: sub.isActive,
        isOwner,
        nowUtcMs
      });
      await telegram.answerCallbackQuery(
        cb.id,
        enabled ? "Monitoring resumed" : "Monitoring paused"
      );
      await safeEditMessage(
        telegram,
        chatId,
        messageId,
        view.text,
        view.inlineKeyboard
      );
      return { handled: true, action: data };
    }

    if (data === "branch:all") {
      const [venues, settings] = await Promise.all([
        storage.getVenues(),
        storage.getSettings()
      ]);
      await ensureSubscriber(storage, chat, settings, nowIso);
      await storage.updateSubscriber(chatId, {
        preferredBranchIds: [],
        updatedAt: nowIso
      });
      if (chatId === String(authorizedChatId)) {
        await storage.updateSettings({ preferredBranchIds: [] });
      }
      const view = formatBranchesMessage(venues, []);
      await telegram.answerCallbackQuery(cb.id, "Monitoring all branches");
      await safeEditMessage(
        telegram,
        chatId,
        messageId,
        view.text,
        view.inlineKeyboard
      );
      return { handled: true, action: "branch:all" };
    }

    if (data.startsWith("branch:toggle:")) {
      const code = data.slice("branch:toggle:".length).trim().toUpperCase();
      const [venues, settings] = await Promise.all([
        storage.getVenues(),
        storage.getSettings()
      ]);
      const targetVenue = venues.find((v) => v.shortCode === code);
      if (!targetVenue) {
        await telegram.answerCallbackQuery(cb.id, "Unknown branch");
        return { handled: true, action: "branch:unknown" };
      }

      const sub = await ensureSubscriber(storage, chat, settings, nowIso);
      let nextIds: string[];

      if (sub.preferredBranchIds.length === 0) {
        nextIds = [targetVenue.id];
      } else {
        const set = new Set(sub.preferredBranchIds);
        if (set.has(targetVenue.id)) {
          set.delete(targetVenue.id);
        } else {
          set.add(targetVenue.id);
        }
        nextIds =
          set.size === 0 || set.size >= venues.length ? [] : Array.from(set);
      }

      await storage.updateSubscriber(chatId, {
        preferredBranchIds: nextIds,
        updatedAt: nowIso
      });
      if (chatId === String(authorizedChatId)) {
        await storage.updateSettings({ preferredBranchIds: nextIds });
      }
      const view = formatBranchesMessage(venues, nextIds);
      await telegram.answerCallbackQuery(
        cb.id,
        nextIds.length === 0
          ? "Monitoring all branches"
          : `Updated filter (${nextIds.length} branch${nextIds.length === 1 ? "" : "es"})`
      );
      await safeEditMessage(
        telegram,
        chatId,
        messageId,
        view.text,
        view.inlineKeyboard
      );
      return { handled: true, action: `branch:toggle:${code}` };
    }

    await telegram.answerCallbackQuery(cb.id);
    return { handled: false, action: "unknown_callback" };
  }

  // 2. Handle text commands
  const msg = update.message;
  if (!msg || !msg.text) {
    return { handled: false };
  }

  const chat = msg.chat;
  const chatId = String(chat.id);
  const fromId = String(msg.from?.id ?? chatId);
  const isOwner =
    fromId === String(authorizedChatId) || chatId === String(authorizedChatId);

  const trimmed = msg.text.trim();
  if (!trimmed.startsWith("/")) {
    return { handled: false };
  }

  const parts = trimmed.split(/\s+/);
  const rawCommand = parts[0] ?? "";
  const command = rawCommand.split("@")[0]?.toLowerCase() ?? "";
  const args = parts.slice(1);

  switch (command) {
    case "/start": {
      const settings = await storage.getSettings();
      const existing = await storage.getSubscriber(chatId);
      const sub = await storage.upsertSubscriber({
        chatId,
        chatType: chat.type ?? "private",
        title: chatLabel(chat),
        preferredBranchIds: existing?.preferredBranchIds ?? [],
        preferredSeatCount:
          existing?.preferredSeatCount ?? settings.preferredSeatCount,
        watchlistMovieIds: existing?.watchlistMovieIds ?? [],
        watchlistOnly: existing?.watchlistOnly ?? false,
        preferredFormat: existing?.preferredFormat ?? "all",
        preferredTimeSlot: existing?.preferredTimeSlot ?? "all",
        weekendOnly: existing?.weekendOnly ?? false,
        maxPriceBdt: existing?.maxPriceBdt ?? null,
        notifyComingSoon: existing?.notifyComingSoon ?? true,
        notifyNewShowtime: existing?.notifyNewShowtime ?? true,
        notifyReopened: existing?.notifyReopened ?? true,
        isActive: true,
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso
      });
      await telegram.sendMessage(
        `✅ <b>Subscribed to Star Cineplex Ticket Alerts!</b>\n\n• Preferred seats: <b>${sub.preferredSeatCount} side-by-side middle</b>\n• Tap any tab below to browse movies, filter branches, or change seats:\n\n${formatHelpMessage(isOwner)}`,
        { chatId, inlineKeyboard: buildQuickNavRows() }
      );
      return { handled: true, action: "/start" };
    }

    case "/stop": {
      const settings = await storage.getSettings();
      await ensureSubscriber(storage, chat, settings, nowIso);
      await storage.updateSubscriber(chatId, {
        isActive: false,
        updatedAt: nowIso
      });
      await telegram.sendMessage(
        "🔕 <b>Unsubscribed this chat from ticket alerts.</b>\nSend /start anytime to re-enable notifications.",
        { chatId }
      );
      return { handled: true, action: "/stop" };
    }

    case "/help": {
      await telegram.sendMessage(formatHelpMessage(isOwner), {
        chatId,
        inlineKeyboard: buildQuickNavRows()
      });
      return { handled: true, action: "/help" };
    }

    case "/status": {
      const [settings, venues, movies, shows, watches] = await Promise.all([
        storage.getSettings(),
        storage.getVenues(),
        storage.getMovies(),
        storage.getShows(),
        storage.getShowWatchesByChat(chatId)
      ]);
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const view = formatStatusMessage({
        settings,
        venues,
        movies,
        shows,
        preferredBranchIds: sub.preferredBranchIds,
        preferredSeatCount: sub.preferredSeatCount,
        isSubscribed: sub.isActive,
        isOwner,
        nowUtcMs
      });
      await telegram.sendMessage(view.text, {
        chatId,
        inlineKeyboard: view.inlineKeyboard
      });
      return { handled: true, action: "/status" };
    }

    case "/movies": {
      const [settings, venues, movies, shows, watches] = await Promise.all([
        storage.getSettings(),
        storage.getVenues(),
        storage.getMovies(),
        storage.getShows(),
        storage.getShowWatchesByChat(chatId)
      ]);
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const view = formatNowShowingMessage({
        movies,
        shows,
        venues,
        settings,
        subscriber: sub,
        preferredBranchIds: sub.preferredBranchIds,
        preferredSeatCount: sub.preferredSeatCount,
        nowUtcMs
      });
      await telegram.sendMessage(view.text, {
        chatId,
        inlineKeyboard: view.inlineKeyboard
      });
      return { handled: true, action: "/movies" };
    }

    case "/week":
    case "/schedule": {
      const [settings, venues, movies, shows, dateAlerts] = await Promise.all([
        storage.getSettings(),
        storage.getVenues(),
        storage.getMovies(),
        storage.getShows(),
        storage.getDateAlertsByChat(chatId)
      ]);
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const view = formatWeekScheduleMessage({
        movies,
        shows,
        venues,
        subscriber: sub,
        dateAlerts,
        preferredBranchIds: sub.preferredBranchIds,
        preferredSeatCount: sub.preferredSeatCount,
        selectedDate: null,
        visibilityHorizonDays: settings.visibilityHorizonDays,
        nowUtcMs
      });
      await telegram.sendMessage(view.text, {
        chatId,
        inlineKeyboard: view.inlineKeyboard
      });
      return { handled: true, action: "/week" };
    }

    case "/watch":
    case "/watchlist": {
      const [settings, venues, movies, shows, watchedShows, dateAlerts] = await Promise.all([
        storage.getSettings(),
        storage.getVenues(),
        storage.getMovies(),
        storage.getShows(),
        storage.getShowWatchesByChat(chatId),
        storage.getDateAlertsByChat(chatId)
      ]);
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const view = formatWatchlistMessage({
        movies,
        shows,
        venues,
        subscriber: sub,
        watchedShows,
        dateAlerts,
        nowUtcMs
      });
      await telegram.sendMessage(view.text, {
        chatId,
        inlineKeyboard: view.inlineKeyboard
      });
      return { handled: true, action: "/watch" };
    }

    case "/datealert":
    case "/dayalert":
    case "/remind": {
      const [settings, venues, movies, shows, dateAlerts] = await Promise.all([
        storage.getSettings(),
        storage.getVenues(),
        storage.getMovies(),
        storage.getShows(),
        storage.getDateAlertsByChat(chatId)
      ]);
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);

      if (args.length === 0) {
        const view = formatDateAlertsMessage({
          dateAlerts,
          movies,
          shows,
          nowUtcMs
        });
        await telegram.sendMessage(view.text, {
          chatId,
          inlineKeyboard: view.inlineKeyboard
        });
        return { handled: true, action: "/datealert" };
      }

      const { targetDate, query } = extractDateAndQueryFromArgs(args, nowUtcMs);
      const todayDhaka = getDhakaDateString(nowUtcMs, 0);

      if (!targetDate) {
        await telegram.sendMessage(
          `📅 Couldn't find a valid date in your command.\nTry: <code>/datealert 24/12 doomsday</code>`,
          {
            chatId,
            inlineKeyboard: [
              [{ text: "📅 Manage Date Alerts", callback_data: "nav:datealerts" }],
              ...buildQuickNavRows()
            ]
          }
        );
        return { handled: true, action: "/datealert:bad_date" };
      }

      if (targetDate < todayDhaka) {
        await telegram.sendMessage(
          `📅 <b>${escapeHtml(formatAlertDateLabel(targetDate))}</b> is already in the past. Please pick today or a future date.`,
          {
            chatId,
            inlineKeyboard: [
              [{ text: "📅 Manage Date Alerts", callback_data: "nav:datealerts" }]
            ]
          }
        );
        return { handled: true, action: "/datealert:past_date" };
      }

      if (!query) {
        await telegram.sendMessage(
          `📅 Please include the movie name.\nExample: <code>/datealert ${escapeHtml(targetDate.slice(8, 10))}/${escapeHtml(targetDate.slice(5, 7))} doomsday</code>`,
          { chatId }
        );
        return { handled: true, action: "/datealert:no_movie" };
      }

      const qLower = query.toLowerCase();
      const matches = movies.filter(
        (m) =>
          m.titleEn.toLowerCase().includes(qLower) ||
          m.slug.toLowerCase().includes(qLower)
      );

      if (matches.length === 0) {
        await telegram.sendMessage(
          `🔎 No movies found matching <code>${escapeHtml(query)}</code>.`,
          {
            chatId,
            inlineKeyboard: [
              [{ text: "📅 Manage Date Alerts", callback_data: "nav:datealerts" }]
            ]
          }
        );
        return { handled: true, action: "/datealert:no_match" };
      }

      if (matches.length > 1) {
        const btns = matches.slice(0, 8).map((m) => [
          {
            text: `🚨 ${m.titleEn} · ${formatAlertDateLabel(targetDate)}`,
            callback_data: `daset:${targetDate}:${m.id}`
          }
        ]);
        await telegram.sendMessage(
          `🔎 Multiple movies matched <code>${escapeHtml(query)}</code>. Tap one to arm <b>${escapeHtml(formatAlertDateLabel(targetDate))}</b>:`,
          { chatId, inlineKeyboard: btns }
        );
        return { handled: true, action: "/datealert:multi" };
      }

      const movie = matches[0]!;
      await storage.upsertDateAlert({
        chatId,
        movieId: movie.id,
        movieTitle: movie.titleEn,
        targetDate,
        lastAlertedShowIds: [],
        isActive: true,
        createdAt: nowIso
      });

      const venueMap = new Map(venues.map((v) => [v.id, v]));
      const branchSet =
        sub.preferredBranchIds.length > 0
          ? new Set(sub.preferredBranchIds)
          : null;
      const existingShows = shows
        .filter(
          (s) =>
            s.movieId === movie.id &&
            s.showDate === targetDate &&
            isShowCurrentlyBookable(s, nowUtcMs) &&
            (!branchSet || branchSet.has(s.venueId))
        )
        .sort((a, b) => a.showTime.localeCompare(b.showTime));

      const confirmLines = [
        `🚨 <b>TARGET DATE ALERT ARMED</b>`,
        `━━━━━━━━━━━━━━`,
        `🎬 <b>${escapeHtml(movie.titleEn)}</b>`,
        `🗓 <b>${escapeHtml(formatAlertDateLabel(targetDate))}</b>`,
        `━━━━━━━━━━━━━━`,
        `<blockquote>I'll scan every <b>1 min</b> and alert this chat the instant shows open for this date (ignoring weekend/watchlist filters).</blockquote>`
      ];

      if (existingShows.length > 0) {
        const preview = existingShows
          .slice(0, 6)
          .map((s) => {
            const code = venueMap.get(s.venueId)?.shortCode ?? "";
            return `<a href="${buildShowBookingUrl(s.id)}">${escapeHtml(code)} ${escapeHtml(formatTime12h(s.showTime))}</a>`;
          })
          .join(" · ");
        confirmLines.push(`🎟 <b>Already open:</b> ${preview}`);
      }

      await telegram.sendMessage(confirmLines.join("\n"), {
        chatId,
        inlineKeyboard: [
          [
            { text: "📅 All Date Alerts", callback_data: "nav:datealerts" },
            { text: "« Movies", callback_data: "nav:movies" }
          ]
        ]
      });
      return { handled: true, action: `/datealert:${movie.id}:${targetDate}` };
    }

    case "/settings": {
      const [settings, venues] = await Promise.all([
        storage.getSettings(),
        storage.getVenues()
      ]);
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const view = formatSettingsHubMessage({
        subscriber: sub,
        venues,
        settings,
        isOwner
      });
      await telegram.sendMessage(view.text, {
        chatId,
        inlineKeyboard: view.inlineKeyboard
      });
      return { handled: true, action: "/settings" };
    }

    case "/filters":
    case "/filter": {
      const settings = await storage.getSettings();
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const view = formatFiltersMessage(sub);
      await telegram.sendMessage(view.text, {
        chatId,
        inlineKeyboard: view.inlineKeyboard
      });
      return { handled: true, action: "/filters" };
    }

    case "/search": {
      const query = args.join(" ").trim().toLowerCase();
      if (!query) {
        await telegram.sendMessage(
          "🔎 Usage: <code>/search &lt;movie name&gt;</code>\nExample: <code>/search dune</code> or <code>/search avengers</code>",
          { chatId, inlineKeyboard: buildQuickNavRows() }
        );
        return { handled: true, action: "/search:empty" };
      }

      const [settings, venues, movies, shows, watches] = await Promise.all([
        storage.getSettings(),
        storage.getVenues(),
        storage.getMovies(),
        storage.getShows(),
        storage.getShowWatchesByChat(chatId)
      ]);
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const matches = movies.filter(
        (m) =>
          m.titleEn.toLowerCase().includes(query) ||
          m.slug.toLowerCase().includes(query) ||
          m.genres.some((g) => g.toLowerCase().includes(query))
      );

      if (matches.length === 0) {
        await telegram.sendMessage(
          `🔎 No movies found matching <code>${escapeHtml(args.join(" "))}</code>.`,
          { chatId, inlineKeyboard: buildQuickNavRows() }
        );
        return { handled: true, action: "/search:none" };
      }

      if (matches.length === 1) {
        const view = formatMovieInfoMessage({
          movie: matches[0]!,
          shows,
          venues,
          subscriber: sub,
          nowUtcMs
        });
        await telegram.sendMessage(view.text, {
          chatId,
          inlineKeyboard: view.inlineKeyboard
        });
        return { handled: true, action: "/search:single" };
      }

      const lines = [
        `🔎 <b>Search Results for "${escapeHtml(args.join(" "))}" (${matches.length})</b>`,
        "<i>Tap any movie below for prices &amp; showtimes:</i>",
        ""
      ];
      const btns = matches.slice(0, 10).map((m) => ({
        text: `🎬 ${m.titleEn.length > 28 ? `${m.titleEn.slice(0, 27)}…` : m.titleEn}`,
        callback_data: `minfo:${m.id}`
      }));
      const kb: TelegramInlineKeyboard = [];
      for (let i = 0; i < btns.length; i += 2) {
        kb.push(btns.slice(i, i + 2));
      }
      kb.push(...buildQuickNavRows());
      await telegram.sendMessage(lines.join("\n"), {
        chatId,
        inlineKeyboard: kb
      });
      return { handled: true, action: "/search:multi" };
    }

    case "/comingsoon": {
      const movies = await storage.getMovies();
      const view = formatComingSoonMessage(movies);
      await telegram.sendMessage(view.text, {
        chatId,
        inlineKeyboard: view.inlineKeyboard
      });
      return { handled: true, action: "/comingsoon" };
    }

    case "/branches": {
      const settings = await storage.getSettings();
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);
      let venues = await storage.getVenues();
      if (venues.length === 0) {
        venues = await client.fetchVenues(nowIso);
        await storage.upsertVenues(venues);
      }

      if (args.length > 0) {
        const firstArg = args[0]!.toLowerCase();
        if (firstArg === "all") {
          await storage.updateSubscriber(chatId, {
            preferredBranchIds: [],
            updatedAt: nowIso
          });
          if (chatId === String(authorizedChatId)) {
            await storage.updateSettings({ preferredBranchIds: [] });
          }
          const view = formatBranchesMessage(venues, []);
          await telegram.sendMessage(view.text, {
            chatId,
            inlineKeyboard: view.inlineKeyboard
          });
          return { handled: true, action: "/branches all" };
        }

        const requestedCodes = args.map((a) => a.trim().toUpperCase());
        const matchedIds: string[] = [];
        const unknownCodes: string[] = [];

        for (const code of requestedCodes) {
          const found = venues.find((v) => v.shortCode === code);
          if (found) {
            if (!matchedIds.includes(found.id)) {
              matchedIds.push(found.id);
            }
          } else {
            unknownCodes.push(code);
          }
        }

        if (unknownCodes.length > 0) {
          const validCodes = venues.map((v) => v.shortCode).join(", ");
          await telegram.sendMessage(
            `❌ Unknown branch code(s): <code>${escapeHtml(unknownCodes.join(", "))}</code>\nValid codes: <code>${escapeHtml(validCodes)}</code>`,
            { chatId }
          );
          return { handled: true, action: "/branches:invalid" };
        }

        const nextIds = matchedIds.length >= venues.length ? [] : matchedIds;
        await storage.updateSubscriber(chatId, {
          preferredBranchIds: nextIds,
          updatedAt: nowIso
        });
        if (chatId === String(authorizedChatId)) {
          await storage.updateSettings({ preferredBranchIds: nextIds });
        }
        const view = formatBranchesMessage(venues, nextIds);
        await telegram.sendMessage(view.text, {
          chatId,
          inlineKeyboard: view.inlineKeyboard
        });
        return { handled: true, action: "/branches:set" };
      }

      const view = formatBranchesMessage(venues, sub.preferredBranchIds);
      await telegram.sendMessage(view.text, {
        chatId,
        inlineKeyboard: view.inlineKeyboard
      });
      return { handled: true, action: "/branches" };
    }

    case "/seats":
    case "/seatcount": {
      const settings = await storage.getSettings();
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);

      if (args.length === 0) {
        const view = formatSeatsPickerMessage(sub.preferredSeatCount);
        await telegram.sendMessage(view.text, {
          chatId,
          inlineKeyboard: view.inlineKeyboard
        });
        return { handled: true, action: "/seats" };
      }

      const count = Number(args[0]);
      if (!Number.isInteger(count) || count < 1 || count > 6) {
        const view = formatSeatsPickerMessage(sub.preferredSeatCount);
        await telegram.sendMessage(view.text, {
          chatId,
          inlineKeyboard: view.inlineKeyboard
        });
        return { handled: true, action: "/seats:invalid" };
      }
      await storage.updateSubscriber(chatId, {
        preferredSeatCount: count,
        updatedAt: nowIso
      });
      if (chatId === String(authorizedChatId)) {
        await storage.updateSettings({ preferredSeatCount: count });
      }
      const view = formatSeatsPickerMessage(count);
      await telegram.sendMessage(view.text, {
        chatId,
        inlineKeyboard: view.inlineKeyboard
      });
      return { handled: true, action: `/seats:${count}` };
    }

    // Owner-only admin commands
    case "/pause": {
      if (!isOwner) {
        await telegram.sendMessage(
          "🔒 Only the bot owner can pause global monitoring. Use /stop to unsubscribe this chat instead.",
          { chatId }
        );
        return { handled: true, action: "/pause:denied" };
      }
      await storage.updateSettings({ enabled: false });
      await telegram.sendMessage(
        "⏸ <b>Global monitoring paused.</b>\nUse /resume whenever you want alerts turned back on.",
        { chatId, inlineKeyboard: buildQuickNavRows() }
      );
      return { handled: true, action: "/pause" };
    }

    case "/resume": {
      if (!isOwner) {
        await telegram.sendMessage(
          "🔒 Only the bot owner can resume global monitoring. Use /start to subscribe this chat.",
          { chatId }
        );
        return { handled: true, action: "/resume:denied" };
      }
      await storage.updateSettings({ enabled: true });
      await telegram.sendMessage(
        "▶️ <b>Global monitoring resumed.</b>\nSubscribers will receive instant alerts when tickets open.",
        { chatId, inlineKeyboard: buildQuickNavRows() }
      );
      return { handled: true, action: "/resume" };
    }

    case "/interval": {
      if (!isOwner) {
        await telegram.sendMessage(
          "🔒 Only the bot owner can change the global check interval.",
          { chatId }
        );
        return { handled: true, action: "/interval:denied" };
      }
      const minutes = Number(args[0]);
      if (!ALLOWED_INTERVALS.has(minutes)) {
        await telegram.sendMessage(
          "⏱ Usage: <code>/interval &lt;1|2|3|5|10&gt;</code>\nExample: <code>/interval 1</code> for release-day Turbo Mode (fastest on Cloudflare Workers).",
          { chatId }
        );
        return { handled: true, action: "/interval:invalid" };
      }
      await storage.updateSettings({ intervalMinutes: minutes });
      await telegram.sendMessage(
        minutes === 1
          ? "⏱ Check interval updated to <b>every 1 minute (Turbo Mode)</b> — fastest supported on Cloudflare Workers Free."
          : `⏱ Check interval updated to <b>every ${minutes} minutes</b>.`,
        { chatId, inlineKeyboard: buildQuickNavRows() }
      );
      return { handled: true, action: `/interval:${minutes}` };
    }

    case "/check": {
      if (!isOwner) {
        await telegram.sendMessage(
          "🔒 Only the bot owner can trigger an immediate check. Use /movies to view current showtimes.",
          { chatId }
        );
        return { handled: true, action: "/check:denied" };
      }
      const result = await runMonitorCheck({
        client,
        storage,
        telegram,
        nowUtcMs,
        forceRun: true
      });
      if (result.status === "error") {
        await telegram.sendMessage(
          `⚠️ Live check failed: <code>${escapeHtml(result.errorMessage ?? "Unknown error")}</code>`,
          { chatId }
        );
      } else {
        await telegram.sendMessage(
          `✅ <b>Live check complete</b>\n• Movies: ${result.moviesCount}\n• Shows: ${result.showsCount} (${result.bookableShowsCount} bookable)\n• New alerts sent: ${result.notificationsSent}`,
          { chatId, inlineKeyboard: buildQuickNavRows() }
        );
      }
      return { handled: true, action: "/check" };
    }

    case "/subscribers": {
      if (!isOwner) {
        await telegram.sendMessage(
          "🔒 Only the bot owner can view subscriber details.",
          { chatId }
        );
        return { handled: true, action: "/subscribers:denied" };
      }
      const subs = await storage.getActiveSubscribers();
      const privateCount = subs.filter((s) => s.chatType === "private").length;
      const groupCount = subs.length - privateCount;
      const lines = [
        `👥 <b>Active Subscribers: ${subs.length}</b> (${privateCount} private, ${groupCount} group${groupCount === 1 ? "" : "s"})`,
        ""
      ];
      for (const s of subs.slice(0, 20)) {
        const branchInfo =
          s.preferredBranchIds.length === 0
            ? "All"
            : `${s.preferredBranchIds.length} branch(es)`;
        lines.push(
          `• <b>${escapeHtml(s.title || s.chatId)}</b> (${escapeHtml(s.chatType)}) — ${branchInfo}, ${s.preferredSeatCount} seats`
        );
      }
      await telegram.sendMessage(lines.join("\n"), {
        chatId,
        inlineKeyboard: buildQuickNavRows()
      });
      return { handled: true, action: "/subscribers" };
    }

    default:
      return { handled: false };
  }
}
