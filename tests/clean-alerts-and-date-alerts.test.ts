import { describe, expect, it, vi } from "vitest";
import {
  formatAlertDateLabel,
  formatIntensitySummary,
  formatSeatCountLabel,
  getSeatIntensity,
  getSeatIntensityIcon,
  parseFlexibleDateInput
} from "../src/core/bookability.js";
import {
  ExternalAlertClient,
  formatEmailAlert,
  formatNtfyAlert,
  formatWhatsAppAlert,
  isValidNtfyTopic
} from "../src/core/external-alerts.js";
import {
  describeAlertDayFilter,
  matchHighAlertShows,
  matchesSubscriberAlertFilters
} from "../src/core/filters.js";
import type { KicholeClient } from "../src/core/kichole.js";
import { runMonitorCheck } from "../src/core/monitor.js";
import type {
  DetectedEvent,
  MovieRecord,
  ShowRecord,
  SubscriberRecord,
  VenueRecord
} from "../src/core/types.js";
import { InMemoryStorageAdapter } from "../src/db/memory.js";
import {
  getTelegramVisibleLength,
  TelegramClient
} from "../src/telegram/client.js";
import { handleTelegramUpdate } from "../src/telegram/commands.js";
import {
  formatEventMessage,
  formatMovieShowtimesMessage,
  formatSettingsHubMessage,
  formatShowWatchPickerMessage
} from "../src/telegram/formatter.js";

const NOW_UTC = Date.UTC(2026, 11, 17, 9, 0, 0); // 2026-12-17 15:00 BST
const NOW_ISO = new Date(NOW_UTC).toISOString();

const venues: VenueRecord[] = [
  {
    id: "v-bsc",
    shortCode: "BSC",
    nameEn: "Bashundhara City, Panthapath",
    nameBn: "Bashundhara City",
    slug: "bashundhara-city",
    cityName: "Dhaka",
    addressEn: "Panthapath",
    isActive: true,
    updatedAt: NOW_ISO
  },
  {
    id: "v-sks",
    shortCode: "SKS",
    nameEn: "SKS Tower, Mohakhali",
    nameBn: "SKS Tower",
    slug: "sks-tower",
    cityName: "Dhaka",
    addressEn: "Mohakhali",
    isActive: true,
    updatedAt: NOW_ISO
  }
];

const doomsdayMovie: MovieRecord = {
  id: "644a3bb9-0dca-4b45-87b4-f86c90936dc5",
  slug: "avengers-doomsday",
  titleEn: "Avengers: Doomsday",
  titleBn: "Avengers: Doomsday",
  synopsisEn: "",
  posterUrl: "https://cdn.kichole.com/doomsday.jpg",
  trailerUrl: null,
  releaseDate: "2026-12-18",
  localReleaseDate: "2026-12-18",
  bdReleaseMode: null,
  releaseClassification: "Released",
  language: "en",
  certificate: "",
  genres: ["action"],
  duration: 160,
  firstSeenAt: NOW_ISO,
  lastSeenAt: NOW_ISO,
  wasEverBookable: true
};

function makeShow(overrides: Partial<ShowRecord> = {}): ShowRecord {
  return {
    id: "s-1",
    movieId: doomsdayMovie.id,
    venueId: "v-bsc",
    showDate: "2026-12-24",
    showTime: "15:00",
    format: "3D",
    language: "en",
    status: "Selling",
    salesChannel: "Both",
    totalSeats: 200,
    availableSeats: 15,
    onlineSeats: 200,
    cutoffMinutes: 60,
    minPriceBdt: 500,
    maxPriceBdt: 750,
    isBookable: true,
    firstSeenAt: NOW_ISO,
    lastSeenAt: NOW_ISO,
    lastBookableAt: NOW_ISO,
    ...overrides
  };
}

function makeSub(overrides: Partial<SubscriberRecord> = {}): SubscriberRecord {
  return {
    chatId: "1001",
    chatType: "private",
    title: "Owner",
    preferredBranchIds: [],
    preferredSeatCount: 2,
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
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    ...overrides
  };
}

