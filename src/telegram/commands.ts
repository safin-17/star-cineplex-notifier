import {
  formatAlertDateLabel,
  formatDateDdMm,
  getDhakaDateString,
  isShowUpcomingOnline,
  parseFlexibleDateInput
} from "../core/bookability.js";
import {
  isValidNtfyTopic,
  type ExternalNotifier
} from "../core/external-alerts.js";
import {
  describeAlertDayFilter,
  isValidEmail,
  matchesSubscriberShowFilters
} from "../core/filters.js";
import type { KicholeClient } from "../core/kichole.js";
import { runMonitorCheck } from "../core/monitor.js";
import type {
  FormatFilter,
  MonitorSettings,
  SubscriberRecord,
  TimeSlotFilter
} from "../core/types.js";
import type { StorageAdapter } from "../db/interface.js";
import { TelegramApiError, type TelegramClient } from "./client.js";
import {
  BOT_USERNAME,
  buildBotDeepLink,
  buildQuickNavRows,
  escapeHtml,
  formatAlertDaysMessage,
  formatBranchesMessage,
  formatComingSoonMessage,
  formatEmailSetupMessage,
  formatFiltersMessage,
  formatHelpMessage,
  formatHighAlertBranchesPicker,
  formatHighAlertDatesPicker,
  formatHighAlertMoviesPicker,
  formatHighAlertsGuideMessage,
  formatHighAlertsHubMessage,
  formatMovieInfoMessage,
  formatMovieShowtimesMessage,
  formatNowShowingMessage,
  formatNtfySetupMessage,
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
  external?: ExternalNotifier | null;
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
    alertDisabledDates: [],
    alertAllowedDates: [],
    alertEmail: null,
    whatsappPhone: null,
    whatsappApiKey: null,
    ntfyTopic: null,
    highAlertDates: [],
    highAlertMovieIds: [],
    highAlertBranchIds: [],
    notifyComingSoon: true,
    notifyNewShowtime: true,
    notifyReopened: true,
    isActive: true,
    createdAt: nowIso,
    updatedAt: nowIso
  });
}

function isGroupChatType(chatType?: string): boolean {
  const t = (chatType ?? "private").toLowerCase();
  return t === "group" || t === "supergroup";
}

async function answerCallbackRedirectToDm(
  telegram: TelegramClient,
  callbackQueryId: string,
  startParam: string,
  fallbackText: string
): Promise<void> {
  try {
    await telegram.answerCallbackQuery(callbackQueryId, undefined, {
      url: buildBotDeepLink(startParam)
    });
  } catch {
    await telegram.answerCallbackQuery(callbackQueryId, fallbackText);
  }
}

