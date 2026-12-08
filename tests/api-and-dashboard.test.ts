import { describe, expect, it, vi } from "vitest";
import { handleApiRequest, type ApiEnv } from "../src/api/routes.js";
import { getDhakaDateString } from "../src/core/bookability.js";
import type { KicholeClient } from "../src/core/kichole.js";
import type { MovieRecord, ShowRecord, VenueRecord } from "../src/core/types.js";
import { InMemoryStorageAdapter } from "../src/db/memory.js";
import { renderDashboardHtml } from "../src/ui/dashboard.js";

const NOW_ISO = "2026-12-04T06:00:00.000Z";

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

const movies: MovieRecord[] = [
  {
    id: "m-1",
    slug: "dune-part-three",
    titleEn: "Dune: Part Three",
    titleBn: "Dune",
    synopsisEn: "Arrakis saga",
    posterUrl: "https://cdn.kichole.com/dune.jpg",
    trailerUrl: "https://youtube.com/watch?v=test",
    releaseDate: "2026-12-18",
    localReleaseDate: "2026-12-18",
    bdReleaseMode: null,
    releaseClassification: "Released",
    language: "en",
    certificate: "PG-13",
    genres: ["sci-fi"],
    duration: 165,
    firstSeenAt: NOW_ISO,
    lastSeenAt: NOW_ISO,
    wasEverBookable: true
  }
];

const shows: ShowRecord[] = [
  {
    id: "s-1",
    movieId: "m-1",
    venueId: "v-bsc",
    showDate: getDhakaDateString(Date.now(), 1),
    showTime: "19:30",
    format: "2D",
    language: "en",
    status: "Selling",
    salesChannel: "Both",
    totalSeats: 200,
    availableSeats: 150,
    onlineSeats: 200,
    cutoffMinutes: 60,
    minPriceBdt: 400,
    maxPriceBdt: 650,
    isBookable: true,
    firstSeenAt: NOW_ISO,
    lastSeenAt: NOW_ISO,
    lastBookableAt: NOW_ISO
  }
];

function makeClient(): KicholeClient {
  return {
    fetchVenues: vi.fn(async () => venues),
    fetchMovies: vi.fn(async () => movies),
    fetchShows: vi.fn(async () => shows),
    fetchScheduleWindow: vi.fn(async () => 2),
    fetchShowAvailability: vi.fn(async (showId: string) => ({
      showId,
      availableSeats: 4,
      seats: [
        { seatId: "G08", row: "G", column: 8, label: "G08", category: "premium", status: "Available" },
        { seatId: "G09", row: "G", column: 9, label: "G09", category: "premium", status: "Available" },
        { seatId: "G10", row: "G", column: 10, label: "G10", category: "premium", status: "Available" },
        { seatId: "G11", row: "G", column: 11, label: "G11", category: "premium", status: "Available" }
      ]
    }))
  } as unknown as KicholeClient;
}

const env: ApiEnv = {
  TELEGRAM_BOT_TOKEN: "secret-bot-token",
  TELEGRAM_CHAT_ID: "1001",
  DASHBOARD_ADMIN_TOKEN: "super-secret-admin-token"
};

