import { describe, expect, it, vi } from "vitest";
import { KicholeClient } from "../src/core/kichole.js";
import { runMonitorCheck } from "../src/core/monitor.js";
import type {
  DetectedEvent,
  MovieRecord,
  ShowRecord,
  VenueRecord
} from "../src/core/types.js";
import { InMemoryStorageAdapter } from "../src/db/memory.js";
import { TelegramClient, type TelegramNotifier } from "../src/telegram/client.js";
import { handleTelegramUpdate } from "../src/telegram/commands.js";
import { formatEventMessage } from "../src/telegram/formatter.js";

const NOW_UTC = Date.UTC(2026, 11, 4, 6, 0, 0);
const NOW_ISO = new Date(NOW_UTC).toISOString();

const sampleVenues: VenueRecord[] = [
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

function makeMockClient(state: {
  movies: MovieRecord[];
  shows: ShowRecord[];
  shouldFail?: boolean;
}): KicholeClient {
  return {
    fetchVenues: vi.fn(async () => sampleVenues),
    fetchMovies: vi.fn(async () => {
      if (state.shouldFail) throw new Error("API 503");
      return state.movies;
    }),
    fetchShows: vi.fn(async () => {
      if (state.shouldFail) throw new Error("API 503");
      return state.shows;
    }),
    fetchScheduleWindow: vi.fn(async () => 2)
  } as unknown as KicholeClient;
}

describe("monitor lifecycle & telegram integration", () => {
  it("runs seed -> release alert -> deduplication -> error/recovery alerts", async () => {
    const storage = new InMemoryStorageAdapter();
    const sentEvents: DetectedEvent[] = [];
    const systemMsgs: string[] = [];
    const telegram: TelegramNotifier = {
      sendDetectedEvent: vi.fn(async (ev) => {
        sentEvents.push(ev);
      }),
      sendSystemMessage: vi.fn(async (msg) => {
        systemMsgs.push(msg);
      })
    };

    const movie: MovieRecord = {
      id: "m-1",
      slug: "avengers-doomsday",
      titleEn: "Avengers: Doomsday & <Test>",
      titleBn: "Avengers",
      synopsisEn: "",
      posterUrl: "https://cdn.kichole.com/avengers.jpg",
      trailerUrl: null,
      releaseDate: "2026-12-18",
      localReleaseDate: "2026-12-18",
      bdReleaseMode: "coming-soon",
      releaseClassification: "ComingSoon",
      language: "en",
      certificate: "",
      genres: ["action"],
      duration: 150,
      firstSeenAt: NOW_ISO,
      lastSeenAt: NOW_ISO,
      wasEverBookable: false
    };

    const apiState = {
      movies: [movie],
      shows: [] as ShowRecord[],
      shouldFail: false
    };
    const client = makeMockClient(apiState);

    // 1. Seed run
    const seedRes = await runMonitorCheck({
      client,
      storage,
      telegram,
      nowUtcMs: NOW_UTC
    });
    expect(seedRes.isInitialSeed).toBe(true);
    expect(sentEvents).toHaveLength(0);

    // 2. Release opens +6 min later
    apiState.shows = [
      {
        id: "s-open-1",
        movieId: "m-1",
        venueId: "v-bsc",
        showDate: "2026-12-05",
        showTime: "19:30",
        format: "3D",
        language: "en",
        status: "Selling",
        salesChannel: "Both",
        totalSeats: 200,
        availableSeats: 190,
        onlineSeats: 200,
        cutoffMinutes: 60,
        minPriceBdt: 500,
        maxPriceBdt: 800,
        isBookable: true,
        firstSeenAt: NOW_ISO,
        lastSeenAt: NOW_ISO,
        lastBookableAt: NOW_ISO
      }
    ];

    const openRes = await runMonitorCheck({
      client,
      storage,
      telegram,
      nowUtcMs: NOW_UTC + 6 * 60_000
    });
    expect(openRes.eventsDetected).toBe(1);
    expect(openRes.notificationsSent).toBe(1);
    expect(sentEvents[0]?.eventType).toBe("movie_bookable");

    // 3. Repeat check: no duplicate notifications
    const repeatRes = await runMonitorCheck({
      client,
      storage,
      telegram,
      nowUtcMs: NOW_UTC + 12 * 60_000
    });
    expect(repeatRes.eventsDetected).toBe(0);
    expect(sentEvents).toHaveLength(1);

    // 4. Three consecutive errors -> 1 alert, then recovery -> 1 recovery alert
    apiState.shouldFail = true;
    await runMonitorCheck({
      client,
      storage,
      telegram,
      nowUtcMs: NOW_UTC + 18 * 60_000,
      forceRun: true
    });
    await runMonitorCheck({
      client,
      storage,
      telegram,
      nowUtcMs: NOW_UTC + 19 * 60_000,
      forceRun: true
    });
    await runMonitorCheck({
      client,
      storage,
      telegram,
      nowUtcMs: NOW_UTC + 20 * 60_000,
      forceRun: true
    });
    expect(systemMsgs).toHaveLength(1);
    expect(systemMsgs[0]).toContain("3 consecutive API check failures");

    apiState.shouldFail = false;
    await runMonitorCheck({
      client,
      storage,
      telegram,
      nowUtcMs: NOW_UTC + 21 * 60_000,
      forceRun: true
    });
    expect(systemMsgs).toHaveLength(2);
    expect(systemMsgs[1]).toContain("Recovered");
  });

  it("formats Telegram messages with HTML escaping and direct /seats URLs", () => {
    const formatted = formatEventMessage({
      dedupeKey: "k-1",
      eventType: "movie_bookable",
      movie: {
        id: "m-1",
        slug: "test-movie",
        titleEn: "A & B <Live>",
        titleBn: "A & B",
        synopsisEn: "",
        posterUrl: "https://cdn.kichole.com/p.jpg",
        trailerUrl: null,
        releaseDate: "2026-12-05",
        localReleaseDate: "2026-12-05",
        bdReleaseMode: null,
        releaseClassification: "Released",
        language: "en",
        certificate: "",
        genres: [],
        duration: 120,
        firstSeenAt: NOW_ISO,
        lastSeenAt: NOW_ISO,
        wasEverBookable: true
      },
      shows: [
        {
          id: "show-99",
          movieId: "m-1",
          venueId: "v-bsc",
          showDate: "2026-12-05",
          showTime: "19:30",
          format: "2D",
          language: "en",
          status: "Selling",
          salesChannel: "Both",
          totalSeats: 100,
          availableSeats: 95,
          onlineSeats: 100,
          cutoffMinutes: 60,
          minPriceBdt: 400,
          maxPriceBdt: 650,
          isBookable: true,
          firstSeenAt: NOW_ISO,
          lastSeenAt: NOW_ISO,
          lastBookableAt: NOW_ISO
        }
      ],
      venuesById: { "v-bsc": sampleVenues[0]! },
      bookingUrl: "https://starcineplex.com/shows/show-99/seats",
      summary: "summary"
    });

    expect(formatted.text).toContain("A &amp; B &lt;Live&gt;");
    expect(formatted.text).toContain("BOOKING OPEN");
    expect(formatted.text).toContain("<blockquote>");
    expect(formatted.text).toContain(
      '🟢 <a href="https://starcineplex.com/shows/show-99/seats">7:30 PM</a> · 95/100'
    );
    expect(formatted.text).not.toContain("🎯");
    expect(formatted.photoUrl).toBe("https://cdn.kichole.com/p.jpg");
    expect(formatted.inlineKeyboard[0]?.[0]?.url).toBe(
      "https://starcineplex.com/shows/show-99/seats"
    );
  });

  it("handles Telegram commands, branch toggling, and restricts admin commands to owner", async () => {
    const storage = new InMemoryStorageAdapter();
    await storage.upsertVenues(sampleVenues);

    const mockFetch = vi.fn(async () => {
      return new Response(JSON.stringify({ ok: true, result: {} }), {
        status: 200
      });
    });
    const telegram = new TelegramClient({
      botToken: "test-token",
      chatId: "1001",
      fetchFn: mockFetch
    });
    const client = makeMockClient({ movies: [], shows: [] });

    // Non-owner can run /status for their own chat, but cannot /pause global monitoring
    const guestStatus = await handleTelegramUpdate({
      update: { message: { message_id: 1, chat: { id: 9999, type: "private" }, text: "/status" } },
      storage,
      telegram,
      client,
      authorizedChatId: "1001"
    });
    expect(guestStatus.handled).toBe(true);
    expect(guestStatus.action).toBe("/status");

    const guestPause = await handleTelegramUpdate({
      update: { message: { message_id: 1, from: { id: 9999 }, chat: { id: 9999, type: "private" }, text: "/pause" } },
      storage,
      telegram,
      client,
      authorizedChatId: "1001"
    });
    expect(guestPause.action).toBe("/pause:denied");
    expect((await storage.getSettings()).enabled).toBe(true);

    // /pause and /resume
    await handleTelegramUpdate({
      update: { message: { message_id: 2, chat: { id: 1001 }, text: "/pause" } },
      storage,
      telegram,
      client,
      authorizedChatId: "1001"
    });
    expect((await storage.getSettings()).enabled).toBe(false);

    await handleTelegramUpdate({
      update: { message: { message_id: 3, chat: { id: 1001 }, text: "/resume" } },
      storage,
      telegram,
      client,
      authorizedChatId: "1001"
    });
    expect((await storage.getSettings()).enabled).toBe(true);

    // /branches BSC
    await handleTelegramUpdate({
      update: {
        message: { message_id: 4, chat: { id: 1001 }, text: "/branches BSC" }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001"
    });
    expect((await storage.getSettings()).preferredBranchIds).toEqual(["v-bsc"]);

    // Inline toggle SKS -> selects both -> collapses to [] (all branches)
    await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-1",
          data: "branch:toggle:SKS",
          message: { message_id: 4, chat: { id: 1001 } }
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001"
    });
    expect((await storage.getSettings()).preferredBranchIds).toEqual([]);
  });
});
