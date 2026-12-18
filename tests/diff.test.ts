import { describe, expect, it } from "vitest";
import { detectChanges } from "../src/core/diff.js";
import type {
  MonitorSettings,
  MovieRecord,
  ShowRecord,
  VenueRecord
} from "../src/core/types.js";

const NOW_UTC = Date.UTC(2026, 11, 4, 6, 0, 0); // 12:00 BST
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

const baseSettings: MonitorSettings = {
  enabled: true,
  intervalMinutes: 5,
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
};

function makeMovie(overrides: Partial<MovieRecord> = {}): MovieRecord {
  return {
    id: "m-1",
    slug: "dune-part-three",
    titleEn: "Dune: Part Three",
    titleBn: "Dune: Part Three",
    synopsisEn: "",
    posterUrl: "https://cdn.kichole.com/poster.jpg",
    trailerUrl: null,
    releaseDate: "2026-12-18",
    localReleaseDate: "2026-12-18",
    bdReleaseMode: "coming-soon",
    releaseClassification: "ComingSoon",
    language: "en",
    certificate: "",
    genres: ["sci-fi"],
    duration: 165,
    firstSeenAt: NOW_ISO,
    lastSeenAt: NOW_ISO,
    wasEverBookable: false,
    ...overrides
  };
}

function makeShow(overrides: Partial<ShowRecord> = {}): ShowRecord {
  return {
    id: "s-1",
    movieId: "m-1",
    venueId: "v-bsc",
    showDate: "2026-12-05",
    showTime: "18:00",
    format: "2D",
    language: "en",
    status: "Selling",
    salesChannel: "Both",
    totalSeats: 200,
    availableSeats: 180,
    onlineSeats: 200,
    cutoffMinutes: 60,
    minPriceBdt: 400,
    maxPriceBdt: 650,
    isBookable: true,
    firstSeenAt: NOW_ISO,
    lastSeenAt: NOW_ISO,
    lastBookableAt: NOW_ISO,
    ...overrides
  };
}

describe("detectChanges", () => {
  it("seeds silently on first run without emitting notifications", () => {
    const result = detectChanges({
      prevMovies: [],
      prevShows: [],
      currMovies: [makeMovie({ wasEverBookable: false })],
      currShows: [makeShow()],
      venues,
      settings: { ...baseSettings, isSeeded: false },
      isInitialSeed: true,
      nowUtcMs: NOW_UTC
    });

    expect(result.events).toHaveLength(0);
    expect(result.moviesToUpsert[0]?.wasEverBookable).toBe(true);
    expect(result.showsToUpsert).toHaveLength(1);
  });

  it("emits movie_bookable when a coming-soon movie gets its first bookable show", () => {
    const prevMovie = makeMovie({ wasEverBookable: false });
    const currMovie = makeMovie({
      bdReleaseMode: null,
      releaseClassification: "Released"
    });
    const show = makeShow({ id: "s-new" });

    const result = detectChanges({
      prevMovies: [prevMovie],
      prevShows: [],
      currMovies: [currMovie],
      currShows: [show],
      venues,
      settings: baseSettings,
      isInitialSeed: false,
      nowUtcMs: NOW_UTC
    });

    expect(result.events).toHaveLength(1);
    expect(result.events[0]?.eventType).toBe("movie_bookable");
    expect(result.events[0]?.shows.map((s) => s.id)).toEqual(["s-new"]);
  });

  it("emits new_showtimes containing ONLY the 5th showtime when 4 already exist", () => {
    const movie = makeMovie({
      bdReleaseMode: null,
      releaseClassification: "Released",
      wasEverBookable: true
    });
    const existing4 = [1, 2, 3, 4].map((n) =>
      makeShow({ id: `s-${n}`, showTime: `${10 + n}:00` })
    );
    const fifthShow = makeShow({ id: "s-5", showTime: "21:00" });

    const result = detectChanges({
      prevMovies: [movie],
      prevShows: existing4,
      currMovies: [movie],
      currShows: [...existing4, fifthShow],
      venues,
      settings: baseSettings,
      isInitialSeed: false,
      nowUtcMs: NOW_UTC
    });

    expect(result.events).toHaveLength(1);
    expect(result.events[0]?.eventType).toBe("new_showtimes");
    expect(result.events[0]?.shows.map((s) => s.id)).toEqual(["s-5"]);
  });

  it("emits show_reopened when a sold-out show becomes available again", () => {
    const movie = makeMovie({
      bdReleaseMode: null,
      releaseClassification: "Released",
      wasEverBookable: true
    });
    const soldOut = makeShow({ id: "s-1", availableSeats: 0, isBookable: false });
    const reopened = makeShow({ id: "s-1", availableSeats: 12, isBookable: true });

    const result = detectChanges({
      prevMovies: [movie],
      prevShows: [soldOut],
      currMovies: [movie],
      currShows: [reopened],
      venues,
      settings: baseSettings,
      isInitialSeed: false,
      nowUtcMs: NOW_UTC
    });

    expect(result.events).toHaveLength(1);
    expect(result.events[0]?.eventType).toBe("show_reopened");
    expect(result.events[0]?.shows[0]?.availableSeats).toBe(12);
  });

  it("prevents duplicate alerts on identical consecutive snapshots", () => {
    const movie = makeMovie({ wasEverBookable: true });
    const show = makeShow();

    const result = detectChanges({
      prevMovies: [movie],
      prevShows: [show],
      currMovies: [movie],
      currShows: [show],
      venues,
      settings: baseSettings,
      isInitialSeed: false,
      nowUtcMs: NOW_UTC
    });

    expect(result.events).toHaveLength(0);
    expect(result.showsToUpsert).toHaveLength(0);
  });

  it("filters notifications by preferredBranchIds while preserving all-branch DB state", () => {
    const movie = makeMovie({ wasEverBookable: true });
    const showBsc = makeShow({ id: "s-bsc", venueId: "v-bsc" });
    const showSks = makeShow({ id: "s-sks", venueId: "v-sks" });

    // Only BSC is preferred; SKS show is new
    const result1 = detectChanges({
      prevMovies: [movie],
      prevShows: [showBsc],
      currMovies: [movie],
      currShows: [showBsc, showSks],
      venues,
      settings: { ...baseSettings, preferredBranchIds: ["v-bsc"] },
      isInitialSeed: false,
      nowUtcMs: NOW_UTC
    });

    expect(result1.events).toHaveLength(0);
    // SKS show is still persisted so enabling SKS later won't flood old shows
    expect(result1.showsToUpsert.map((s) => s.id)).toEqual(["s-sks"]);
  });

  it("respects notifyComingSoon setting for newly announced movies", () => {
    const comingMovie = makeMovie({ id: "m-coming", wasEverBookable: false });

    const enabledRes = detectChanges({
      prevMovies: [],
      prevShows: [],
      currMovies: [comingMovie],
      currShows: [],
      venues,
      settings: { ...baseSettings, notifyComingSoon: true },
      isInitialSeed: false,
      nowUtcMs: NOW_UTC
    });
    expect(enabledRes.events).toHaveLength(1);
    expect(enabledRes.events[0]?.eventType).toBe("new_coming_soon");

    const disabledRes = detectChanges({
      prevMovies: [],
      prevShows: [],
      currMovies: [comingMovie],
      currShows: [],
      venues,
      settings: { ...baseSettings, notifyComingSoon: false },
      isInitialSeed: false,
      nowUtcMs: NOW_UTC
    });
    expect(disabledRes.events).toHaveLength(0);
  });
});
