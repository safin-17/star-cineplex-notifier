import { describe, expect, it, vi } from "vitest";
import { KicholeClient } from "../src/core/kichole.js";
import { runMonitorCheck } from "../src/core/monitor.js";
import type {
  DetectedEvent,
  MovieRecord,
  RawShowAvailability,
  ShowRecord,
  VenueRecord
} from "../src/core/types.js";
import { InMemoryStorageAdapter } from "../src/db/memory.js";
import { TelegramApiError, TelegramClient } from "../src/telegram/client.js";
import { handleTelegramUpdate } from "../src/telegram/commands.js";

const NOW_UTC = Date.UTC(2026, 11, 4, 6, 0, 0);
const NOW_ISO = new Date(NOW_UTC).toISOString();

const venues: VenueRecord[] = [
  {
    id: "v-bsc",
    shortCode: "BSC",
    nameEn: "Bashundhara City",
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
    nameEn: "SKS Tower",
    nameBn: "SKS Tower",
    slug: "sks-tower",
    cityName: "Dhaka",
    addressEn: "Mohakhali",
    isActive: true,
    updatedAt: NOW_ISO
  }
];

function makeAvail(showId: string): RawShowAvailability {
  return {
    showId,
    availableSeats: 4,
    seats: [
      { seatId: "G08", row: "G", column: 8, label: "G08", category: "premium", status: "Available" },
      { seatId: "G09", row: "G", column: 9, label: "G09", category: "premium", status: "Available" },
      { seatId: "G10", row: "G", column: 10, label: "G10", category: "premium", status: "Available" },
      { seatId: "G11", row: "G", column: 11, label: "G11", category: "premium", status: "Available" }
    ]
  };
}