describe("Dashboard UI & API routes", () => {
  it("renders dashboard HTML with all 4 sections and no secret leaks", () => {
    const html = renderDashboardHtml();
    expect(html).toContain("Star Cineplex");
    expect(html).toContain("Overview");
    expect(html).toContain("Movies &amp; Showtimes");
    expect(html).toContain("Notification History");
    expect(html).toContain("Settings");
    expect(html).not.toContain("secret-bot-token");
  });

  it("serves GET /api/overview, /api/movies, /api/notifications, /api/settings without leaking secrets", async () => {
    const storage = new InMemoryStorageAdapter();
    await storage.upsertVenues(venues);
    await storage.upsertMovies(movies);
    await storage.upsertShows(shows);

    const client = makeClient();

    const ovRes = await handleApiRequest(
      new Request("https://example.com/api/overview"),
      env,
      storage,
      client,
      null
    );
    expect(ovRes.status).toBe(200);
    const ovText = await ovRes.text();
    expect(ovText).not.toContain("secret-bot-token");
    expect(ovText).not.toContain("super-secret-admin-token");
    const ovJson = JSON.parse(ovText);
    expect(ovJson.counts.bookableMovies).toBe(1);
    expect(ovJson.counts.bookableShows).toBe(1);

    const movRes = await handleApiRequest(
      new Request("https://example.com/api/movies"),
      env,
      storage,
      client,
      null
    );
    expect(movRes.status).toBe(200);
    const movJson = (await movRes.json()) as {
      movies: Array<{
        releaseStatus: string;
        showsByBranch: Array<{ shows: Array<{ bookingUrl: string }> }>;
      }>;
    };
    expect(movJson.movies[0]?.releaseStatus).toBe("bookable");
    expect(movJson.movies[0]?.showsByBranch[0]?.shows[0]?.bookingUrl).toBe(
      "https://starcineplex.com/shows/s-1/seats"
    );

    const notifRes = await handleApiRequest(
      new Request("https://example.com/api/notifications"),
      env,
      storage,
      client,
      null
    );
    expect(notifRes.status).toBe(200);

    const setRes = await handleApiRequest(
      new Request("https://example.com/api/settings"),
      env,
      storage,
      client,
      null
    );
    expect(setRes.status).toBe(200);
  });

  it("enforces Bearer auth on PATCH /api/settings and POST /api/check", async () => {
    const storage = new InMemoryStorageAdapter();
    await storage.upsertVenues(venues);
    const client = makeClient();

    // Missing token -> 401
    const unauth = await handleApiRequest(
      new Request("https://example.com/api/settings", {
        method: "PATCH",
        body: JSON.stringify({ enabled: false })
      }),
      env,
      storage,
      client,
      null
    );
    expect(unauth.status).toBe(401);

    // Valid token -> updates interval to 1m (Turbo), seatCount to 3 & branch filter
    const okPatch = await handleApiRequest(
      new Request("https://example.com/api/settings", {
        method: "PATCH",
        headers: { Authorization: "Bearer super-secret-admin-token" },
        body: JSON.stringify({
          intervalMinutes: 1,
          preferredSeatCount: 3,
          preferredBranchIds: ["v-bsc"]
        })
      }),
      env,
      storage,
      client,
      null
    );
    expect(okPatch.status).toBe(200);
    const updated = (await okPatch.json()) as {
      settings: {
        intervalMinutes: number;
        preferredSeatCount: number;
        preferredBranchIds: string[];
      };
    };
    expect(updated.settings.intervalMinutes).toBe(1);
    expect(updated.settings.preferredSeatCount).toBe(3);
    expect(updated.settings.preferredBranchIds).toEqual(["v-bsc"]);

    // GET /api/shows/s-1/best-seats uses updated preferredSeatCount (3)
    const seatsRes = await handleApiRequest(
      new Request("https://example.com/api/shows/s-1/best-seats"),
      env,
      storage,
      client,
      null
    );
    expect(seatsRes.status).toBe(200);
    const seatsJson = (await seatsRes.json()) as {
      ok: boolean;
      seatCount: number;
      bestOptions: Array<{ labels: string[] }>;
    };
    expect(seatsJson.ok).toBe(true);
    expect(seatsJson.seatCount).toBe(3);
    expect(seatsJson.bestOptions[0]?.labels).toHaveLength(3);

    // Selecting all branches normalizes to []
    const allPatch = await handleApiRequest(
      new Request("https://example.com/api/settings", {
        method: "PATCH",
        headers: { Authorization: "Bearer super-secret-admin-token" },
        body: JSON.stringify({
          preferredBranchIds: ["v-bsc", "v-sks"]
        })
      }),
      env,
      storage,
      client,
      null
    );
    const allJson = (await allPatch.json()) as {
      settings: { preferredBranchIds: string[] };
    };
    expect(allJson.settings.preferredBranchIds).toEqual([]);

    // POST /api/check without auth -> 401; with auth -> 200
    const unauthCheck = await handleApiRequest(
      new Request("https://example.com/api/check", { method: "POST" }),
      env,
      storage,
      client,
      null
    );
    expect(unauthCheck.status).toBe(401);

    const okCheck = await handleApiRequest(
      new Request("https://example.com/api/check", {
        method: "POST",
        headers: { Authorization: "Bearer super-secret-admin-token" }
      }),
      env,
      storage,
      client,
      null
    );
    expect(okCheck.status).toBe(200);
    const okCheckJson = (await okCheck.json()) as { ok: boolean };
    expect(okCheckJson.ok).toBe(true);
  });
});