describe("clean alerts, day filters & free Email/WhatsApp alerts", () => {
  it("parses flexible DD/MM, DD-MM, YYYY-MM-DD dates and rejects invalid calendar dates", () => {
    expect(parseFlexibleDateInput("24/12", NOW_UTC)).toBe("2026-12-24");
    expect(parseFlexibleDateInput("24-12", NOW_UTC)).toBe("2026-12-24");
    expect(parseFlexibleDateInput("2026-12-24", NOW_UTC)).toBe("2026-12-24");
    expect(parseFlexibleDateInput("05/01", NOW_UTC)).toBe("2027-01-05");
    expect(parseFlexibleDateInput("31/02", NOW_UTC)).toBeNull();
    expect(parseFlexibleDateInput("32/12", NOW_UTC)).toBeNull();
    expect(formatAlertDateLabel("2026-12-24")).toBe("Thu 24/12");
  });

  it("formats clean reference-style alerts with blockquote, clickable times, intensity icons, and preserves photo under 1024 visible chars", async () => {
    const shows: ShowRecord[] = [];
    for (let i = 0; i < 12; i++) {
      shows.push(
        makeShow({
          id: `show-${i}`,
          venueId: i % 2 === 0 ? "v-bsc" : "v-sks",
          showDate: "2026-12-24",
          showTime: `${10 + (i % 6)}:00`,
          availableSeats: i === 0 ? 12 : 150
        })
      );
    }

    const event: DetectedEvent = {
      dedupeKey: "k-clean",
      eventType: "movie_bookable",
      movie: doomsdayMovie,
      shows,
      venuesById: { "v-bsc": venues[0]!, "v-sks": venues[1]! },
      bookingUrl: "https://starcineplex.com/shows/show-0/seats",
      summary: "summary"
    };

    const formatted = formatEventMessage(event);
    expect(formatted.text).toContain("🎟 <b>BOOKING OPEN</b>");
    expect(formatted.text).toContain("━━━━━━━━━━━━━━");
    expect(formatted.text).toContain("<blockquote>");
    expect(formatted.text).toContain("📍 <b>Bashundhara City, Panthapath</b>");
    expect(formatted.text).toContain(
      '🔥 <a href="https://starcineplex.com/shows/show-0/seats">10:00 AM</a> · 12/200'
    );
    expect(formatted.text).toContain("🟢 plenty · 🟡 filling · 🔥 low · 🔴 sold out");
    expect(formatted.text).not.toContain("🎯");
    expect(formatted.inlineKeyboard).toHaveLength(1);
    expect(formatted.inlineKeyboard[0]).toHaveLength(1);
    expect(formatted.inlineKeyboard[0]?.[0]?.text).toBe("🎬 All Showtimes");

    // 3 shows across 3 branches -> every branch gets its own button + All Showtimes
    const venues3: Record<string, VenueRecord> = {
      "v-bsc": venues[0]!,
      "v-sks": venues[1]!,
      "v-ss": {
        ...venues[1]!,
        id: "v-ss",
        shortCode: "SS",
        nameEn: "Shimanto Shambhar, Dhanmondi 2"
      }
    };
    const threeShowsFormatted = formatEventMessage({
      dedupeKey: "k-3",
      eventType: "show_reopened",
      movie: doomsdayMovie,
      shows: [
        makeShow({ id: "s-bsc", venueId: "v-bsc", showTime: "14:05" }),
        makeShow({ id: "s-ss", venueId: "v-ss", showTime: "13:40" }),
        makeShow({ id: "s-sks", venueId: "v-sks", showTime: "13:45" })
      ],
      venuesById: venues3,
      bookingUrl: "https://starcineplex.com/shows/s-bsc/seats",
      summary: "summary"
    });
    const threeBtns = threeShowsFormatted.inlineKeyboard.flat();
    expect(threeBtns.map((b) => b.url)).toEqual([
      "https://starcineplex.com/shows/s-bsc/seats",
      "https://starcineplex.com/shows/s-ss/seats",
      "https://starcineplex.com/shows/s-sks/seats",
      "https://starcineplex.com/movies/avengers-doomsday"
    ]);
    expect(threeBtns[0]?.text).toContain("BSC");
    expect(threeBtns[1]?.text).toContain("SS");
    expect(threeBtns[2]?.text).toContain("SKS");

    expect(formatted.text.length).toBeGreaterThan(1024);
    expect(getTelegramVisibleLength(formatted.text)).toBeLessThanOrEqual(1024);

    const calledMethods: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      calledMethods.push(String(input).split("/").pop() ?? "");
      return new Response(JSON.stringify({ ok: true, result: {} }), {
        status: 200
      });
    });
    const telegram = new TelegramClient({
      botToken: "test-token",
      chatId: "1001",
      fetchFn: mockFetch
    });
    await telegram.sendDetectedEvent(event, "1001");
    expect(calledMethods).toEqual(["sendPhoto"]);
  });

  it("evaluates alert day filters: mute specific days OR allow ONLY selected days (overriding weekendOnly)", () => {
    const showDec18 = makeShow({ id: "s-18", showDate: "2026-12-18" }); // Fri
    const showDec19 = makeShow({ id: "s-19", showDate: "2026-12-19" }); // Sat
    const showDec24 = makeShow({ id: "s-24", showDate: "2026-12-24" }); // Thu

    const mutedSub = makeSub({ alertDisabledDates: ["2026-12-18"] });
    expect(matchesSubscriberAlertFilters(showDec18, mutedSub)).toBe(false);
    expect(matchesSubscriberAlertFilters(showDec19, mutedSub)).toBe(true);
    expect(matchesSubscriberAlertFilters(showDec24, mutedSub)).toBe(true);
    expect(describeAlertDayFilter(mutedSub, "2026-12-17")).toBe("All except 18/12");

    // Only Thu 24/12 even when weekendOnly is true
    const only24Sub = makeSub({
      weekendOnly: true,
      alertAllowedDates: ["2026-12-24"]
    });
    expect(matchesSubscriberAlertFilters(showDec18, only24Sub)).toBe(false);
    expect(matchesSubscriberAlertFilters(showDec19, only24Sub)).toBe(false);
    expect(matchesSubscriberAlertFilters(showDec24, only24Sub)).toBe(true);
    expect(describeAlertDayFilter(only24Sub, "2026-12-17")).toBe("Only 24/12");
  });

  it("handles /alertdays only 24/12, /alertdays mute today, /alertdays all, and dayo/dayx callbacks within 64 bytes", async () => {
    const storage = new InMemoryStorageAdapter();
    await storage.upsertVenues(venues);
    await storage.upsertMovies([doomsdayMovie]);

    const sentPayloads: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      sentPayloads.push({
        url: String(input),
        body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>
      });
      return new Response(JSON.stringify({ ok: true, result: {} }), {
        status: 200
      });
    });
    const telegram = new TelegramClient({
      botToken: "test-token",
      chatId: "-100564",
      fetchFn: mockFetch
    });
    const client = {
      fetchVenues: vi.fn(async () => venues),
      fetchMovies: vi.fn(async () => [doomsdayMovie]),
      fetchShows: vi.fn(async () => []),
      fetchScheduleWindow: vi.fn(async () => 2)
    } as unknown as KicholeClient;

    // 1. /alertdays only 24/12
    await handleTelegramUpdate({
      update: {
        message: {
          message_id: 1,
          from: { id: 1001 },
          chat: { id: -100564, type: "supergroup", title: "Squad" },
          text: "/alertdays only 24/12"
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    expect((await storage.getSubscriber("-100564"))?.alertAllowedDates).toEqual([
      "2026-12-24"
    ]);
    const cbs = (sentPayloads[0]?.body.reply_markup as {
      inline_keyboard: Array<Array<{ callback_data?: string }>>;
    }).inline_keyboard
      .flat()
      .map((b) => b.callback_data)
      .filter((x): x is string => Boolean(x));
    expect(cbs).toContain("dayo:2026-12-24");
    expect(cbs.every((c) => c.length <= 64)).toBe(true);

    // 2. /alertdays mute today -> clears allowedDates and disables 2026-12-17
    await handleTelegramUpdate({
      update: {
        message: {
          message_id: 2,
          from: { id: 1001 },
          chat: { id: -100564, type: "supergroup", title: "Squad" },
          text: "/alertdays mute today"
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    const subMuted = await storage.getSubscriber("-100564");
    expect(subMuted?.alertAllowedDates).toEqual([]);
    expect(subMuted?.alertDisabledDates).toEqual(["2026-12-17"]);

    // 3. dayx:2026-12-18 toggles mute on Dec 18, day:reset clears all
    await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-dx",
          from: { id: 1001 },
          data: "dayx:2026-12-18",
          message: {
            message_id: 2,
            chat: { id: -100564, type: "supergroup", title: "Squad" }
          }
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    expect((await storage.getSubscriber("-100564"))?.alertDisabledDates).toEqual([
      "2026-12-17",
      "2026-12-18"
    ]);

    await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-rst",
          from: { id: 1001 },
          data: "day:reset",
          message: {
            message_id: 2,
            chat: { id: -100564, type: "supergroup", title: "Squad" }
          }
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    expect((await storage.getSubscriber("-100564"))?.alertDisabledDates).toEqual([]);
  });

  it("delivers per-user High Alerts to personal Email (Gmail/Brevo/Resend) & WhatsApp ONLY for chosen movies/dates", async () => {
    const extRequests: Array<{ url: string; method: string; body?: string }> = [];
    const extFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      extRequests.push({
        url: String(input),
        method: init?.method ?? "GET",
        body: init?.body ? String(init.body) : undefined
      });
      return new Response(JSON.stringify({ id: "ok" }), { status: 200 });
    });

    const external = new ExternalAlertClient(
      {
        EMAIL_WEBHOOK_URL: "https://script.google.com/macros/s/test/exec",
        EMAIL_WEBHOOK_SECRET: "sec"
      },
      { fetchFn: extFetch }
    );
    expect(external.canSendEmail()).toBe(true);
    expect(external.getEmailProvider()).toBe("gmail_webhook");

    const storage = new InMemoryStorageAdapter();
    await storage.upsertVenues(venues);
    await storage.updateSettings({
      emailAlertsEnabled: true,
      whatsappAlertsEnabled: true
    });

    // User 1: High Alert ONLY for Doomsday on Dec 24 + own email + own WhatsApp
    await storage.upsertSubscriber(
      makeSub({
        chatId: "1001",
        alertEmail: "user1@gmail.com",
        whatsappPhone: "8801711111111",
        whatsappApiKey: "key1",
        highAlertDates: ["2026-12-24"],
        highAlertMovieIds: [doomsdayMovie.id]
      })
    );
    // User 2: Has email set, but NO High Alerts chosen -> Telegram ONLY!
    await storage.upsertSubscriber(
      makeSub({
        chatId: "2002",
        alertEmail: "user2@gmail.com",
        highAlertDates: [],
        highAlertMovieIds: []
      })
    );

    const otherMovie: MovieRecord = {
      ...doomsdayMovie,
      id: "m-other",
      slug: "other-movie",
      titleEn: "Other Movie"
    };
    const apiState = {
      movies: [doomsdayMovie, otherMovie],
      shows: [makeShow({ id: "s-seed", showDate: "2026-12-18" })]
    };
    const client = {
      fetchVenues: vi.fn(async () => venues),
      fetchMovies: vi.fn(async () => apiState.movies),
      fetchShows: vi.fn(async () => apiState.shows),
      fetchScheduleWindow: vi.fn(async () => 2)
    } as unknown as KicholeClient;

    const tgEvents: Array<{ chatId: string; isHigh?: boolean }> = [];
    const telegram = {
      getDefaultChatId: () => "1001",
      sendDetectedEvent: vi.fn(async (ev: DetectedEvent, chatId?: string) => {
        tgEvents.push({ chatId: String(chatId), isHigh: ev.isHighAlert });
      }),
      sendSystemMessage: vi.fn(async () => {})
    };

    // 1. Seed
    await runMonitorCheck({ client, storage, telegram, external, nowUtcMs: NOW_UTC });
    expect(extRequests).toHaveLength(0);

    // 2. Dec 19 Doomsday + Dec 24 Other Movie -> Telegram ONLY for both users (0 emails, 0 WhatsApps)
    apiState.shows.push(
      makeShow({ id: "s-19-doom", movieId: doomsdayMovie.id, showDate: "2026-12-19" }),
      makeShow({ id: "s-24-other", movieId: otherMovie.id, showDate: "2026-12-24" })
    );
    await runMonitorCheck({
      client,
      storage,
      telegram,
      external,
      nowUtcMs: NOW_UTC + 60_000,
      forceRun: true
    });
    expect(tgEvents.length).toBe(4);
    expect(tgEvents.every((e) => !e.isHigh)).toBe(true);
    expect(extRequests).toHaveLength(0);

    // 3. Dec 24 Doomsday opens -> User 1 gets HIGH ALERT on Telegram + Email (user1@gmail.com) + WhatsApp; User 2 gets Telegram ONLY
    tgEvents.length = 0;
    apiState.shows.push(makeShow({ id: "s-24-doom", movieId: doomsdayMovie.id, showDate: "2026-12-24" }));
    await runMonitorCheck({
      client,
      storage,
      telegram,
      external,
      nowUtcMs: NOW_UTC + 120_000,
      forceRun: true
    });
    expect(tgEvents).toEqual([
      { chatId: "1001", isHigh: true },
      { chatId: "2002", isHigh: false }
    ]);
    expect(extRequests).toHaveLength(2);
    expect(extRequests[0]?.url).toBe("https://script.google.com/macros/s/test/exec");
    expect(extRequests[0]?.body).toContain("user1@gmail.com");
    expect(extRequests[0]?.body).toContain("HIGH ALERT");
    expect(extRequests[1]?.url).toContain("8801711111111");

    // 4. Verify matchHighAlertShows edge cases
    expect(
      matchHighAlertShows(
        {
          eventType: "movie_bookable",
          movie: doomsdayMovie,
          shows: [
            makeShow({ id: "a", showDate: "2026-12-19" }),
            makeShow({ id: "b", showDate: "2026-12-24" })
          ]
        },
        makeSub({ highAlertDates: ["2026-12-24"], highAlertMovieIds: [doomsdayMovie.id] }),
        "2026-12-17"
      ).map((s) => s.id)
    ).toEqual(["b"]);

    // 5. Verify formatters include intensity icons and /seats URL
    const sampleEvent: DetectedEvent = {
      dedupeKey: "k-ext",
      eventType: "movie_bookable",
      movie: doomsdayMovie,
      shows: [makeShow({ id: "s-24-doom", showDate: "2026-12-24" })],
      venuesById: { "v-bsc": venues[0]! },
      bookingUrl: "https://starcineplex.com/shows/s-24-doom/seats",
      summary: "summary",
      isHighAlert: true
    };
    const emailOut = formatEmailAlert(sampleEvent);
    expect(emailOut.subject).toContain("HIGH ALERT: Avengers: Doomsday");
    expect(emailOut.html).toContain("https://starcineplex.com/shows/s-24-doom/seats");
    const waOut = formatWhatsAppAlert(sampleEvent);
    expect(waOut).toContain("HIGH ALERT");
    expect(waOut).toContain("🔥 3:00 PM 3D · 15/200");
  });

  it("allows any user to set /myemail, enforces DM-only for /mywhatsapp, and handles High Alert callbacks <= 64 bytes", async () => {
    const storage = new InMemoryStorageAdapter();
    await storage.upsertVenues(venues);
    await storage.upsertMovies([doomsdayMovie]);

    const sentPayloads: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      sentPayloads.push({
        url: String(input),
        body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>
      });
      return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
    });
    const telegram = new TelegramClient({
      botToken: "test-token",
      chatId: "1001",
      fetchFn: mockFetch
    });
    const client = {
      fetchVenues: vi.fn(async () => venues),
      fetchMovies: vi.fn(async () => [doomsdayMovie]),
      fetchShows: vi.fn(async () => []),
      fetchScheduleWindow: vi.fn(async () => 2)
    } as unknown as KicholeClient;

    // 1. /myemail rejected in group for privacy, accepted in DM for any user
    const groupEmailRes = await handleTelegramUpdate({
      update: {
        message: {
          message_id: 1,
          from: { id: 5005 },
          chat: { id: -100999, type: "supergroup", title: "Group" },
          text: "/myemail friend@gmail.com"
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    expect(groupEmailRes.action).toBe("/myemail:group_denied");
    expect((await storage.getSubscriber("-100999"))?.alertEmail).toBeNull();

    await handleTelegramUpdate({
      update: {
        message: {
          message_id: 1,
          from: { id: 5005 },
          chat: { id: 5005, type: "private", first_name: "Friend" },
          text: "/myemail friend@gmail.com"
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    expect((await storage.getSubscriber("5005"))?.alertEmail).toBe("friend@gmail.com");

    // 2. /mywhatsapp rejected in group for privacy, accepted in DM
    await handleTelegramUpdate({
      update: {
        message: {
          message_id: 2,
          from: { id: 5005 },
          chat: { id: -100999, type: "supergroup", title: "Group" },
          text: "/mywhatsapp 8801711111111 secretkey"
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    expect((await storage.getSubscriber("-100999"))?.whatsappPhone).toBeNull();

    await handleTelegramUpdate({
      update: {
        message: {
          message_id: 3,
          from: { id: 5005 },
          chat: { id: 5005, type: "private" },
          text: "/mywhatsapp +8801711111111 secretkey"
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    expect((await storage.getSubscriber("5005"))?.whatsappPhone).toBe("8801711111111");

    // 3. ha:movies -> ham:<id> -> ha:dates -> had:2026-12-24 (all <= 64 bytes)
    sentPayloads.length = 0;
    await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-ham",
          from: { id: 5005 },
          data: `ham:${doomsdayMovie.id}`,
          message: { message_id: 3, chat: { id: 5005, type: "private" } }
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-had",
          from: { id: 5005 },
          data: "had:2026-12-24",
          message: { message_id: 3, chat: { id: 5005, type: "private" } }
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    const sub5005 = await storage.getSubscriber("5005");
    expect(sub5005?.highAlertMovieIds).toEqual([doomsdayMovie.id]);
    expect(sub5005?.highAlertDates).toEqual(["2026-12-24"]);
    const allCbs = sentPayloads
      .flatMap((p) => {
        const rm = p.body.reply_markup as
          | { inline_keyboard: Array<Array<{ callback_data?: string }>> }
          | undefined;
        return rm ? rm.inline_keyboard.flat().map((b) => b.callback_data) : [];
      })
      .filter((x): x is string => Boolean(x));
    expect(allCbs.every((c) => c.length <= 64)).toBe(true);
  });

  it("rejects HTTP 200 Forbidden or HTML error pages from Gmail Apps Script webhook", async () => {
    const forbiddenClient = new ExternalAlertClient(
      {
        EMAIL_WEBHOOK_URL: "https://script.google.com/macros/s/test/exec",
        EMAIL_WEBHOOK_SECRET: "wrong"
      },
      {
        fetchFn: vi.fn(async () => new Response("Forbidden", { status: 200 }))
      }
    );
    await expect(forbiddenClient.sendTestEmail("a@b.com")).rejects.toThrow(
      "Forbidden"
    );

    const htmlErrClient = new ExternalAlertClient(
      {
        EMAIL_WEBHOOK_URL: "https://script.google.com/macros/s/test/exec",
        EMAIL_WEBHOOK_SECRET: "sec"
      },
      {
        fetchFn: vi.fn(
          async () => new Response("<!DOCTYPE html><html>Error</html>", { status: 200 })
        )
      }
    );
    await expect(htmlErrClient.sendTestEmail("a@b.com")).rejects.toThrow(
      "HTML error page"
    );
  });

  it("validates ntfy topics, formats ASCII-safe urgent ntfy headers, handles /myntfy DM-only, and dispatches ntfy on High Alerts", async () => {
    expect(isValidNtfyTopic("cineplex-safin-8392")).toBe("cineplex-safin-8392");
    expect(isValidNtfyTopic("https://ntfy.sh/cineplex_topic_99/")).toBe("cineplex_topic_99");
    expect(isValidNtfyTopic("ab")).toBeNull();
    expect(isValidNtfyTopic("has space")).toBeNull();

    const unicodeMovie: MovieRecord = {
      ...doomsdayMovie,
      titleEn: "Avengers: Doomsday — ★"
    };
    const ntfyPayload = formatNtfyAlert({
      dedupeKey: "k-ntfy",
      eventType: "movie_bookable",
      movie: unicodeMovie,
      shows: [makeShow({ id: "s-24", showDate: "2026-12-24" })],
      venuesById: { "v-bsc": venues[0]! },
      bookingUrl: "https://starcineplex.com/shows/s-24/seats",
      summary: "summary",
      isHighAlert: true
    });
    expect(ntfyPayload.priority).toBe("urgent");
    expect(/^[\x20-\x7E]+$/.test(ntfyPayload.title)).toBe(true);
    expect(ntfyPayload.title).toContain("URGENT:");
    expect("clickUrl" in ntfyPayload).toBe(false);
    expect("actions" in ntfyPayload).toBe(false);
    expect(ntfyPayload.body).not.toContain("http");
    expect(ntfyPayload.body).toContain("Thu 24/12 tickets are LIVE now!");
    expect(ntfyPayload.body).toContain("BSC");
    expect(ntfyPayload.body).toContain("Book soon");

    const ntfyRequests: Array<{ url: string; headers?: HeadersInit; body?: string }> = [];
    const extFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      ntfyRequests.push({
        url: String(input),
        headers: init?.headers,
        body: init?.body ? String(init.body) : undefined
      });
      return new Response("ok", { status: 200 });
    });
    const external = new ExternalAlertClient({}, { fetchFn: extFetch });

    const storage = new InMemoryStorageAdapter();
    await storage.upsertVenues(venues);
    await storage.upsertMovies([doomsdayMovie]);

    const mockFetch = vi.fn(async () => new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 }));
    const telegram = new TelegramClient({
      botToken: "test-token",
      chatId: "1001",
      fetchFn: mockFetch
    });
    const client = {
      fetchVenues: vi.fn(async () => venues),
      fetchMovies: vi.fn(async () => [doomsdayMovie]),
      fetchShows: vi.fn(async () => []),
      fetchScheduleWindow: vi.fn(async () => 2)
    } as unknown as KicholeClient;

    await handleTelegramUpdate({
      update: {
        message: {
          message_id: 1,
          from: { id: 5005 },
          chat: { id: -100999, type: "supergroup", title: "Group" },
          text: "/myntfy cineplex-safin-8392"
        }
      },
      storage,
      telegram,
      client,
      external,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    expect((await storage.getSubscriber("-100999"))?.ntfyTopic).toBeNull();

    await handleTelegramUpdate({
      update: {
        message: {
          message_id: 2,
          from: { id: 5005 },
          chat: { id: 5005, type: "private" },
          text: "/myntfy https://ntfy.sh/cineplex-safin-8392"
        }
      },
      storage,
      telegram,
      client,
      external,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    expect((await storage.getSubscriber("5005"))?.ntfyTopic).toBe("cineplex-safin-8392");

    await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-ntfy",
          from: { id: 5005 },
          data: "ha:test:ntfy",
          message: { message_id: 2, chat: { id: 5005, type: "private" } }
        }
      },
      storage,
      telegram,
      client,
      external,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    expect(ntfyRequests).toHaveLength(1);
    expect(ntfyRequests[0]?.url).toBe("https://ntfy.sh/cineplex-safin-8392");

    ntfyRequests.length = 0;
    await storage.updateSubscriber("5005", {
      highAlertDates: ["2026-12-24"],
      highAlertMovieIds: [doomsdayMovie.id]
    });
    const showsState = [makeShow({ id: "s-19", showDate: "2026-12-19" })];
    const monClient = {
      fetchVenues: vi.fn(async () => venues),
      fetchMovies: vi.fn(async () => [doomsdayMovie]),
      fetchShows: vi.fn(async () => showsState),
      fetchScheduleWindow: vi.fn(async () => 2)
    } as unknown as KicholeClient;
    const monTg = {
      getDefaultChatId: () => "1001",
      sendDetectedEvent: vi.fn(async () => {}),
      sendSystemMessage: vi.fn(async () => {})
    };

    await runMonitorCheck({ client: monClient, storage, telegram: monTg, external, nowUtcMs: NOW_UTC });
    expect(ntfyRequests).toHaveLength(0);

    showsState.push(makeShow({ id: "s-24", showDate: "2026-12-24" }));
    await runMonitorCheck({
      client: monClient,
      storage,
      telegram: monTg,
      external,
      nowUtcMs: NOW_UTC + 60_000,
      forceRun: true
    });
    expect(ntfyRequests).toHaveLength(1);
    expect(ntfyRequests[0]?.url).toBe("https://ntfy.sh/cineplex-safin-8392");
  });

  it("displays 4-tier seat intensity icons, seat counts, sold-out upcoming shows, and removes 🎯 everywhere", () => {
    const plentyShow = makeShow({ id: "s-plenty", showTime: "10:30", availableSeats: 180, totalSeats: 200 });
    const fillingShow = makeShow({ id: "s-filling", showTime: "13:30", availableSeats: 80, totalSeats: 200 });
    const lowShow = makeShow({ id: "s-low", showTime: "16:30", availableSeats: 18, totalSeats: 200 });
    const soldOutShow = makeShow({
      id: "s-sold",
      showTime: "19:30",
      availableSeats: 0,
      totalSeats: 200,
      isBookable: false
    });
    const pastSoldOut = makeShow({
      id: "s-past",
      showDate: "2026-12-17",
      showTime: "11:00",
      availableSeats: 0,
      totalSeats: 200,
      isBookable: false
    });

    expect(getSeatIntensity(plentyShow)).toBe("plenty");
    expect(getSeatIntensityIcon("plenty")).toBe("🟢");
    expect(formatSeatCountLabel(plentyShow)).toBe("180/200");

    expect(getSeatIntensity(fillingShow)).toBe("filling");
    expect(getSeatIntensityIcon("filling")).toBe("🟡");
    expect(formatSeatCountLabel(fillingShow)).toBe("80/200");

    expect(getSeatIntensity(lowShow)).toBe("low");
    expect(getSeatIntensityIcon("low")).toBe("🔥");
    expect(formatSeatCountLabel(lowShow)).toBe("18/200");

    expect(getSeatIntensity(soldOutShow)).toBe("sold_out");
    expect(getSeatIntensityIcon("sold_out")).toBe("🔴");
    expect(formatSeatCountLabel(soldOutShow)).toBe("Sold out");

    expect(
      formatIntensitySummary([plentyShow, fillingShow, lowShow, soldOutShow])
    ).toBe("🟢 1 · 🟡 1 · 🔥 1 · 🔴 1");

    const view = formatMovieShowtimesMessage({
      movie: doomsdayMovie,
      shows: [plentyShow, fillingShow, lowShow, soldOutShow, pastSoldOut],
      venues,
      preferredBranchIds: [],
      selectedDate: "2026-12-24",
      nowUtcMs: NOW_UTC
    });
    expect(view.text).toContain("📊 🟢 1 · 🟡 1 · 🔥 1 · 🔴 1");
    expect(view.text).toContain("🟢 <a href=\"https://starcineplex.com/shows/s-plenty/seats\">10:30 AM</a> 3D · 180/200");
    expect(view.text).toContain("🟡 <a href=\"https://starcineplex.com/shows/s-filling/seats\">1:30 PM</a> 3D · 80/200");
    expect(view.text).toContain("🔥 <a href=\"https://starcineplex.com/shows/s-low/seats\">4:30 PM</a> 3D · 18/200");
    expect(view.text).toContain("🔴 <a href=\"https://starcineplex.com/shows/s-sold/seats\">7:30 PM</a> 3D · Sold out");
    expect(view.text).not.toContain("11:00 AM");
    expect(view.text).not.toContain("🎯");

    const watchPicker = formatShowWatchPickerMessage({
      movie: doomsdayMovie,
      shows: [lowShow, soldOutShow],
      venues,
      subscriber: makeSub(),
      selectedDate: "2026-12-24",
      watchedShowIds: new Set(),
      nowUtcMs: NOW_UTC
    });
    const wpTexts = watchPicker.inlineKeyboard.flat().map((b) => b.text);
    expect(wpTexts.some((t) => t.includes("🔴") && t.includes("Sold out"))).toBe(true);

    const settingsHub = formatSettingsHubMessage({
      subscriber: makeSub(),
      venues,
      settings: {
        enabled: true,
        intervalMinutes: 1,
        preferredBranchIds: [],
        preferredSeatCount: 2,
        notifyComingSoon: true,
        notifyNewShowtime: true,
        notifyReopened: true,
        isSeeded: true,
        lastSuccessfulCheckAt: NOW_ISO,
        lastDetectedUpdateAt: null,
        lastVenuesSyncAt: NOW_ISO,
        visibilityHorizonDays: 2,
        consecutiveErrors: 0,
        externalAlertDates: ["2026-12-24"],
        emailAlertsEnabled: true,
        whatsappAlertsEnabled: true,
        ntfyAlertsEnabled: true
      },
      isOwner: true,
      nowUtcMs: NOW_UTC
    });
    expect(settingsHub.text).not.toContain("Middle Seats");
    expect(
      settingsHub.inlineKeyboard.flat().some((b) => b.callback_data === "nav:highalerts")
    ).toBe(true);
  });

  it("redirects group users to private DM for Email/ntfy setup & test and handles /start deep links in DM", async () => {
    const storage = new InMemoryStorageAdapter();
    await storage.upsertVenues(venues);
    await storage.upsertMovies([doomsdayMovie]);

    const sentPayloads: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      sentPayloads.push({
        url: String(input),
        body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>
      });
      return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
    });
    const telegram = new TelegramClient({
      botToken: "test-token",
      chatId: "1001",
      fetchFn: mockFetch
    });
    const client = {
      fetchVenues: vi.fn(async () => venues),
      fetchMovies: vi.fn(async () => [doomsdayMovie]),
      fetchShows: vi.fn(async () => []),
      fetchScheduleWindow: vi.fn(async () => 2)
    } as unknown as KicholeClient;

    const sendTestEmail = vi.fn(async () => {});
    const sendTestNtfy = vi.fn(async () => {});
    const external = {
      isEmailConfigured: () => true,
      canSendEmail: () => true,
      getEmailProvider: () => null,
      getDefaultEmailTo: () => "owner@gmail.com",
      isWhatsAppConfigured: () => false,
      getDefaultWhatsApp: () => null,
      getDefaultNtfyTopic: () => "owner-secret-topic",
      sendTestEmail,
      sendTestNtfy,
      sendTestWhatsApp: vi.fn(async () => {}),
      sendEmailEvent: vi.fn(async () => {}),
      sendWhatsAppEvent: vi.fn(async () => {}),
      sendNtfyEvent: vi.fn(async () => {})
    };

    // 1. /highalerts in supergroup shows Email + ntfy setup instructions and DM deep-link URL buttons (no ha:test:*)
    await handleTelegramUpdate({
      update: {
        message: {
          message_id: 10,
          from: { id: 5005 },
          chat: { id: -100888, type: "supergroup", title: "Movie Squad" },
          text: "/highalerts"
        }
      },
      storage,
      telegram,
      client,
      external,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    const groupHubPayload = sentPayloads[sentPayloads.length - 1]!.body;
    expect(String(groupHubPayload.text)).toContain("Email Setup");
    expect(String(groupHubPayload.text)).toContain("ntfy Alarm Setup");
    const groupHubButtons = (
      groupHubPayload.reply_markup as {
        inline_keyboard: Array<Array<{ text: string; url?: string; callback_data?: string }>>;
      }
    ).inline_keyboard.flat();
    expect(
      groupHubButtons.some(
        (b) => b.url === "https://t.me/MoviePagluu_bot?start=setup_email"
      )
    ).toBe(true);
    expect(
      groupHubButtons.some(
        (b) => b.url === "https://t.me/MoviePagluu_bot?start=setup_ntfy"
      )
    ).toBe(true);
    expect(
      groupHubButtons.some(
        (b) => b.url === "https://t.me/MoviePagluu_bot?start=highalerts"
      )
    ).toBe(true);
    expect(groupHubButtons.some((b) => b.callback_data?.startsWith("ha:test:"))).toBe(false);

    // 2. Legacy ha:test:email & ha:test:ntfy callbacks in supergroup redirect to DM via answerCallbackQuery url
    const emailCbRes = await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-email-grp",
          from: { id: 1001 },
          data: "ha:test:email",
          message: {
            message_id: 10,
            chat: { id: -100888, type: "supergroup", title: "Movie Squad" }
          }
        }
      },
      storage,
      telegram,
      client,
      external,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    expect(emailCbRes.action).toBe("ha:test:email:group_redirect");
    expect(sendTestEmail).not.toHaveBeenCalled();
    expect(sentPayloads[sentPayloads.length - 1]!.url).toContain("answerCallbackQuery");
    expect(sentPayloads[sentPayloads.length - 1]!.body.url).toBe(
      "https://t.me/MoviePagluu_bot?start=setup_email"
    );

    const ntfyCbRes = await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-ntfy-grp",
          from: { id: 5005 },
          data: "ha:test:ntfy",
          message: {
            message_id: 10,
            chat: { id: -100888, type: "supergroup", title: "Movie Squad" }
          }
        }
      },
      storage,
      telegram,
      client,
      external,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    expect(ntfyCbRes.action).toBe("ha:test:ntfy:group_redirect");
    expect(sendTestNtfy).not.toHaveBeenCalled();
    expect(sentPayloads[sentPayloads.length - 1]!.body.url).toBe(
      "https://t.me/MoviePagluu_bot?start=setup_ntfy"
    );

    // 3. /myemail and /myntfy (even without args) in supergroup redirect to private DM with deep-link buttons
    const myEmailNoArgs = await handleTelegramUpdate({
      update: {
        message: {
          message_id: 11,
          from: { id: 5005 },
          chat: { id: -100888, type: "supergroup", title: "Movie Squad" },
          text: "/myemail"
        }
      },
      storage,
      telegram,
      client,
      external,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    expect(myEmailNoArgs.action).toBe("/myemail:group_denied");
    const emailDeniedButtons = (
      sentPayloads[sentPayloads.length - 1]!.body.reply_markup as {
        inline_keyboard: Array<Array<{ url?: string }>>;
      }
    ).inline_keyboard.flat();
    expect(emailDeniedButtons[0]?.url).toBe(
      "https://t.me/MoviePagluu_bot?start=setup_email"
    );

    const myNtfyNoArgs = await handleTelegramUpdate({
      update: {
        message: {
          message_id: 12,
          from: { id: 5005 },
          chat: { id: -100888, type: "supergroup", title: "Movie Squad" },
          text: "/myntfy"
        }
      },
      storage,
      telegram,
      client,
      external,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    expect(myNtfyNoArgs.action).toBe("/myntfy:group_denied");
    const ntfyDeniedButtons = (
      sentPayloads[sentPayloads.length - 1]!.body.reply_markup as {
        inline_keyboard: Array<Array<{ url?: string }>>;
      }
    ).inline_keyboard.flat();
    expect(ntfyDeniedButtons[0]?.url).toBe(
      "https://t.me/MoviePagluu_bot?start=setup_ntfy"
    );

    // 4. Deep-link /start payloads in private DM open the setup guides and personal hub
    const startEmailRes = await handleTelegramUpdate({
      update: {
        message: {
          message_id: 13,
          from: { id: 5005 },
          chat: { id: 5005, type: "private", first_name: "Friend" },
          text: "/start setup_email"
        }
      },
      storage,
      telegram,
      client,
      external,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    expect(startEmailRes.action).toBe("/start:setup_email");
    expect(String(sentPayloads[sentPayloads.length - 1]!.body.text)).toContain(
      "/myemail yourname@gmail.com"
    );

    const startNtfyRes = await handleTelegramUpdate({
      update: {
        message: {
          message_id: 14,
          from: { id: 5005 },
          chat: { id: 5005, type: "private", first_name: "Friend" },
          text: "/start setup_ntfy"
        }
      },
      storage,
      telegram,
      client,
      external,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    expect(startNtfyRes.action).toBe("/start:setup_ntfy");
    expect(String(sentPayloads[sentPayloads.length - 1]!.body.text)).toContain(
      "/myntfy cineplex-yourname-4821"
    );

    const startHubRes = await handleTelegramUpdate({
      update: {
        message: {
          message_id: 15,
          from: { id: 5005 },
          chat: { id: 5005, type: "private", first_name: "Friend" },
          text: "/start highalerts"
        }
      },
      storage,
      telegram,
      client,
      external,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    expect(startHubRes.action).toBe("/start:highalerts");
    expect(String(sentPayloads[sentPayloads.length - 1]!.body.text)).toContain(
      "High Alerts (Email &amp; ntfy Alarm)"
    );
  });

  it("filters Email & ntfy High Alerts by chosen branch(es) alongside movie & date and supports ha:branches/hab:* callbacks", async () => {
    const storage = new InMemoryStorageAdapter();
    await storage.upsertVenues(venues);
    await storage.upsertMovies([doomsdayMovie]);

    const sub = makeSub({
      chatId: "6006",
      preferredBranchIds: ["v-bsc", "v-sks"],
      alertEmail: "branchfan@gmail.com",
      ntfyTopic: "cineplex-branchfan-1111",
      highAlertMovieIds: [doomsdayMovie.id],
      highAlertDates: ["2026-12-24"],
      highAlertBranchIds: ["v-bsc"]
    });

    const bscShow24 = makeShow({ id: "s-bsc-24", venueId: "v-bsc", showDate: "2026-12-24" });
    const sksShow24 = makeShow({ id: "s-sks-24", venueId: "v-sks", showDate: "2026-12-24" });
    const bscShow25 = makeShow({ id: "s-bsc-25", venueId: "v-bsc", showDate: "2026-12-25" });

    // 1. matchHighAlertShows returns ONLY v-bsc on 2026-12-24 for Doomsday
    const matched = matchHighAlertShows(
      {
        eventType: "movie_bookable",
        movie: doomsdayMovie,
        shows: [bscShow24, sksShow24, bscShow25]
      },
      sub,
      "2026-12-18"
    );
    expect(matched.map((s) => s.id)).toEqual(["s-bsc-24"]);

    // Returns empty if only v-sks opens on 2026-12-24
    const matchedOtherBranch = matchHighAlertShows(
      {
        eventType: "movie_bookable",
        movie: doomsdayMovie,
        shows: [sksShow24]
      },
      sub,
      "2026-12-18"
    );
    expect(matchedOtherBranch).toEqual([]);

    // 2. End-to-end runMonitorCheck: SKS-only opening does NOT fire Email/ntfy; BSC opening fires both for BSC only
    await storage.upsertSubscriber(sub);
    await storage.updateSettings({
      isSeeded: true,
      emailAlertsEnabled: true,
      ntfyAlertsEnabled: true,
      lastVenuesSyncAt: NOW_ISO
    });

    const telegramCalls: string[] = [];
    const emailCalls: Array<{ to?: string; showIds: string[] }> = [];
    const ntfyCalls: Array<{ topic?: string; showIds: string[] }> = [];
    const fakeExternal = {
      isEmailConfigured: () => true,
      canSendEmail: () => true,
      getEmailProvider: () => null,
      isWhatsAppConfigured: () => false,
      getDefaultEmailTo: () => null,
      getDefaultWhatsApp: () => null,
      getDefaultNtfyTopic: () => null,
      sendEmailEvent: vi.fn(async (ev: { shows: Array<{ id: string }> }, toEmail?: string) => {
        emailCalls.push({ to: toEmail, showIds: ev.shows.map((s) => s.id) });
      }),
      sendWhatsAppEvent: vi.fn(async () => {}),
      sendNtfyEvent: vi.fn(async (ev: { shows: Array<{ id: string }> }, topic?: string) => {
        ntfyCalls.push({ topic, showIds: ev.shows.map((s) => s.id) });
      }),
      sendTestEmail: vi.fn(async () => {}),
      sendTestWhatsApp: vi.fn(async () => {}),
      sendTestNtfy: vi.fn(async () => {})
    };

    const sksOnlyClient = {
      fetchVenues: vi.fn(async () => venues),
      fetchMovies: vi.fn(async () => [doomsdayMovie]),
      fetchShows: vi.fn(async () => [sksShow24]),
      fetchScheduleWindow: vi.fn(async () => 2)
    } as unknown as KicholeClient;

    await runMonitorCheck({
      storage,
      client: sksOnlyClient,
      telegram: {
        getDefaultChatId: () => "1001",
        sendDetectedEvent: async (ev) => {
          telegramCalls.push(ev.movie.id);
        },
        sendSystemMessage: async () => {}
      },
      external: fakeExternal,
      nowUtcMs: NOW_UTC,
      forceRun: true
    });
    expect(telegramCalls.length).toBeGreaterThanOrEqual(1);
    expect(emailCalls.length).toBe(0);
    expect(ntfyCalls.length).toBe(0);

    const bscAddedClient = {
      fetchVenues: vi.fn(async () => venues),
      fetchMovies: vi.fn(async () => [doomsdayMovie]),
      fetchShows: vi.fn(async () => [sksShow24, bscShow24]),
      fetchScheduleWindow: vi.fn(async () => 2)
    } as unknown as KicholeClient;

    await runMonitorCheck({
      storage,
      client: bscAddedClient,
      telegram: {
        getDefaultChatId: () => "1001",
        sendDetectedEvent: async (ev) => {
          telegramCalls.push(ev.movie.id);
        },
        sendSystemMessage: async () => {}
      },
      external: fakeExternal,
      nowUtcMs: NOW_UTC + 60_000,
      forceRun: true
    });
    expect(emailCalls).toEqual([{ to: "branchfan@gmail.com", showIds: ["s-bsc-24"] }]);
    expect(ntfyCalls).toEqual([{ topic: "cineplex-branchfan-1111", showIds: ["s-bsc-24"] }]);

    // 3. Telegram callback test for ha:branches, hab:<id>, hab:all, and ha:clear
    const sentPayloads: Array<{ url: string; body: Record<string, unknown> }> = [];
    const telegram = new TelegramClient({
      botToken: "test-token",
      chatId: "1001",
      fetchFn: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        sentPayloads.push({
          url: String(input),
          body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>
        });
        return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
      })
    });

    await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-ha-branches",
          from: { id: 6006 },
          data: "ha:branches",
          message: { message_id: 20, chat: { id: 6006, type: "private" } }
        }
      },
      storage,
      telegram,
      client: bscAddedClient,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    const pickerMarkup = sentPayloads[sentPayloads.length - 1]!.body.reply_markup as {
      inline_keyboard: Array<Array<{ callback_data?: string }>>;
    };
    const branchCbDatas = pickerMarkup.inline_keyboard
      .flat()
      .map((b) => b.callback_data)
      .filter((d): d is string => Boolean(d));
    expect(branchCbDatas.every((d) => Buffer.byteLength(d, "utf8") <= 64)).toBe(true);
    expect(branchCbDatas).toContain("hab:v-sks");

    // Toggle v-sks on
    await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-hab-sks",
          from: { id: 6006 },
          data: "hab:v-sks",
          message: { message_id: 20, chat: { id: 6006, type: "private" } }
        }
      },
      storage,
      telegram,
      client: bscAddedClient,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    expect((await storage.getSubscriber("6006"))?.highAlertBranchIds).toEqual([
      "v-bsc",
      "v-sks"
    ]);

    // Check hub shows BSC, SKS
    await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-nav-ha",
          from: { id: 6006 },
          data: "nav:highalerts",
          message: { message_id: 20, chat: { id: 6006, type: "private" } }
        }
      },
      storage,
      telegram,
      client: bscAddedClient,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    expect(String(sentPayloads[sentPayloads.length - 1]!.body.text)).toContain("BSC, SKS");

    // hab:all clears highAlertBranchIds
    await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-hab-all",
          from: { id: 6006 },
          data: "hab:all",
          message: { message_id: 20, chat: { id: 6006, type: "private" } }
        }
      },
      storage,
      telegram,
      client: bscAddedClient,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    expect((await storage.getSubscriber("6006"))?.highAlertBranchIds).toEqual([]);

    // Re-add branch then ha:clear clears movies, dates, and branches
    await storage.updateSubscriber("6006", { highAlertBranchIds: ["v-bsc"] });
    await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-ha-clear",
          from: { id: 6006 },
          data: "ha:clear",
          message: { message_id: 20, chat: { id: 6006, type: "private" } }
        }
      },
      storage,
      telegram,
      client: bscAddedClient,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    const clearedSub = await storage.getSubscriber("6006");
    expect(clearedSub?.highAlertMovieIds).toEqual([]);
    expect(clearedSub?.highAlertDates).toEqual([]);
    expect(clearedSub?.highAlertBranchIds).toEqual([]);
  });
});