describe("multi-user & Telegram group support", () => {
  it("allows private users & groups to manage independent branch/seat filters and reply to their own chat", async () => {
    const storage = new InMemoryStorageAdapter();
    await storage.upsertVenues(venues);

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
      fetchMovies: vi.fn(async () => []),
      fetchShows: vi.fn(async () => []),
      fetchScheduleWindow: vi.fn(async () => 2),
      fetchShowAvailability: vi.fn(async (id: string) => makeAvail(id))
    } as unknown as KicholeClient;

    // 1. User 2002 runs /start, /branches SKS, /seats 4
    await handleTelegramUpdate({
      update: { message: { message_id: 1, from: { id: 2002 }, chat: { id: 2002, type: "private", first_name: "Araf" }, text: "/start" } },
      storage,
      telegram,
      client,
      authorizedChatId: "1001"
    });
    await handleTelegramUpdate({
      update: { message: { message_id: 2, from: { id: 2002 }, chat: { id: 2002, type: "private" }, text: "/branches SKS" } },
      storage,
      telegram,
      client,
      authorizedChatId: "1001"
    });
    await handleTelegramUpdate({
      update: { message: { message_id: 3, from: { id: 2002 }, chat: { id: 2002, type: "private" }, text: "/seats 4" } },
      storage,
      telegram,
      client,
      authorizedChatId: "1001"
    });

    const user2002 = await storage.getSubscriber("2002");
    expect(user2002?.preferredBranchIds).toEqual(["v-sks"]);
    expect(sentPayloads.every((p) => String(p.body.chat_id) === "2002")).toBe(true);
    expect(String(sentPayloads.at(-1)?.body.text)).toContain(
      "Seat recommendations have been removed"
    );
    // Owner's global settings untouched
    expect((await storage.getSettings()).preferredBranchIds).toEqual([]);

    // 2. Group -100555 runs /movies@MoviePagluu_bot and inline branch toggle
    sentPayloads.length = 0;
    await handleTelegramUpdate({
      update: {
        message: {
          message_id: 10,
          from: { id: 3003 },
          chat: { id: -100555, type: "supergroup", title: "Dhaka Movie Squad" },
          text: "/movies@MoviePagluu_bot"
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001"
    });
    await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-g",
          from: { id: 3003 },
          data: "branch:toggle:BSC",
          message: {
            message_id: 11,
            chat: { id: -100555, type: "supergroup", title: "Dhaka Movie Squad" }
          }
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001"
    });
    const groupSub = await storage.getSubscriber("-100555");
    expect(groupSub?.preferredBranchIds).toEqual(["v-bsc"]);
    expect(sentPayloads.some((p) => String(p.body.chat_id) === "-100555")).toBe(true);

    // 3. my_chat_member auto-joins and leaves group
    await handleTelegramUpdate({
      update: {
        my_chat_member: {
          chat: { id: -100777, type: "group", title: "Weekend Gang" },
          new_chat_member: { status: "member" }
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001"
    });
    expect((await storage.getSubscriber("-100777"))?.isActive).toBe(true);

    await handleTelegramUpdate({
      update: {
        my_chat_member: {
          chat: { id: -100777, type: "group", title: "Weekend Gang" },
          new_chat_member: { status: "kicked" }
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001"
    });
    expect((await storage.getSubscriber("-100777"))?.isActive).toBe(false);

    // 4. Non-owner /interval denied
    const ivDenied = await handleTelegramUpdate({
      update: { message: { message_id: 20, from: { id: 2002 }, chat: { id: 2002, type: "private" }, text: "/interval 10" } },
      storage,
      telegram,
      client,
      authorizedChatId: "1001"
    });
    expect(ivDenied.action).toBe("/interval:denied");
    expect((await storage.getSettings()).intervalMinutes).toBe(5);
  });

  it("fans out branch-filtered alerts per subscriber, caches availability, and deactivates 403 chats", async () => {
    const storage = new InMemoryStorageAdapter();
    await storage.upsertVenues(venues);

    // Owner (1001): all branches, 2 seats
    await storage.upsertSubscriber({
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
      updatedAt: NOW_ISO
    });
    // User 2002: SKS only, 4 seats
    await storage.upsertSubscriber({
      chatId: "2002",
      chatType: "private",
      title: "SKS Fan",
      preferredBranchIds: ["v-sks"],
      preferredSeatCount: 4,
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
      updatedAt: NOW_ISO
    });
    // Group -100999: kicked (403)
    await storage.upsertSubscriber({
      chatId: "-100999",
      chatType: "group",
      title: "Dead Group",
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
      updatedAt: NOW_ISO
    });

    const movie: MovieRecord = {
      id: "m-1",
      slug: "dune-3",
      titleEn: "Dune: Part Three",
      titleBn: "Dune",
      synopsisEn: "",
      posterUrl: null,
      trailerUrl: null,
      releaseDate: "2026-12-18",
      localReleaseDate: "2026-12-18",
      bdReleaseMode: null,
      releaseClassification: "Released",
      language: "en",
      certificate: "",
      genres: [],
      duration: 165,
      firstSeenAt: NOW_ISO,
      lastSeenAt: NOW_ISO,
      wasEverBookable: false
    };

    const apiState = { movies: [movie], shows: [] as ShowRecord[] };
    const fetchAvailMock = vi.fn(async (id: string) => makeAvail(id));
    const client = {
      fetchVenues: vi.fn(async () => venues),
      fetchMovies: vi.fn(async () => apiState.movies),
      fetchShows: vi.fn(async () => apiState.shows),
      fetchScheduleWindow: vi.fn(async () => 2),
      fetchShowAvailability: fetchAvailMock
    } as unknown as KicholeClient;

    const delivered: Array<{ chatId: string; showCount: number }> = [];
    const telegram = {
      getDefaultChatId: () => "1001",
      sendDetectedEvent: vi.fn(async (ev, targetChatId) => {
        if (targetChatId === "-100999") {
          throw new TelegramApiError(403, "Forbidden: bot was kicked");
        }
        delivered.push({
          chatId: String(targetChatId),
          showCount: ev.shows.length
        });
      }),
      sendSystemMessage: vi.fn(async () => {})
    };

    // 1. Seed run
    await runMonitorCheck({ client, storage, telegram, nowUtcMs: NOW_UTC });
    expect(delivered).toHaveLength(0);

    // 2. BSC-only show opens -> 1001 gets it (2 seats), 2002 (SKS only) does NOT, -100999 throws 403 and gets deactivated
    apiState.shows = [
      {
        id: "s-bsc-1",
        movieId: "m-1",
        venueId: "v-bsc",
        showDate: "2026-12-05",
        showTime: "19:00",
        format: "2D",
        language: "en",
        status: "Selling",
        salesChannel: "Both",
        totalSeats: 100,
        availableSeats: 90,
        onlineSeats: 100,
        cutoffMinutes: 60,
        minPriceBdt: 400,
        maxPriceBdt: 600,
        isBookable: true,
        firstSeenAt: NOW_ISO,
        lastSeenAt: NOW_ISO,
        lastBookableAt: NOW_ISO
      }
    ];

    await runMonitorCheck({
      client,
      storage,
      telegram,
      nowUtcMs: NOW_UTC + 6 * 60_000
    });

    expect(delivered).toEqual([{ chatId: "1001", showCount: 1 }]);
    expect((await storage.getSubscriber("-100999"))?.isActive).toBe(false);
    // Seat recommendations removed: no extra availability lookups made during alerts
    expect(client.fetchShowAvailability).toHaveBeenCalledTimes(0);
  });

  it("renders inline tabs on /movies and drills down into branch-filtered showtimes with middle seats", async () => {
    const storage = new InMemoryStorageAdapter();
    await storage.upsertVenues(venues);

    const movie: MovieRecord = {
      id: "m-1",
      slug: "resident-evil",
      titleEn: "Resident Evil",
      titleBn: "Resident Evil",
      synopsisEn: "",
      posterUrl: null,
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
    };
    await storage.upsertMovies([movie]);
    await storage.upsertShows([
      {
        id: "s-sks-1",
        movieId: "m-1",
        venueId: "v-sks",
        showDate: "2026-12-05",
        showTime: "14:00",
        format: "2D",
        language: "en",
        status: "Selling",
        salesChannel: "Both",
        totalSeats: 100,
        availableSeats: 50,
        onlineSeats: 100,
        cutoffMinutes: 60,
        minPriceBdt: 400,
        maxPriceBdt: 600,
        isBookable: true,
        firstSeenAt: NOW_ISO,
        lastSeenAt: NOW_ISO,
        lastBookableAt: NOW_ISO
      },
      {
        id: "s-bsc-1",
        movieId: "m-1",
        venueId: "v-bsc",
        showDate: "2026-12-05",
        showTime: "16:00",
        format: "2D",
        language: "en",
        status: "Selling",
        salesChannel: "Both",
        totalSeats: 100,
        availableSeats: 80,
        onlineSeats: 100,
        cutoffMinutes: 60,
        minPriceBdt: 400,
        maxPriceBdt: 600,
        isBookable: true,
        firstSeenAt: NOW_ISO,
        lastSeenAt: NOW_ISO,
        lastBookableAt: NOW_ISO
      }
    ]);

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
      fetchMovies: vi.fn(async () => [movie]),
      fetchShows: vi.fn(async () => []),
      fetchScheduleWindow: vi.fn(async () => 2),
      fetchShowAvailability: vi.fn(async (id: string) => makeAvail(id))
    } as unknown as KicholeClient;

    // Filter group -100555 to SKS only and run /movies
    await handleTelegramUpdate({
      update: {
        message: {
          message_id: 1,
          from: { id: 2002 },
          chat: { id: -100555, type: "supergroup", title: "Squad" },
          text: "/branches SKS"
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    sentPayloads.length = 0;

    await handleTelegramUpdate({
      update: {
        message: {
          message_id: 2,
          from: { id: 2002 },
          chat: { id: -100555, type: "supergroup", title: "Squad" },
          text: "/movies@MoviePagluu_bot"
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });

    const moviesMsg = sentPayloads[0]?.body as {
      reply_markup?: { inline_keyboard: Array<Array<{ callback_data?: string }>> };
    };
    const flatCallbacks = moviesMsg.reply_markup?.inline_keyboard
      .flat()
      .map((b) => b.callback_data);
    expect(flatCallbacks).toContain("movie:m-1");
    expect(flatCallbacks).toContain("nav:settings");

    // Tap movie:m-1 -> edits message with ONLY SKS showtime, live 🎯 middle seats, and direct /shows/s-sks-1/seats URL
    sentPayloads.length = 0;
    await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-movie",
          from: { id: 2002 },
          data: "movie:m-1",
          message: {
            message_id: 2,
            chat: { id: -100555, type: "supergroup", title: "Squad" }
          }
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });

    const editCall = sentPayloads.find((p) => p.url.endsWith("/editMessageText"));
    const editText = String(editCall?.body.text ?? "");
    expect(editText).toContain("SKS");
    expect(editText).not.toContain("BSC");
    expect(editText).toContain("🟡");
    expect(editText).toContain("50/100");
    expect(editText).not.toContain("🎯");

    const editMarkup = editCall?.body.reply_markup as {
      inline_keyboard: Array<Array<{ url?: string }>>;
    };
    const urls = editMarkup.inline_keyboard.flat().map((b) => b.url).filter(Boolean);
    expect(urls).toContain("https://starcineplex.com/shows/s-sks-1/seats");
    expect(urls).not.toContain("https://starcineplex.com/shows/s-bsc-1/seats");

    // Legacy seats:set:4 callback replies cleanly without changing seat count
    await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-seats",
          from: { id: 2002 },
          data: "seats:set:4",
          message: {
            message_id: 2,
            chat: { id: -100555, type: "supergroup", title: "Squad" }
          }
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001"
    });
    expect(client.fetchShowAvailability).toHaveBeenCalledTimes(0);
  });

  it("stops sending alerts and show-watch alerts to owner DM after /stop even when all subscribers are inactive", async () => {
    const storage = new InMemoryStorageAdapter();
    await storage.upsertVenues(venues);
    const movie: MovieRecord = {
      id: "m-stop-test",
      slug: "stop-test",
      titleEn: "Stop Test Movie",
      titleBn: "Stop Test",
      synopsisEn: "",
      posterUrl: null,
      trailerUrl: null,
      releaseDate: "2026-12-05",
      localReleaseDate: "2026-12-05",
      bdReleaseMode: "now-showing",
      releaseClassification: "NowShowing",
      language: "en",
      certificate: "",
      genres: [],
      duration: 120,
      firstSeenAt: NOW_ISO,
      lastSeenAt: NOW_ISO,
      wasEverBookable: true
    };
    const makeShow = (id: string, venueId: string, showTime = "15:00"): ShowRecord => ({
      id,
      movieId: movie.id,
      venueId,
      showDate: "2026-12-05",
      showTime,
      format: "2D",
      language: "en",
      status: "Selling",
      salesChannel: "Both",
      totalSeats: 100,
      availableSeats: 50,
      onlineSeats: 100,
      cutoffMinutes: 60,
      minPriceBdt: 400,
      maxPriceBdt: 600,
      isBookable: true,
      firstSeenAt: NOW_ISO,
      lastSeenAt: NOW_ISO,
      lastBookableAt: NOW_ISO
    });
    await storage.upsertMovies([movie]);
    await storage.updateSettings({ isSeeded: true, lastVenuesSyncAt: NOW_ISO });

    // Owner DM starts active, group is inactive
    const apiState = {
      shows: [makeShow("s-seed", "v-bsc")]
    };
    const client = {
      fetchVenues: vi.fn(async () => venues),
      fetchMovies: vi.fn(async () => [movie]),
      fetchShows: vi.fn(async () => apiState.shows),
      fetchScheduleWindow: vi.fn(async () => 2)
    } as unknown as KicholeClient;

    const sentEvents: Array<{ chatId: string }> = [];
    const systemMsgs: Array<{ chatId: string; text: string }> = [];
    const telegramNotifier = {
      getDefaultChatId: () => "1001",
      sendDetectedEvent: vi.fn(async (_ev: DetectedEvent, chatId?: string) => {
        sentEvents.push({ chatId: String(chatId ?? "") });
      }),
      sendSystemMessage: vi.fn(async (text: string, chatId?: string) => {
        systemMsgs.push({ chatId: String(chatId ?? ""), text });
      })
    };

    const telegramClient = new TelegramClient({
      botToken: "test-token",
      chatId: "1001",
      fetchFn: vi.fn(async () => new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 }))
    });

    // Seed owner subscriber + inactive group + a show watch for owner
    await storage.upsertSubscriber({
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
      updatedAt: NOW_ISO
    });
    await storage.upsertShowWatch({
      chatId: "1001",
      showId: "s-watch-1",
      lowSeatThreshold: 30,
      lastAlertedState: "",
      createdAt: NOW_ISO
    });

    // Owner runs /stop in private DM
    await handleTelegramUpdate({
      update: {
        message: {
          message_id: 10,
          from: { id: 1001 },
          chat: { id: 1001, type: "private", first_name: "Owner" },
          text: "/stop"
        }
      },
      storage,
      telegram: telegramClient,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    expect((await storage.getSubscriber("1001"))?.isActive).toBe(false);
    expect(await storage.getActiveSubscribers()).toHaveLength(0);

    // New bookable show + low-seat watched show arrive while 0 subscribers are active
    apiState.shows = [
      makeShow("s-seed", "v-bsc"),
      makeShow("s-new-open", "v-bsc", "18:00"),
      { ...makeShow("s-watch-1", "v-bsc", "20:00"), availableSeats: 10 }
    ];
    await runMonitorCheck({
      client,
      storage,
      telegram: telegramNotifier,
      nowUtcMs: NOW_UTC + 60_000,
      forceRun: true
    });
    expect(sentEvents).toHaveLength(0);
    expect(systemMsgs).toHaveLength(0);

    // Owner runs /start again -> receives subsequent new show alert
    await handleTelegramUpdate({
      update: {
        message: {
          message_id: 11,
          from: { id: 1001 },
          chat: { id: 1001, type: "private", first_name: "Owner" },
          text: "/start"
        }
      },
      storage,
      telegram: telegramClient,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC + 120_000
    });
    expect((await storage.getSubscriber("1001"))?.isActive).toBe(true);

    apiState.shows.push(makeShow("s-after-start", "v-sks", "21:00"));
    await runMonitorCheck({
      client,
      storage,
      telegram: telegramNotifier,
      nowUtcMs: NOW_UTC + 180_000,
      forceRun: true
    });
    expect(sentEvents).toEqual([{ chatId: "1001" }]);
  });
});