export async function handleTelegramUpdate(
  input: HandleTelegramUpdateInput
): Promise<{ handled: boolean; action?: string }> {
  const { update, storage, telegram, client, external = null, authorizedChatId } = input;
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
        alertDisabledDates: existing?.alertDisabledDates ?? [],
        alertAllowedDates: existing?.alertAllowedDates ?? [],
        alertEmail: existing?.alertEmail ?? null,
        whatsappPhone: existing?.whatsappPhone ?? null,
        whatsappApiKey: existing?.whatsappApiKey ?? null,
        ntfyTopic: existing?.ntfyTopic ?? null,
        highAlertDates: existing?.highAlertDates ?? [],
        highAlertMovieIds: existing?.highAlertMovieIds ?? [],
        highAlertBranchIds: existing?.highAlertBranchIds ?? [],
        notifyComingSoon: existing?.notifyComingSoon ?? true,
        notifyNewShowtime: existing?.notifyNewShowtime ?? true,
        notifyReopened: existing?.notifyReopened ?? true,
        isActive: true,
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso
      });

      await telegram
        .sendMessage(
          `🍿 <b>Star Cineplex Notifier added to ${escapeHtml(chatLabel(m.chat))}!</b>\n\nI will alert this group when Star Cineplex tickets open.\n\n🚨 Want personal Email or ntfy phone alarms? Each member can tap the button below to set up privately in DM:\nTap the tabs below to browse movies or filter branches:`,
          {
            chatId,
            inlineKeyboard: [
              [
                {
                  text: "🚨 Setup My Email / ntfy (DM)",
                  url: buildBotDeepLink("highalerts")
                }
              ],
              ...buildQuickNavRows()
            ]
          }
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
      const [settings, venues, movies, shows] = await Promise.all([
        storage.getSettings(),
        storage.getVenues(),
        storage.getMovies(),
        storage.getShows()
      ]);
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const view = formatWeekScheduleMessage({
        movies,
        shows,
        venues,
        subscriber: sub,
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
      return { handled: true, action: "nav:settings" };
    }

    if (data === "nav:watch" || data === "wonly:toggle" || data.startsWith("wtog:")) {
      const [settings, venues, movies, shows, watchedShows] = await Promise.all([
        storage.getSettings(),
        storage.getVenues(),
        storage.getMovies(),
        storage.getShows(),
        storage.getShowWatchesByChat(chatId)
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
      const [settings, venues, movies, shows, watchedShows] = await Promise.all([
        storage.getSettings(),
        storage.getVenues(),
        storage.getMovies(),
        storage.getShows(),
        storage.getShowWatchesByChat(chatId)
      ]);
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const view = formatWatchlistMessage({
        movies,
        shows,
        venues,
        subscriber: sub,
        watchedShows,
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

    if (
      data === "nav:days" ||
      data === "nav:datealerts" ||
      data.startsWith("dapick:") ||
      data.startsWith("daset:") ||
      data.startsWith("dadel:") ||
      data === "daym:mute" ||
      data === "daym:only" ||
      data === "day:mutetoday" ||
      data === "day:reset" ||
      data.startsWith("dayx:") ||
      data.startsWith("dayo:")
    ) {
      const settings = await storage.getSettings();
      let sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const todayDhaka = getDhakaDateString(nowUtcMs, 0);
      let mode: "mute" | "only" =
        sub.alertAllowedDates.length > 0 ? "only" : "mute";
      let cbNote: string | undefined;

      if (data === "daym:only") {
        mode = "only";
      } else if (data === "daym:mute") {
        mode = "mute";
      } else if (data === "day:reset") {
        sub =
          (await storage.updateSubscriber(chatId, {
            alertDisabledDates: [],
            alertAllowedDates: [],
            updatedAt: nowIso
          })) ?? sub;
        mode = "mute";
        cbNote = "Alerts enabled for all days";
      } else if (data === "day:mutetoday") {
        const nextDisabled = Array.from(
          new Set([...sub.alertDisabledDates.filter((d) => d >= todayDhaka), todayDhaka])
        ).sort();
        sub =
          (await storage.updateSubscriber(chatId, {
            alertDisabledDates: nextDisabled,
            alertAllowedDates: [],
            updatedAt: nowIso
          })) ?? sub;
        mode = "mute";
        cbNote = `Muted today (${formatDateDdMm(todayDhaka)})`;
      } else if (data.startsWith("dayx:")) {
        const targetDate = data.slice("dayx:".length).trim();
        const set = new Set(
          sub.alertDisabledDates.filter((d) => d >= todayDhaka)
        );
        if (set.has(targetDate)) {
          set.delete(targetDate);
          cbNote = `Unmuted ${formatAlertDateLabel(targetDate)}`;
        } else {
          set.add(targetDate);
          cbNote = `Muted ${formatAlertDateLabel(targetDate)}`;
        }
        sub =
          (await storage.updateSubscriber(chatId, {
            alertDisabledDates: Array.from(set).sort(),
            alertAllowedDates: [],
            updatedAt: nowIso
          })) ?? sub;
        mode = "mute";
      } else if (data.startsWith("dayo:")) {
        const targetDate = data.slice("dayo:".length).trim();
        const set = new Set(
          sub.alertAllowedDates.filter((d) => d >= todayDhaka)
        );
        if (set.has(targetDate)) {
          set.delete(targetDate);
          cbNote = `Removed ${formatAlertDateLabel(targetDate)}`;
        } else {
          set.add(targetDate);
          cbNote = `Alerts only on ${formatAlertDateLabel(targetDate)}`;
        }
        sub =
          (await storage.updateSubscriber(chatId, {
            alertAllowedDates: Array.from(set).sort(),
            alertDisabledDates: [],
            updatedAt: nowIso
          })) ?? sub;
        mode = "only";
      }

      const view = formatAlertDaysMessage({
        subscriber: sub,
        mode,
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

    if (
      data === "nav:highalerts" ||
      data === "nav:extalerts" ||
      data === "ha:movies" ||
      data === "ha:dates" ||
      data === "ha:branches" ||
      data === "ha:clear" ||
      data === "ha:test:email" ||
      data === "ha:test:wa" ||
      data === "ha:test:ntfy" ||
      data === "ha:guide" ||
      data === "ha:guide:email" ||
      data === "ha:guide:ntfy" ||
      data.startsWith("ham:") ||
      data.startsWith("had:") ||
      data.startsWith("hab:")
    ) {
      const isGroupChat = isGroupChatType(chat.type);
      if (isGroupChat) {
        if (data === "ha:test:email") {
          await answerCallbackRedirectToDm(
            telegram,
            cb.id,
            "setup_email",
            `Opening @${BOT_USERNAME} DM to setup/test your Email...`
          );
          return { handled: true, action: "ha:test:email:group_redirect" };
        }
        if (data === "ha:test:ntfy") {
          await answerCallbackRedirectToDm(
            telegram,
            cb.id,
            "setup_ntfy",
            `Opening @${BOT_USERNAME} DM to setup/test your ntfy...`
          );
          return { handled: true, action: "ha:test:ntfy:group_redirect" };
        }
        if (
          data === "ha:test:wa" ||
          data === "ha:movies" ||
          data === "ha:dates" ||
          data === "ha:branches" ||
          data === "ha:clear" ||
          data.startsWith("ham:") ||
          data.startsWith("had:") ||
          data.startsWith("hab:")
        ) {
          await answerCallbackRedirectToDm(
            telegram,
            cb.id,
            "highalerts",
            `Opening @${BOT_USERNAME} DM for your personal High Alerts...`
          );
          return { handled: true, action: `${data}:group_redirect` };
        }
      }

      const [settings, movies, shows, venues] = await Promise.all([
        storage.getSettings(),
        storage.getMovies(),
        storage.getShows(),
        storage.getVenues()
      ]);
      let sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const todayDhaka = getDhakaDateString(nowUtcMs, 0);
      let cbNote: string | undefined;

      if (!isGroupChat) {
        if (data === "ha:guide") {
          const view = formatHighAlertsGuideMessage();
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
        if (data === "ha:guide:email") {
          const view = formatEmailSetupMessage(sub);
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
        if (data === "ha:guide:ntfy") {
          const view = formatNtfySetupMessage(sub);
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
      }

      if (data === "ha:movies") {
        const view = formatHighAlertMoviesPicker({
          subscriber: sub,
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
        return { handled: true, action: data };
      }

      if (data === "ha:dates") {
        const view = formatHighAlertDatesPicker({ subscriber: sub, nowUtcMs });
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

      if (data === "ha:branches") {
        const view = formatHighAlertBranchesPicker({ subscriber: sub, venues });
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

      if (data.startsWith("ham:")) {
        const movieId = data.slice("ham:".length).trim();
        const set = new Set(sub.highAlertMovieIds ?? []);
        if (set.has(movieId)) {
          set.delete(movieId);
          cbNote = "Removed from High Alerts";
        } else {
          set.add(movieId);
          cbNote = "Added to High Alerts!";
        }
        sub =
          (await storage.updateSubscriber(chatId, {
            highAlertMovieIds: Array.from(set),
            updatedAt: nowIso
          })) ?? sub;
        const view = formatHighAlertMoviesPicker({
          subscriber: sub,
          movies,
          shows,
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

      if (data.startsWith("had:")) {
        const targetDate = data.slice("had:".length).trim();
        const set = new Set(
          (sub.highAlertDates ?? []).filter((d) => d >= todayDhaka)
        );
        if (set.has(targetDate)) {
          set.delete(targetDate);
          cbNote = `Removed ${formatAlertDateLabel(targetDate)}`;
        } else {
          set.add(targetDate);
          cbNote = `High Alert set for ${formatAlertDateLabel(targetDate)}!`;
        }
        sub =
          (await storage.updateSubscriber(chatId, {
            highAlertDates: Array.from(set).sort(),
            updatedAt: nowIso
          })) ?? sub;
        const view = formatHighAlertDatesPicker({ subscriber: sub, nowUtcMs });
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

      if (data.startsWith("hab:")) {
        const target = data.slice("hab:".length).trim();
        if (target === "all") {
          sub =
            (await storage.updateSubscriber(chatId, {
              highAlertBranchIds: [],
              updatedAt: nowIso
            })) ?? sub;
          cbNote = "High Alerts: Any branch";
        } else {
          const set = new Set(sub.highAlertBranchIds ?? []);
          const venueCode =
            venues.find((v) => v.id === target)?.shortCode ?? target;
          if (set.has(target)) {
            set.delete(target);
            cbNote = `Removed ${venueCode} from High Alerts`;
          } else {
            set.add(target);
            cbNote = `Added ${venueCode} to High Alerts!`;
          }
          sub =
            (await storage.updateSubscriber(chatId, {
              highAlertBranchIds: Array.from(set),
              updatedAt: nowIso
            })) ?? sub;
        }
        const view = formatHighAlertBranchesPicker({ subscriber: sub, venues });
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

      const isPrivateOwnerChat = chatId === String(authorizedChatId);
      if (data === "ha:clear") {
        sub =
          (await storage.updateSubscriber(chatId, {
            highAlertDates: [],
            highAlertMovieIds: [],
            highAlertBranchIds: [],
            updatedAt: nowIso
          })) ?? sub;
        cbNote = "Cleared High Alerts";
      } else if (data === "ha:test:email") {
        const toEmail =
          sub.alertEmail ||
          (isPrivateOwnerChat ? external?.getDefaultEmailTo() ?? null : null);
        if (!toEmail) {
          await telegram.answerCallbackQuery(
            cb.id,
            "DM @MoviePagluu_bot /myemail you@gmail.com first."
          );
          return { handled: true, action: data };
        }
        if (!external || !external.canSendEmail()) {
          await telegram.answerCallbackQuery(
            cb.id,
            "Email sender not configured on server yet."
          );
          return { handled: true, action: data };
        }
        try {
          await external.sendTestEmail(toEmail);
          cbNote = `Test email sent to ${toEmail}!`;
        } catch (err) {
          cbNote = `Email failed: ${err instanceof Error ? err.message.slice(0, 70) : "Error"}`;
        }
      } else if (data === "ha:test:wa") {
        const waCreds =
          sub.whatsappPhone && sub.whatsappApiKey
            ? { phone: sub.whatsappPhone, apikey: sub.whatsappApiKey }
            : isPrivateOwnerChat
              ? external?.getDefaultWhatsApp() ?? null
              : null;
        if (!waCreds) {
          await telegram.answerCallbackQuery(
            cb.id,
            "DM @MoviePagluu_bot /mywhatsapp <phone> <apikey> first."
          );
          return { handled: true, action: data };
        }
        if (!external) {
          await telegram.answerCallbackQuery(cb.id, "WhatsApp client unavailable.");
          return { handled: true, action: data };
        }
        try {
          await external.sendTestWhatsApp(waCreds);
          cbNote = "Test WhatsApp sent!";
        } catch (err) {
          cbNote = `WhatsApp failed: ${err instanceof Error ? err.message.slice(0, 70) : "Error"}`;
        }
      } else if (data === "ha:test:ntfy") {
        const topic =
          sub.ntfyTopic ||
          (isPrivateOwnerChat ? external?.getDefaultNtfyTopic() ?? null : null);
        if (!topic) {
          await telegram.answerCallbackQuery(
            cb.id,
            "DM @MoviePagluu_bot /myntfy <topic> first."
          );
          return { handled: true, action: data };
        }
        if (!external) {
          await telegram.answerCallbackQuery(cb.id, "ntfy client unavailable.");
          return { handled: true, action: data };
        }
        try {
          await external.sendTestNtfy(topic);
          cbNote = "🔔 Urgent ntfy alarm sent!";
        } catch (err) {
          cbNote = `ntfy failed: ${err instanceof Error ? err.message.slice(0, 70) : "Error"}`;
        }
      }

      const view = formatHighAlertsHubMessage({
        subscriber: sub,
        movies,
        venues,
        emailBackendReady: external?.canSendEmail() ?? false,
        emailProvider: external?.getEmailProvider() ?? null,
        defaultOwnerEmail: external?.getDefaultEmailTo() ?? null,
        hasDefaultOwnerWa: external?.isWhatsAppConfigured() ?? false,
        hasDefaultOwnerNtfy: Boolean(external?.getDefaultNtfyTopic()),
        isOwner: isPrivateOwnerChat,
        isGroupChat,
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

    if (data === "nav:seats" || data.startsWith("seats:set:")) {
      await telegram.answerCallbackQuery(
        cb.id,
        "Seat recommendations removed — every show now shows live seat counts."
      );
      return { handled: true, action: data };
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
            isShowUpcomingOnline(s, nowUtcMs) &&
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

      const view = formatMovieShowtimesMessage({
        movie,
        shows,
        venues,
        subscriber: sub,
        preferredBranchIds: sub.preferredBranchIds,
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
        alertDisabledDates: existing?.alertDisabledDates ?? [],
        alertAllowedDates: existing?.alertAllowedDates ?? [],
        alertEmail: existing?.alertEmail ?? null,
        whatsappPhone: existing?.whatsappPhone ?? null,
        whatsappApiKey: existing?.whatsappApiKey ?? null,
        ntfyTopic: existing?.ntfyTopic ?? null,
        highAlertDates: existing?.highAlertDates ?? [],
        highAlertMovieIds: existing?.highAlertMovieIds ?? [],
        highAlertBranchIds: existing?.highAlertBranchIds ?? [],
        notifyComingSoon: existing?.notifyComingSoon ?? true,
        notifyNewShowtime: existing?.notifyNewShowtime ?? true,
        notifyReopened: existing?.notifyReopened ?? true,
        isActive: true,
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso
      });
      const startPayload = (args[0] ?? "").trim().toLowerCase();
      if (!isGroupChatType(chat.type)) {
        if (startPayload === "setup_email") {
          const view = formatEmailSetupMessage(sub);
          await telegram.sendMessage(view.text, {
            chatId,
            inlineKeyboard: view.inlineKeyboard
          });
          return { handled: true, action: "/start:setup_email" };
        }
        if (startPayload === "setup_ntfy") {
          const view = formatNtfySetupMessage(sub);
          await telegram.sendMessage(view.text, {
            chatId,
            inlineKeyboard: view.inlineKeyboard
          });
          return { handled: true, action: "/start:setup_ntfy" };
        }
        if (startPayload === "highalerts") {
          const [movies, venues] = await Promise.all([
            storage.getMovies(),
            storage.getVenues()
          ]);
          const view = formatHighAlertsHubMessage({
            subscriber: sub,
            movies,
            venues,
            emailBackendReady: external?.canSendEmail() ?? false,
            emailProvider: external?.getEmailProvider() ?? null,
            defaultOwnerEmail: external?.getDefaultEmailTo() ?? null,
            hasDefaultOwnerWa: external?.isWhatsAppConfigured() ?? false,
            hasDefaultOwnerNtfy: Boolean(external?.getDefaultNtfyTopic()),
            isOwner: chatId === String(authorizedChatId),
            isGroupChat: false,
            nowUtcMs
          });
          await telegram.sendMessage(view.text, {
            chatId,
            inlineKeyboard: view.inlineKeyboard
          });
          return { handled: true, action: "/start:highalerts" };
        }
      }

      await telegram.sendMessage(
        `✅ <b>Subscribed to Star Cineplex Ticket Alerts!</b>\n\nTap any tab below to browse movies or filter branches:\n\n${formatHelpMessage(isOwner)}`,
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
      const [settings, venues, movies, shows] = await Promise.all([
        storage.getSettings(),
        storage.getVenues(),
        storage.getMovies(),
        storage.getShows()
      ]);
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const view = formatWeekScheduleMessage({
        movies,
        shows,
        venues,
        subscriber: sub,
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
      const [settings, venues, movies, shows, watchedShows] = await Promise.all([
        storage.getSettings(),
        storage.getVenues(),
        storage.getMovies(),
        storage.getShows(),
        storage.getShowWatchesByChat(chatId)
      ]);
      const sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const view = formatWatchlistMessage({
        movies,
        shows,
        venues,
        subscriber: sub,
        watchedShows,
        nowUtcMs
      });
      await telegram.sendMessage(view.text, {
        chatId,
        inlineKeyboard: view.inlineKeyboard
      });
      return { handled: true, action: "/watch" };
    }

    case "/alertdays":
    case "/days":
    case "/muteday":
    case "/datealert":
    case "/dayalert": {
      const settings = await storage.getSettings();
      let sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const todayDhaka = getDhakaDateString(nowUtcMs, 0);

      if (args.length === 0) {
        const view = formatAlertDaysMessage({
          subscriber: sub,
          mode: sub.alertAllowedDates.length > 0 ? "only" : "mute",
          nowUtcMs
        });
        await telegram.sendMessage(view.text, {
          chatId,
          inlineKeyboard: view.inlineKeyboard
        });
        return { handled: true, action: "/alertdays" };
      }

      const first = args[0]!.toLowerCase();
      if (first === "all" || first === "reset" || first === "clear") {
        sub =
          (await storage.updateSubscriber(chatId, {
            alertDisabledDates: [],
            alertAllowedDates: [],
            updatedAt: nowIso
          })) ?? sub;
        const view = formatAlertDaysMessage({
          subscriber: sub,
          mode: "mute",
          nowUtcMs
        });
        await telegram.sendMessage(view.text, {
          chatId,
          inlineKeyboard: view.inlineKeyboard
        });
        return { handled: true, action: "/alertdays:all" };
      }

      const parseDateTokens = (tokens: string[]): string[] => {
        const out: string[] = [];
        for (const t of tokens) {
          const low = t.toLowerCase();
          if (low === "today") {
            out.push(todayDhaka);
            continue;
          }
          if (low === "tomorrow") {
            out.push(getDhakaDateString(nowUtcMs, 1));
            continue;
          }
          const parsed = parseFlexibleDateInput(t, nowUtcMs);
          if (parsed && parsed >= todayDhaka) {
            out.push(parsed);
          }
        }
        return Array.from(new Set(out)).sort();
      };

      const isOnlyMode = first === "only";
      const isUnmuteMode = first === "unmute" || first === "on";
      const isMuteKeyword =
        first === "mute" ||
        first === "off" ||
        first === "disable" ||
        command === "/muteday";

      const dateTokens =
        isOnlyMode || isUnmuteMode || first === "mute" || first === "off" || first === "disable"
          ? args.slice(1)
          : args;
      const parsedDates = parseDateTokens(dateTokens);

      if (parsedDates.length === 0) {
        await telegram.sendMessage(
          "📅 Usage:\n• <code>/alertdays only 24/12</code> — alerts ONLY on 24/12\n• <code>/alertdays mute today</code> — disable today's alerts\n• <code>/alertdays all</code> — restore all days",
          {
            chatId,
            inlineKeyboard: [
              [{ text: "📅 Open Alert Days", callback_data: "nav:days" }],
              ...buildQuickNavRows()
            ]
          }
        );
        return { handled: true, action: "/alertdays:invalid" };
      }

      if (isOnlyMode || (!isMuteKeyword && !isUnmuteMode && command === "/datealert")) {
        sub =
          (await storage.updateSubscriber(chatId, {
            alertAllowedDates: parsedDates,
            alertDisabledDates: [],
            updatedAt: nowIso
          })) ?? sub;
        const view = formatAlertDaysMessage({
          subscriber: sub,
          mode: "only",
          nowUtcMs
        });
        await telegram.sendMessage(view.text, {
          chatId,
          inlineKeyboard: view.inlineKeyboard
        });
        return { handled: true, action: "/alertdays:only" };
      }

      if (isUnmuteMode) {
        const removeSet = new Set(parsedDates);
        const nextDisabled = sub.alertDisabledDates.filter(
          (d) => d >= todayDhaka && !removeSet.has(d)
        );
        sub =
          (await storage.updateSubscriber(chatId, {
            alertDisabledDates: nextDisabled,
            updatedAt: nowIso
          })) ?? sub;
      } else {
        const nextDisabled = Array.from(
          new Set([
            ...sub.alertDisabledDates.filter((d) => d >= todayDhaka),
            ...parsedDates
          ])
        ).sort();
        sub =
          (await storage.updateSubscriber(chatId, {
            alertDisabledDates: nextDisabled,
            alertAllowedDates: [],
            updatedAt: nowIso
          })) ?? sub;
      }

      const view = formatAlertDaysMessage({
        subscriber: sub,
        mode: "mute",
        nowUtcMs
      });
      await telegram.sendMessage(view.text, {
        chatId,
        inlineKeyboard: view.inlineKeyboard
      });
      return { handled: true, action: "/alertdays:updated" };
    }

    case "/myemail":
    case "/setemail": {
      const settings = await storage.getSettings();
      let sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const raw = args[0]?.trim() ?? "";
      const low = raw.toLowerCase();

      if (low === "off" || low === "clear" || low === "remove" || low === "none") {
        sub =
          (await storage.updateSubscriber(chatId, {
            alertEmail: null,
            updatedAt: nowIso
          })) ?? sub;
        await telegram.sendMessage(
          "🔕 <b>Removed your email from High Alerts.</b>",
          {
            chatId,
            inlineKeyboard: [
              [{ text: "🚨 High Alerts", callback_data: "nav:highalerts" }]
            ]
          }
        );
        return { handled: true, action: "/myemail:off" };
      }

      if (isGroupChatType(chat.type)) {
        await telegram.sendMessage(
          `🔒 <b>Personal Email Setup (Private DM)</b>\n━━━━━━━━━━━━━━\nEmail alerts are private per member so nobody in the group sees your email.\n\n<b>How to set up:</b>\n1. Tap the button below to open your private chat with @${BOT_USERNAME}\n2. Send <code>/myemail yourname@gmail.com</code>\n3. Choose your High Alert dates/movies in <b>🚨 High Alerts</b>`,
          {
            chatId,
            inlineKeyboard: [
              [
                {
                  text: "📧 Setup / Test My Email in DM",
                  url: buildBotDeepLink("setup_email")
                }
              ]
            ]
          }
        );
        return { handled: true, action: "/myemail:group_denied" };
      }

      if (!raw) {
        const view = formatEmailSetupMessage(sub);
        await telegram.sendMessage(view.text, {
          chatId,
          inlineKeyboard: view.inlineKeyboard
        });
        return { handled: true, action: "/myemail" };
      }

      if (!isValidEmail(raw)) {
        await telegram.sendMessage(
          "❌ Invalid email address. Example: <code>/myemail name@gmail.com</code>",
          { chatId }
        );
        return { handled: true, action: "/myemail:invalid" };
      }

      sub =
        (await storage.updateSubscriber(chatId, {
          alertEmail: raw,
          isActive: true,
          updatedAt: nowIso
        })) ?? sub;
      await telegram.sendMessage(
        `✅ <b>Email saved:</b> <code>${escapeHtml(raw)}</code>\n\nNow choose which movies or dates should trigger High Alerts:`,
        {
          chatId,
          inlineKeyboard: [
            [
              { text: "🚨 Pick High Alerts", callback_data: "nav:highalerts" },
              { text: "🧪 Test Email", callback_data: "ha:test:email" }
            ]
          ]
        }
      );
      return { handled: true, action: "/myemail:set" };
    }

    case "/mywhatsapp":
    case "/setwhatsapp": {
      const settings = await storage.getSettings();
      let sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const chatType = (chat.type ?? "private").toLowerCase();
      const first = args[0]?.trim().toLowerCase() ?? "";

      if (first === "off" || first === "clear" || first === "remove") {
        sub =
          (await storage.updateSubscriber(chatId, {
            whatsappPhone: null,
            whatsappApiKey: null,
            updatedAt: nowIso
          })) ?? sub;
        await telegram.sendMessage(
          "🔕 <b>Removed your WhatsApp from High Alerts.</b>",
          {
            chatId,
            inlineKeyboard: [
              [{ text: "🚨 High Alerts", callback_data: "nav:highalerts" }]
            ]
          }
        );
        return { handled: true, action: "/mywhatsapp:off" };
      }

      if (isGroupChatType(chat.type)) {
        await telegram.sendMessage(
          `🔒 For privacy, please DM @${BOT_USERNAME} directly to set your personal WhatsApp number &amp; CallMeBot API key:\n<code>/mywhatsapp 8801XXXXXXXXX &lt;apikey&gt;</code>`,
          {
            chatId,
            inlineKeyboard: [
              [{ text: "🔒 Open Private DM", url: buildBotDeepLink("highalerts") }]
            ]
          }
        );
        return { handled: true, action: "/mywhatsapp:group_denied" };
      }

      if (args.length < 2) {
        const current =
          sub.whatsappPhone && sub.whatsappApiKey
            ? `<b>${escapeHtml(sub.whatsappPhone)}</b>`
            : "<i>Not set</i>";
        await telegram.sendMessage(
          `💬 <b>Personal High-Alert WhatsApp (CallMeBot Free)</b>\n━━━━━━━━━━━━━━\nCurrent: ${current}\n\n• Set: <code>/mywhatsapp 8801XXXXXXXXX &lt;apikey&gt;</code>\n• Remove: <code>/mywhatsapp off</code>`,
          {
            chatId,
            inlineKeyboard: [
              [
                { text: "🚨 High Alerts", callback_data: "nav:highalerts" },
                ...(sub.whatsappPhone && sub.whatsappApiKey
                  ? [{ text: "🧪 Test WhatsApp", callback_data: "ha:test:wa" }]
                  : [])
              ]
            ]
          }
        );
        return { handled: true, action: "/mywhatsapp" };
      }

      const phone = args[0]!.replace(/[^0-9]/g, "");
      const apikey = args[1]!.trim();
      if (phone.length < 10 || apikey.length < 4) {
        await telegram.sendMessage(
          "❌ Usage: <code>/mywhatsapp 8801XXXXXXXXX &lt;apikey&gt;</code>",
          { chatId }
        );
        return { handled: true, action: "/mywhatsapp:invalid" };
      }

      sub =
        (await storage.updateSubscriber(chatId, {
          whatsappPhone: phone,
          whatsappApiKey: apikey,
          isActive: true,
          updatedAt: nowIso
        })) ?? sub;
      await telegram.sendMessage(
        `✅ <b>WhatsApp saved:</b> <code>${escapeHtml(phone)}</code>\n\nOnly your chosen High Alerts (/highalerts) will be sent to WhatsApp.`,
        {
          chatId,
          inlineKeyboard: [
            [
              { text: "🚨 Pick High Alerts", callback_data: "nav:highalerts" },
              { text: "🧪 Test WhatsApp", callback_data: "ha:test:wa" }
            ]
          ]
        }
      );
      return { handled: true, action: "/mywhatsapp:set" };
    }

    case "/myntfy":
    case "/setntfy": {
      const settings = await storage.getSettings();
      let sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const chatType = (chat.type ?? "private").toLowerCase();
      const raw = args[0]?.trim() ?? "";
      const low = raw.toLowerCase();

      if (low === "off" || low === "clear" || low === "remove" || low === "none") {
        sub =
          (await storage.updateSubscriber(chatId, {
            ntfyTopic: null,
            updatedAt: nowIso
          })) ?? sub;
        await telegram.sendMessage(
          "🔕 <b>Removed your ntfy alarm topic from High Alerts.</b>",
          {
            chatId,
            inlineKeyboard: [
              [{ text: "🚨 High Alerts", callback_data: "nav:highalerts" }]
            ]
          }
        );
        return { handled: true, action: "/myntfy:off" };
      }

      if (isGroupChatType(chat.type)) {
        await telegram.sendMessage(
          `🔒 <b>Personal ntfy Alarm Setup (Private DM)</b>\n━━━━━━━━━━━━━━\nYour ntfy topic is private so nobody in the group sees it.\n\n<b>How to set up (Free):</b>\n1. Install the <b>ntfy</b> app (Android / iPhone) or open <code>ntfy.sh</code>\n2. Tap <b>+</b> and subscribe to a private topic (e.g. <code>cineplex-yourname-4821</code>)\n3. Tap the button below to open your DM with @${BOT_USERNAME} and send <code>/myntfy your-topic</code>`,
          {
            chatId,
            inlineKeyboard: [
              [
                {
                  text: "🔔 Setup / Test My ntfy in DM",
                  url: buildBotDeepLink("setup_ntfy")
                }
              ]
            ]
          }
        );
        return { handled: true, action: "/myntfy:group_denied" };
      }

      if (!raw) {
        const view = formatNtfySetupMessage(sub);
        await telegram.sendMessage(view.text, {
          chatId,
          inlineKeyboard: view.inlineKeyboard
        });
        return { handled: true, action: "/myntfy" };
      }

      const topic = isValidNtfyTopic(raw);
      if (!topic) {
        await telegram.sendMessage(
          "❌ Topic must be 4–64 characters using only letters, numbers, <code>-</code> or <code>_</code>.\nExample: <code>/myntfy cineplex-safin-8392</code>",
          { chatId }
        );
        return { handled: true, action: "/myntfy:invalid" };
      }

      sub =
        (await storage.updateSubscriber(chatId, {
          ntfyTopic: topic,
          isActive: true,
          updatedAt: nowIso
        })) ?? sub;
      await telegram.sendMessage(
        `✅ <b>ntfy Alarm linked:</b> <code>${escapeHtml(topic)}</code>\n\nOnly your chosen High Alerts (/highalerts) will ring your phone at urgent priority.`,
        {
          chatId,
          inlineKeyboard: [
            [
              { text: "🔔 Test ntfy Alarm", callback_data: "ha:test:ntfy" },
              { text: "🚨 Pick High Alerts", callback_data: "nav:highalerts" }
            ]
          ]
        }
      );
      return { handled: true, action: "/myntfy:set" };
    }

    case "/highalerts":
    case "/highalert":
    case "/extalert":
    case "/emailalert":
    case "/whatsappalert": {
      const [settings, movies, venues] = await Promise.all([
        storage.getSettings(),
        storage.getMovies(),
        storage.getVenues()
      ]);
      let sub = await ensureSubscriber(storage, chat, settings, nowIso);
      const todayDhaka = getDhakaDateString(nowUtcMs, 0);
      const isGroupChat = isGroupChatType(chat.type);

      if (!isGroupChat && args.length > 0) {
        const first = args[0]!.toLowerCase();
        if (first === "clear" || first === "off" || first === "reset") {
          sub =
            (await storage.updateSubscriber(chatId, {
              highAlertDates: [],
              highAlertMovieIds: [],
              highAlertBranchIds: [],
              updatedAt: nowIso
            })) ?? sub;
        } else {
          const parsed = args
            .map((t) =>
              t.toLowerCase() === "today"
                ? todayDhaka
                : t.toLowerCase() === "tomorrow"
                  ? getDhakaDateString(nowUtcMs, 1)
                  : parseFlexibleDateInput(t, nowUtcMs)
            )
            .filter((d): d is string => Boolean(d && d >= todayDhaka));
          if (parsed.length > 0) {
            const nextDates = Array.from(
              new Set([
                ...(sub.highAlertDates ?? []).filter((d) => d >= todayDhaka),
                ...parsed
              ])
            ).sort();
            sub =
              (await storage.updateSubscriber(chatId, {
                highAlertDates: nextDates,
                updatedAt: nowIso
              })) ?? sub;
          }
        }
      }

      const view = formatHighAlertsHubMessage({
        subscriber: sub,
        movies,
        venues,
        emailBackendReady: external?.canSendEmail() ?? false,
        emailProvider: external?.getEmailProvider() ?? null,
        defaultOwnerEmail: external?.getDefaultEmailTo() ?? null,
        hasDefaultOwnerWa: external?.isWhatsAppConfigured() ?? false,
        hasDefaultOwnerNtfy: Boolean(external?.getDefaultNtfyTopic()),
        isOwner: !isGroupChat && chatId === String(authorizedChatId),
        isGroupChat,
        nowUtcMs
      });
      await telegram.sendMessage(view.text, {
        chatId,
        inlineKeyboard: view.inlineKeyboard
      });
      return { handled: true, action: "/highalerts" };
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
        isOwner,
        nowUtcMs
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
      await telegram.sendMessage(
        "Seat recommendations have been removed. Every show now displays live seat counts and intensity icons (🟢 plenty · 🟡 filling · 🔥 low · 🔴 sold out).",
        { chatId, inlineKeyboard: buildQuickNavRows() }
      );
      return { handled: true, action: "/seats" };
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
        external,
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
          `• <b>${escapeHtml(s.title || s.chatId)}</b> (${escapeHtml(s.chatType)}) — ${branchInfo}`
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
