import { describe, expect, it, vi } from "vitest";
import { getDhakaWeekDates } from "../src/core/bookability.js";
import type { KicholeClient } from "../src/core/kichole.js";
import type {
  MovieRecord,
  RawShowAvailability,
  ShowRecord,
  VenueRecord
} from "../src/core/types.js";
import { InMemoryStorageAdapter } from "../src/db/memory.js";
import { TelegramClient } from "../src/telegram/client.js";
import { handleTelegramUpdate } from "../src/telegram/commands.js";

const NOW_UTC = Date.UTC(2026, 11, 4, 14, 0, 0); // 2026-12-04 20:00 BST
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
  },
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
  }
];

const movie: MovieRecord = {
  id: "11111111-2222-3333-4444-555555555555",
  slug: "resident-evil",
  titleEn: "Resident Evil",
  titleBn: "Resident Evil",
  synopsisEn: "",
  posterUrl: null,
  trailerUrl: null,
  releaseDate: "2026-12-04",
  localReleaseDate: "2026-12-04",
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

const shows: ShowRecord[] = [
  {
    id: "s-sks-dec05",
    movieId: movie.id,
    venueId: "v-sks",
    showDate: "2026-12-05",
    showTime: "15:00",
    format: "2D",
    language: "en",
    status: "Selling",
    salesChannel: "Both",
    totalSeats: 100,
    availableSeats: 60,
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
    id: "s-sks-dec06",
    movieId: movie.id,
    venueId: "v-sks",
    showDate: "2026-12-06",
    showTime: "18:00",
    format: "3D",
    language: "en",
    status: "Selling",
    salesChannel: "Both",
    totalSeats: 100,
    availableSeats: 40,
    onlineSeats: 100,
    cutoffMinutes: 60,
    minPriceBdt: 500,
    maxPriceBdt: 750,
    isBookable: true,
    firstSeenAt: NOW_ISO,
    lastSeenAt: NOW_ISO,
    lastBookableAt: NOW_ISO
  },
  {
    id: "s-bsc-dec05",
    movieId: movie.id,
    venueId: "v-bsc",
    showDate: "2026-12-05",
    showTime: "17:00",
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

describe("7-day weekly schedule browser", () => {
  it("computes 7 Asia/Dhaka days accurately", () => {
    const days = getDhakaWeekDates(NOW_UTC, 7);
    expect(days).toHaveLength(7);
    expect(days[0]).toEqual({ date: "2026-12-04", dayShort: "Fri", label: "Fri 04" });
    expect(days[6]).toEqual({ date: "2026-12-10", dayShort: "Thu", label: "Thu 10" });
  });

  it("handles /week overview, week:day drill-down, wmov date-filtered seat links, and unpublished days", async () => {
    const storage = new InMemoryStorageAdapter();
    await storage.upsertVenues(venues);
    await storage.upsertMovies([movie]);
    await storage.upsertShows(shows);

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
      fetchShows: vi.fn(async () => shows),
      fetchScheduleWindow: vi.fn(async () => 2),
      fetchShowAvailability: vi.fn(async (id: string) => makeAvail(id))
    } as unknown as KicholeClient;

    // Filter user 1001 to SKS only
    await handleTelegramUpdate({
      update: { message: { message_id: 1, from: { id: 1001 }, chat: { id: 1001, type: "private" }, text: "/branches SKS" } },
      storage,
      telegram,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    sentPayloads.length = 0;

    // 1. /week renders 7-day overview with week:day:* buttons
    await handleTelegramUpdate({
      update: { message: { message_id: 2, from: { id: 1001 }, chat: { id: 1001, type: "private" }, text: "/week" } },
      storage,
      telegram,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    const weekMsg = sentPayloads[0]?.body as {
      text: string;
      reply_markup?: { inline_keyboard: Array<Array<{ callback_data?: string }>> };
    };
    expect(weekMsg.text).toContain("Weekly Schedule (Next 7 Days)");
    const weekCbs = weekMsg.reply_markup?.inline_keyboard
      .flat()
      .map((b) => b.callback_data)
      .filter((x): x is string => Boolean(x));
    expect(weekCbs).toContain("week:day:2026-12-05");
    expect(weekCbs).toContain("week:day:2026-12-10");
    expect(weekCbs?.every((c) => c.length <= 64)).toBe(true);

    // 2. Tap week:day:2026-12-05 -> shows Resident Evil with wmov:2026-12-05:<movieId>
    sentPayloads.length = 0;
    await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-day5",
          from: { id: 1001 },
          data: "week:day:2026-12-05",
          message: { message_id: 2, chat: { id: 1001, type: "private" } }
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    const dayEdit = sentPayloads.find((p) => p.url.endsWith("/editMessageText"));
    const dayCbs = (dayEdit?.body.reply_markup as {
      inline_keyboard: Array<Array<{ callback_data?: string }>>;
    }).inline_keyboard
      .flat()
      .map((b) => b.callback_data)
      .filter((x): x is string => Boolean(x));
    expect(dayCbs).toContain(`wmov:2026-12-05:${movie.id}`);
    expect(dayCbs.every((c) => c.length <= 64)).toBe(true);

    // 3. Tap wmov:2026-12-05:<movieId> -> ONLY SKS 2026-12-05 showtime + middle seats + direct URL
    sentPayloads.length = 0;
    await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-wmov",
          from: { id: 1001 },
          data: `wmov:2026-12-05:${movie.id}`,
          message: { message_id: 2, chat: { id: 1001, type: "private" } }
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    const wmovEdit = sentPayloads.find((p) => p.url.endsWith("/editMessageText"));
    const wmovUrls = (wmovEdit?.body.reply_markup as {
      inline_keyboard: Array<Array<{ url?: string }>>;
    }).inline_keyboard
      .flat()
      .map((b) => b.url)
      .filter(Boolean);
    expect(wmovUrls).toContain("https://starcineplex.com/shows/s-sks-dec05/seats");
    expect(wmovUrls).not.toContain("https://starcineplex.com/shows/s-sks-dec06/seats");
    expect(wmovUrls).not.toContain("https://starcineplex.com/shows/s-bsc-dec05/seats");
    expect(String(wmovEdit?.body.text)).toContain("🟢");
    expect(String(wmovEdit?.body.text)).toContain("60/100");
    expect(String(wmovEdit?.body.text)).not.toContain("🎯");

    // 4. Tap unpublished day week:day:2026-12-09 -> clear explanation + 7 day tabs remain
    sentPayloads.length = 0;
    await handleTelegramUpdate({
      update: {
        callback_query: {
          id: "cb-day9",
          from: { id: 1001 },
          data: "week:day:2026-12-09",
          message: { message_id: 2, chat: { id: 1001, type: "private" } }
        }
      },
      storage,
      telegram,
      client,
      authorizedChatId: "1001",
      nowUtcMs: NOW_UTC
    });
    const day9Edit = sentPayloads.find((p) => p.url.endsWith("/editMessageText"));
    expect(String(day9Edit?.body.text)).toContain("No shows published by Star Cineplex for this date yet");
  });
});
