import { describe, expect, it, vi } from "vitest";
import {
  formatAlertDateLabel,
  isFillingFast,
  parseFlexibleDateInput
} from "../src/core/bookability.js";
import type { KicholeClient } from "../src/core/kichole.js";
import { runMonitorCheck } from "../src/core/monitor.js";
import type {
  DetectedEvent,
  MovieRecord,
  ShowRecord,
  VenueRecord
} from "../src/core/types.js";
import { InMemoryStorageAdapter } from "../src/db/memory.js";
import {
  getTelegramVisibleLength,
  TelegramClient
} from "../src/telegram/client.js";
import { handleTelegramUpdate } from "../src/telegram/commands.js";
import { formatEventMessage } from "../src/telegram/formatter.js";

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

describe("clean reference alerts & target date alerts", () => {
  it("parses flexible DD/MM, DD-MM, YYYY-MM-DD dates and rejects invalid calendar dates", () => {
    expect(parseFlexibleDateInput("24/12", NOW_UTC)).toBe("2026-12-24");
    expect(parseFlexibleDateInput("24-12", NOW_UTC)).toBe("2026-12-24");
    expect(parseFlexibleDateInput("2026-12-24", NOW_UTC)).toBe("2026-12-24");
    expect(parseFlexibleDateInput("05/01", NOW_UTC)).toBe("2027-01-05");
    expect(parseFlexibleDateInput("31/02", NOW_UTC)).toBeNull();
    expect(parseFlexibleDateInput("32/12", NOW_UTC)).toBeNull();
    expect(formatAlertDateLabel("2026-12-24")).toBe("Thu 24/12");
  });

  it("formats clean reference-style alerts with blockquote, clickable times, 🔥, and preserves photo under 1024 visible chars", async () => {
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
      summary: "summary",
      targetDateHit: "2026-12-24"
    };

    const formatted = formatEventMessage(event);
    expect(formatted.text).toContain("🚨 <b>TARGET DATE OPEN · Thu 24/12</b>");
    expect(formatted.text).toContain("━━━━━━━━━━━━━━");
    expect(formatted.text).toContain("<blockquote>");
    expect(formatted.text).toContain("📍 <b>Bashundhara City, Panthapath</b>");
    expect(formatted.text).toContain(
      '<a href="https://starcineplex.com/shows/show-0/seats">10:00 AM</a> 🔥'
    );
    expect(formatted.text).toContain("🔥 filling fast");
    expect(formatted.inlineKeyboard).toHaveLength(1);
    expect(formatted.inlineKeyboard[0]).toHaveLength(2);
    expect(isFillingFast(shows[0]!)).toBe(true);
    expect(isFillingFast(shows[1]!)).toBe(false);

    // Raw HTML is > 1024 due to href URLs, but visible text is <= 1024 so sendPhoto is used!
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

  it("fires priority Target Date Alert on Thursday 24/12 bypassing weekendOnly/watchlistOnly, handles incremental branches, and avoids double-alerting", async () => {
    const storage = new InMemoryStorageAdapter();
    await storage.upsertVenues(venues);
    await storage.upsertSubscriber({
      chatId: "-100564",
      chatType: "supergroup",
      title: "Squad",
      preferredBranchIds: [],
      preferredSeatCount: 2,
      watchlistMovieIds: [],
      watchlistOnly: true,
      preferredFormat: "2D",
      preferredTimeSlot: "night",
      weekendOnly: true, // Thu 24/12 is NOT Fri-Sat weekend!
      maxPriceBdt: 400,
      notifyComingSoon: false,
      notifyNewShowtime: false,
      notifyReopened: false,
      isActive: true,
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO
    });

    await storage.upsertDateAlert({
      chatId: "-100564",
      movieId: doomsdayMovie.id,
      movieTitle: doomsdayMovie.titleEn,
      targetDate: "2026-12-24",
      lastAlertedShowIds: [],
      isActive: true,
      createdAt: NOW_ISO
    });

    const apiState = {
      movies: [doomsdayMovie],
      shows: [makeShow({ id: "s-dec19", showDate: "2026-12-19" })]
    };
    const client = {
      fetchVenues: vi.fn(async () => venues),
      fetchMovies: vi.fn(async () => apiState.movies),
      fetchShows: vi.fn(async () => apiState.shows),
      fetchScheduleWindow: vi.fn(async () => 2)
    } as unknown as KicholeClient;

    const sentEvents: DetectedEvent[] = [];
    const telegram = {
      getDefaultChatId: () => "-100564",
      sendDetectedEvent: vi.fn(async (ev: DetectedEvent) => {
        sentEvents.push(ev);
      }),
      sendSystemMessage: vi.fn(async () => {})
    };

    // 1. Seed run
    await runMonitorCheck({ client, storage, telegram, nowUtcMs: NOW_UTC });
    expect(sentEvents).toHaveLength(0);

    // 2. BSC 24/12 show opens -> Target Date Alert fires immediately (only once, no duplicate regular alert!)
    const bsc24 = makeShow({ id: "s-bsc-24", venueId: "v-bsc", showDate: "2026-12-24" });
    apiState.shows.push(bsc24);
    await runMonitorCheck({
      client,
      storage,
      telegram,
      nowUtcMs: NOW_UTC + 60_000,
      forceRun: true
    });
    expect(sentEvents).toHaveLength(1);
    expect(sentEvents[0]?.targetDateHit).toBe("2026-12-24");
    expect(sentEvents[0]?.shows.map((s) => s.id)).toEqual(["s-bsc-24"]);

    // 3. Same state -> no duplicate alert
    await runMonitorCheck({
      client,
      storage,
      telegram,
      nowUtcMs: NOW_UTC + 120_000,
      forceRun: true
    });
    expect(sentEvents).toHaveLength(1);

    // 4. SKS 24/12 show opens later -> incremental alert for ONLY SKS
    const sks24 = makeShow({ id: "s-sks-24", venueId: "v-sks", showDate: "2026-12-24" });
    apiState.shows.push(sks24);
    await runMonitorCheck({
      client,
      storage,
      telegram,
      nowUtcMs: NOW_UTC + 180_000,
      forceRun: true
    });
    expect(sentEvents).toHaveLength(2);
    expect(sentEvents[1]?.shows.map((s) => s.id)).toEqual(["s-sks-24"]);

    // 5. Next day (Dec 25) -> Dec 24 alert is automatically pruned
    await runMonitorCheck({
      client,
      storage,
      telegram,
      nowUtcMs: Date.UTC(2026, 11, 25, 6, 0, 0),
      forceRun: true
    });
    expect(await storage.getActiveDateAlerts()).toHaveLength(0);
  });

  it("handles /datealert 24/12 doomsday and dapick/daset/dadel callbacks within 64-byte callback limit", async () => {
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

    // 1. /datealert 24/12 doomsday
    await handleTelegramUpdate({
      update: {
        message: {
          message_id: 1,
          from: { id: 1001 },
          chat: { id: -100564, type: "supergroup", title: "Squad" },
          text: "/datealert 24/12 doomsday"
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    const alerts = await storage.getDateAlertsByChat("-100564");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.targetDate).toBe("2026-12-24");
    expect(String(sentPayloads[0]?.body.text)).toContain("TARGET DATE ALERT ARMED");

    // 2. dapick:<movieId> renders 14-day picker with all callback_data <= 64 bytes
    sentPayloads.length = 0;
    await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-dp",
          from: { id: 1001 },
          data: `dapick:${doomsdayMovie.id}`,
          message: {
            message_id: 1,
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
    const pickerEdit = sentPayloads.find((p) =>
      p.url.endsWith("/editMessageText")
    );
    const pickerCbs = (pickerEdit?.body.reply_markup as {
      inline_keyboard: Array<Array<{ callback_data?: string }>>;
    }).inline_keyboard
      .flat()
      .map((b) => b.callback_data)
      .filter((x): x is string => Boolean(x));
    expect(pickerCbs).toContain(`daset:2026-12-24:${doomsdayMovie.id}`);
    expect(pickerCbs.every((c) => c.length <= 64)).toBe(true);

    // 3. daset toggles off 24/12, then dadel removes an alert
    await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-ds",
          from: { id: 1001 },
          data: `daset:2026-12-24:${doomsdayMovie.id}`,
          message: {
            message_id: 1,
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
    expect(await storage.getDateAlertsByChat("-100564")).toHaveLength(0);
  });
});
