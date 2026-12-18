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
  formatWhatsAppAlert
} from "../src/core/external-alerts.js";
import {
  describeAlertDayFilter,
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
    expect(formatted.inlineKeyboard[0]).toHaveLength(2);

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

  it("delivers free Email (Resend/Gmail/Brevo) and CallMeBot WhatsApp ONLY for selected externalAlertDates with dedupe", async () => {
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
        ALERT_EMAIL_TO: "safin@example.com",
        RESEND_API_KEY: "re_test_123",
        CALLMEBOT_PHONE: "8801700000000",
        CALLMEBOT_APIKEY: "123456"
      },
      { fetchFn: extFetch }
    );
    expect(external.isEmailConfigured()).toBe(true);
    expect(external.getEmailProvider()).toBe("resend");
    expect(external.isWhatsAppConfigured()).toBe(true);

    const storage = new InMemoryStorageAdapter();
    await storage.upsertVenues(venues);
    await storage.updateSettings({
      externalAlertDates: ["2026-12-24"],
      emailAlertsEnabled: true,
      whatsappAlertsEnabled: true
    });
    await storage.upsertSubscriber(
      makeSub({
        chatId: "1001",
        alertAllowedDates: ["2026-12-24"]
      })
    );

    const apiState = {
      movies: [doomsdayMovie],
      shows: [makeShow({ id: "s-seed", showDate: "2026-12-18" })]
    };
    const client = {
      fetchVenues: vi.fn(async () => venues),
      fetchMovies: vi.fn(async () => apiState.movies),
      fetchShows: vi.fn(async () => apiState.shows),
      fetchScheduleWindow: vi.fn(async () => 2)
    } as unknown as KicholeClient;

    const tgEvents: DetectedEvent[] = [];
    const telegram = {
      getDefaultChatId: () => "1001",
      sendDetectedEvent: vi.fn(async (ev: DetectedEvent) => {
        tgEvents.push(ev);
      }),
      sendSystemMessage: vi.fn(async () => {})
    };

    // 1. Seed
    await runMonitorCheck({ client, storage, telegram, external, nowUtcMs: NOW_UTC });
    expect(extRequests).toHaveLength(0);

    // 2. Dec 19 show opens -> filtered out by Telegram alertAllowedDates AND not in externalAlertDates -> 0 alerts
    apiState.shows.push(makeShow({ id: "s-19", showDate: "2026-12-19" }));
    await runMonitorCheck({
      client,
      storage,
      telegram,
      external,
      nowUtcMs: NOW_UTC + 60_000,
      forceRun: true
    });
    expect(tgEvents).toHaveLength(0);
    expect(extRequests).toHaveLength(0);

    // 3. Dec 24 show opens -> fires Telegram + Email (Resend) + WhatsApp (CallMeBot)
    apiState.shows.push(makeShow({ id: "s-24", showDate: "2026-12-24" }));
    await runMonitorCheck({
      client,
      storage,
      telegram,
      external,
      nowUtcMs: NOW_UTC + 120_000,
      forceRun: true
    });
    expect(tgEvents).toHaveLength(1);
    expect(extRequests).toHaveLength(2);
    expect(extRequests[0]?.url).toBe("https://api.resend.com/emails");
    expect(extRequests[1]?.url).toContain("https://api.callmebot.com/whatsapp.php");
    expect(extRequests[1]?.url).toContain("8801700000000");

    // 4. Repeat check -> deduped, no duplicate external requests
    await runMonitorCheck({
      client,
      storage,
      telegram,
      external,
      nowUtcMs: NOW_UTC + 180_000,
      forceRun: true
    });
    expect(extRequests).toHaveLength(2);

    // 5. Verify formatters include intensity icons and /seats URL
    const sampleEvent: DetectedEvent = {
      dedupeKey: "k-ext",
      eventType: "movie_bookable",
      movie: doomsdayMovie,
      shows: [makeShow({ id: "s-24", showDate: "2026-12-24" })],
      venuesById: { "v-bsc": venues[0]! },
      bookingUrl: "https://starcineplex.com/shows/s-24/seats",
      summary: "summary"
    };
    const emailOut = formatEmailAlert(sampleEvent);
    expect(emailOut.subject).toContain("Avengers: Doomsday");
    expect(emailOut.html).toContain("https://starcineplex.com/shows/s-24/seats");
    const waOut = formatWhatsAppAlert(sampleEvent);
    expect(waOut).toContain("🔥 3:00 PM 3D · 15/200");
    expect(waOut).toContain("https://starcineplex.com/shows/s-24/seats");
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
        whatsappAlertsEnabled: true
      },
      isOwner: true,
      nowUtcMs: NOW_UTC
    });
    expect(settingsHub.text).not.toContain("Middle Seats");
    expect(
      settingsHub.inlineKeyboard.flat().some((b) => b.callback_data === "nav:extalerts")
    ).toBe(true);
  });
});
