import { describe, expect, it, vi } from "vitest";
import { isShowCurrentlyBookable } from "../src/core/bookability.js";
import { detectChanges } from "../src/core/diff.js";
import {
  getTimeSlot,
  isBangladeshWeekend,
  matchesSubscriberShowFilters
} from "../src/core/filters.js";
import type { KicholeClient } from "../src/core/kichole.js";
import { runMonitorCheck } from "../src/core/monitor.js";
import { findBestMiddleSeats } from "../src/core/seats.js";
import type {
  MovieRecord,
  RawShowAvailability,
  ShowRecord,
  VenueRecord
} from "../src/core/types.js";
import { InMemoryStorageAdapter } from "../src/db/memory.js";
import { TelegramClient } from "../src/telegram/client.js";
import { handleTelegramUpdate } from "../src/telegram/commands.js";

const NOW_UTC = Date.UTC(2026, 11, 4, 6, 0, 0);
const NOW_ISO = new Date(NOW_UTC).toISOString();

const venues: VenueRecord[] = [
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

const narniaMovie: MovieRecord = {
  id: "1eff1c1a-7ca3-42bb-bb0c-36fdcda9cd26",
  slug: "narnia-the-magicians-nephew",
  titleEn: "Narnia: The Magician's Nephew",
  titleBn: "Narnia",
  synopsisEn: "Two children discover a magical world through secret rings.",
  posterUrl: "https://cdn.kichole.com/narnia.jpg",
  trailerUrl: "https://www.youtube.com/watch?v=gDJ-ini7fF0",
  releaseDate: "2026-12-18",
  localReleaseDate: "2026-12-18",
  bdReleaseMode: "coming-soon",
  releaseClassification: "ComingSoon",
  language: "en",
  certificate: "U",
  genres: ["family"],
  duration: 120,
  firstSeenAt: NOW_ISO,
  lastSeenAt: NOW_ISO,
  wasEverBookable: false
};

const otherMovie: MovieRecord = {
  id: "2eff1c1a-7ca3-42bb-bb0c-36fdcda9cd26",
  slug: "other-movie",
  titleEn: "Other Movie",
  titleBn: "Other",
  synopsisEn: "",
  posterUrl: null,
  trailerUrl: null,
  releaseDate: "2026-12-05",
  localReleaseDate: "2026-12-05",
  bdReleaseMode: null,
  releaseClassification: "Released",
  language: "en",
  certificate: "",
  genres: ["drama"],
  duration: 110,
  firstSeenAt: NOW_ISO,
  lastSeenAt: NOW_ISO,
  wasEverBookable: false
};

function makeShow(overrides: Partial<ShowRecord> = {}): ShowRecord {
  return {
    id: "show-1",
    movieId: narniaMovie.id,
    venueId: "v-sks",
    showDate: "2026-12-05", // Saturday (Bangladesh weekend)
    showTime: "18:30", // evening
    format: "3D",
    language: "en",
    status: "Selling",
    salesChannel: "Both",
    totalSeats: 100,
    availableSeats: 50,
    onlineSeats: 100,
    cutoffMinutes: 60,
    minPriceBdt: 550,
    maxPriceBdt: 750,
    isBookable: true,
    firstSeenAt: NOW_ISO,
    lastSeenAt: NOW_ISO,
    lastBookableAt: NOW_ISO,
    ...overrides
  };
}

function makeAvail(showId: string): RawShowAvailability {
  return {
    showId,
    totalSeats: 10,
    availableSeats: 8,
    seats: [
      { seatId: "A1", row: "A", column: 1, label: "A1", category: "premium", status: "Available" },
      { seatId: "A2", row: "A", column: 2, label: "A2", category: "premium", status: "Booked" },
      { seatId: "A4", row: "A", column: 4, label: "A4", category: "premium", status: "Available" },
      { seatId: "A5", row: "A", column: 5, label: "A5", category: "premium", status: "Available" },
      { seatId: "B1", row: "B", column: 1, label: "B1", category: "premium", status: "Available" },
      { seatId: "B2", row: "B", column: 2, label: "B2", category: "premium", status: "Available" },
      { seatId: "B4", row: "B", column: 4, label: "B4", category: "premium", status: "Available" },
      { seatId: "B5", row: "B", column: 5, label: "B5", category: "premium", status: "Available" }
    ]
  };
}

describe("v2 feature pack", () => {
  it("evaluates format, time-of-day, Bangladesh Fri-Sat weekend, and max price filters", () => {
    // 2026-12-04 = Friday, 2026-12-05 = Saturday, 2026-12-06 = Sunday
    expect(isBangladeshWeekend("2026-12-04")).toBe(true);
    expect(isBangladeshWeekend("2026-12-05")).toBe(true);
    expect(isBangladeshWeekend("2026-12-06")).toBe(false);

    expect(getTimeSlot("10:30")).toBe("morning");
    expect(getTimeSlot("14:00")).toBe("afternoon");
    expect(getTimeSlot("19:00")).toBe("evening");
    expect(getTimeSlot("21:30")).toBe("night");

    const show = makeShow();
    expect(
      matchesSubscriberShowFilters(show, {
        preferredBranchIds: [],
        preferredFormat: "3D",
        preferredTimeSlot: "evening",
        weekendOnly: true,
        maxPriceBdt: 600
      })
    ).toBe(true);

    expect(
      matchesSubscriberShowFilters(show, {
        preferredBranchIds: [],
        preferredFormat: "2D",
        preferredTimeSlot: "evening",
        weekendOnly: true,
        maxPriceBdt: 600
      })
    ).toBe(false);

    expect(
      matchesSubscriberShowFilters(show, {
        preferredBranchIds: [],
        preferredFormat: "all",
        preferredTimeSlot: "all",
        weekendOnly: false,
        maxPriceBdt: 500
      })
    ).toBe(false);
  });

  it("handles /watch, /filters, /search (no synopsis/trailer), and 1-tap swatch: on showtimes", async () => {
    const storage = new InMemoryStorageAdapter();
    await storage.upsertVenues(venues);
    await storage.upsertMovies([narniaMovie, otherMovie]);
    const show = makeShow();
    await storage.upsertShows([show]);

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
      fetchMovies: vi.fn(async () => [narniaMovie, otherMovie]),
      fetchShows: vi.fn(async () => [show]),
      fetchScheduleWindow: vi.fn(async () => 2),
      fetchShowAvailability: vi.fn(async (id: string) => makeAvail(id))
    } as unknown as KicholeClient;

    // 1. /search narnia -> shows details & witog button, WITHOUT synopsis or trailer URL
    await handleTelegramUpdate({
      update: { message: { message_id: 1, from: { id: 1001 }, chat: { id: 1001, type: "private" }, text: "/search narnia" } },
      storage,
      telegram,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    const searchMsg = sentPayloads[0]?.body as {
      text: string;
      reply_markup?: { inline_keyboard: Array<Array<{ url?: string; callback_data?: string }>> };
    };
    expect(searchMsg.text).toContain("Narnia: The Magician's Nephew");
    expect(searchMsg.text).not.toContain("Two children discover a magical world");
    const searchUrls = searchMsg.reply_markup?.inline_keyboard.flat().map((b) => b.url);
    expect(searchUrls).not.toContain("https://www.youtube.com/watch?v=gDJ-ini7fF0");
    const searchCbs = searchMsg.reply_markup?.inline_keyboard
      .flat()
      .map((b) => b.callback_data)
      .filter((x): x is string => Boolean(x));
    expect(searchCbs?.every((c) => c.length <= 64)).toBe(true);

    // 2. Toggle watchlist via wtog: and Watchlist-Only via wonly:toggle
    await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-w1",
          from: { id: 1001 },
          data: `wtog:${narniaMovie.id}`,
          message: { message_id: 1, chat: { id: 1001, type: "private" } }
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
          id: "cb-w2",
          from: { id: 1001 },
          data: "wonly:toggle",
          message: { message_id: 1, chat: { id: 1001, type: "private" } }
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    const subAfterWatch = await storage.getSubscriber("1001");
    expect(subAfterWatch?.watchlistMovieIds).toEqual([narniaMovie.id]);
    expect(subAfterWatch?.watchlistOnly).toBe(true);

    // 3. Apply /filters callbacks (3D, evening, weekend, <=700)
    for (const cbData of ["flt:fmt:3D", "flt:time:evening", "flt:wknd:1", "flt:price:700"]) {
      await handleTelegramUpdate({
        update: {
          callback_query: {
            id: `cb-${cbData}`,
            from: { id: 1001 },
            data: cbData,
            message: { message_id: 1, chat: { id: 1001, type: "private" } }
          }
        },
        storage,
        telegram,
        client,
        authorizedChatId: "1001",
        nowUtcMs: NOW_UTC
      });
    }
    const subAfterFlt = await storage.getSubscriber("1001");
    expect(subAfterFlt?.preferredFormat).toBe("3D");
    expect(subAfterFlt?.preferredTimeSlot).toBe("evening");
    expect(subAfterFlt?.weekendOnly).toBe(true);
    expect(subAfterFlt?.maxPriceBdt).toBe(700);

    // 4. movie:<id> defaults to single day, renders 1 full-width 🎟 button per row + swpick:<date>:<movieId>, and nav:settings works
    sentPayloads.length = 0;
    await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-mov",
          from: { id: 1001 },
          data: `movie:${narniaMovie.id}`,
          message: { message_id: 1, chat: { id: 1001, type: "private" } }
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    const movEdit = sentPayloads.find((p) => p.url.endsWith("/editMessageText"));
    const movRows = (movEdit?.body.reply_markup as {
      inline_keyboard: Array<Array<{ text: string; url?: string; callback_data?: string }>>;
    }).inline_keyboard;
    const urlRows = movRows.filter((row) => row.some((b) => Boolean(b.url)));
    expect(urlRows.length).toBeGreaterThan(0);
    // Every booking button is full-width (1 button per row)
    expect(urlRows.every((row) => row.length === 1)).toBe(true);
    const movCbs = movRows.flat().map((b) => b.callback_data).filter((x): x is string => Boolean(x));
    expect(movCbs).toContain(`swpick:2026-12-05:${narniaMovie.id}`);
    expect(movCbs.every((c) => c.length <= 64)).toBe(true);

    // 5. swpick -> swatch creates show watch & flips to ✅ Watching
    await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-swpick",
          from: { id: 1001 },
          data: `swpick:2026-12-05:${narniaMovie.id}`,
          message: { message_id: 1, chat: { id: 1001, type: "private" } }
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
        callback_query: {
          id: "cb-swatch",
          from: { id: 1001 },
          data: `swatch:${show.id}`,
          message: { message_id: 1, chat: { id: 1001, type: "private" } }
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    const watches = await storage.getShowWatchesByChat("1001");
    expect(watches).toHaveLength(1);
    expect(watches[0]?.showId).toBe(show.id);
    const swatchEdit = sentPayloads.find((p) => p.url.endsWith("/editMessageText"));
    const swatchTexts = (swatchEdit?.body.reply_markup as {
      inline_keyboard: Array<Array<{ text: string }>>;
    }).inline_keyboard.flat().map((b) => b.text);
    expect(swatchTexts.some((t) => t.startsWith("✅ Watching"))).toBe(true);

    // 6. nav:settings renders Settings hub with 1-row quick nav
    sentPayloads.length = 0;
    await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-set",
          from: { id: 1001 },
          data: "nav:settings",
          message: { message_id: 1, chat: { id: 1001, type: "private" } }
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    const setEdit = sentPayloads.find((p) => p.url.endsWith("/editMessageText"));
    expect(String(setEdit?.body.text)).toContain("Settings &amp; Tools");
    const lastRow = (setEdit?.body.reply_markup as {
      inline_keyboard: Array<Array<{ callback_data?: string }>>;
    }).inline_keyboard.at(-1);
    expect(lastRow?.map((b) => b.callback_data)).toEqual([
      "nav:movies",
      "nav:week",
      "nav:watch",
      "nav:settings"
    ]);
  });

  it("excludes past/cutoff-closed shows via isShowCurrentlyBookable and prunes vanished/past shows", () => {
    // 2026-12-08 15:05 BST = 09:05 UTC
    const afternoonUtc = Date.UTC(2026, 11, 8, 9, 5, 0);
    const morningShow = makeShow({ id: "s-morn", showDate: "2026-12-08", showTime: "11:40", isBookable: true });
    const cutoffShow = makeShow({ id: "s-cut", showDate: "2026-12-08", showTime: "15:15", isBookable: true });
    const eveningShow = makeShow({ id: "s-eve", showDate: "2026-12-08", showTime: "18:45", isBookable: true });

    expect(isShowCurrentlyBookable(morningShow, afternoonUtc)).toBe(false);
    expect(isShowCurrentlyBookable(cutoffShow, afternoonUtc)).toBe(false);
    expect(isShowCurrentlyBookable(eveningShow, afternoonUtc)).toBe(true);

    // diff.ts prunes old Dec 6 show immediately on Dec 8
    const oldShow = makeShow({ id: "s-old-dec06", showDate: "2026-12-06", showTime: "14:00" });
    const diff = detectChanges({
      prevMovies: [narniaMovie],
      prevShows: [oldShow, eveningShow],
      currMovies: [narniaMovie],
      currShows: [eveningShow],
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
        externalAlertDates: [],
        emailAlertsEnabled: true,
        whatsappAlertsEnabled: true,
        ntfyAlertsEnabled: true
      },
      isInitialSeed: false,
      nowUtcMs: afternoonUtc
    });
    expect(diff.expiredShowIdsToPrune).toContain("s-old-dec06");
  });

  it("enforces watchlistOnly on alerts and sends Filling Fast + Reopened alerts on watched shows", async () => {
    const storage = new InMemoryStorageAdapter();
    await storage.upsertVenues(venues);
    await storage.upsertSubscriber({
      chatId: "1001",
      chatType: "private",
      title: "Owner",
      preferredBranchIds: [],
      preferredSeatCount: 2,
      watchlistMovieIds: [narniaMovie.id],
      watchlistOnly: true,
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

    const showWatched = makeShow({ id: "show-watch-1", availableSeats: 50 });
    const apiState = {
      movies: [narniaMovie, otherMovie],
      shows: [showWatched]
    };
    const client = {
      fetchVenues: vi.fn(async () => venues),
      fetchMovies: vi.fn(async () => apiState.movies),
      fetchShows: vi.fn(async () => apiState.shows),
      fetchScheduleWindow: vi.fn(async () => 2),
      fetchShowAvailability: vi.fn(async (id: string) => makeAvail(id))
    } as unknown as KicholeClient;

    const eventAlerts: Array<{ movieId: string; isWatchlistHit?: boolean }> = [];
    const sysAlerts: string[] = [];
    const telegram = {
      getDefaultChatId: () => "1001",
      sendDetectedEvent: vi.fn(async (ev) => {
        eventAlerts.push({ movieId: ev.movie.id, isWatchlistHit: ev.isWatchlistHit });
      }),
      sendSystemMessage: vi.fn(async (msg) => {
        sysAlerts.push(msg);
      })
    };

    // 1. Seed
    await runMonitorCheck({ client, storage, telegram, nowUtcMs: NOW_UTC });
    await storage.upsertShowWatch({
      chatId: "1001",
      showId: showWatched.id,
      lowSeatThreshold: 20,
      lastAlertedState: "",
      createdAt: NOW_ISO
    });

    // 2. Unwatched movie gets show -> skipped due to watchlistOnly; watched movie gets show -> alerted with isWatchlistHit
    apiState.shows = [
      showWatched,
      makeShow({ id: "show-other", movieId: otherMovie.id }),
      makeShow({ id: "show-narnia-new", movieId: narniaMovie.id, showTime: "21:00" })
    ];
    await runMonitorCheck({
      client,
      storage,
      telegram,
      nowUtcMs: NOW_UTC + 6 * 60_000
    });
    expect(eventAlerts).toEqual([{ movieId: narniaMovie.id, isWatchlistHit: true }]);

    // 3. Watched show drops to 12 seats -> FILLING FAST alert (sent once)
    apiState.shows = [
      makeShow({ id: "show-watch-1", availableSeats: 12 }),
      makeShow({ id: "show-other", movieId: otherMovie.id }),
      makeShow({ id: "show-narnia-new", movieId: narniaMovie.id, showTime: "21:00" })
    ];
    await runMonitorCheck({
      client,
      storage,
      telegram,
      nowUtcMs: NOW_UTC + 12 * 60_000
    });
    expect(sysAlerts).toHaveLength(1);
    expect(sysAlerts[0]).toContain("FILLING FAST");

    // 4. Drops to 0 seats (sold out), then reopens to 3 seats -> SEATS FREED UP alert
    apiState.shows[0] = makeShow({ id: "show-watch-1", availableSeats: 0, isBookable: false });
    await runMonitorCheck({
      client,
      storage,
      telegram,
      nowUtcMs: NOW_UTC + 18 * 60_000
    });
    expect(sysAlerts).toHaveLength(1);

    apiState.shows[0] = makeShow({ id: "show-watch-1", availableSeats: 3, isBookable: true });
    await runMonitorCheck({
      client,
      storage,
      telegram,
      nowUtcMs: NOW_UTC + 24 * 60_000
    });
    expect(sysAlerts).toHaveLength(2);
    expect(sysAlerts[1]).toContain("SEATS FREED UP");
  });
});
