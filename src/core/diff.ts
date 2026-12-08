import {
  buildMovieUrl,
  buildShowBookingUrl,
  getDhakaDateString,
  isComingSoonMovie
} from "./bookability.js";
import type {
  DetectedEvent,
  EventType,
  MonitorSettings,
  MovieRecord,
  ShowRecord,
  VenueRecord
} from "./types.js";

export interface DetectChangesInput {
  prevMovies: MovieRecord[];
  prevShows: ShowRecord[];
  currMovies: MovieRecord[];
  currShows: ShowRecord[];
  venues: VenueRecord[];
  settings: MonitorSettings;
  isInitialSeed: boolean;
  nowUtcMs: number;
}

export interface DetectChangesOutput {
  moviesToUpsert: MovieRecord[];
  showsToUpsert: ShowRecord[];
  expiredShowIdsToPrune: string[];
  events: DetectedEvent[];
  bookableShowsCount: number;
}

const EVENT_PRIORITY: Record<EventType, number> = {
  movie_bookable: 0,
  show_reopened: 1,
  new_showtimes: 2,
  new_coming_soon: 3
};

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function buildDedupeKey(
  eventType: EventType,
  movieId: string,
  shows: ShowRecord[]
): string {
  if (eventType === "new_coming_soon") {
    return `${eventType}:${movieId}`;
  }
  const sortedIds = shows.map((s) => s.id).sort();
  if (sortedIds.length <= 3) {
    return `${eventType}:${movieId}:${sortedIds.join(",")}`;
  }
  return `${eventType}:${movieId}:${sortedIds.length}:${fnv1aHex(sortedIds.join(","))}`;
}

function sortShowsChronologically(shows: ShowRecord[]): ShowRecord[] {
  return [...shows].sort((a, b) => {
    if (a.showDate !== b.showDate) {
      return a.showDate.localeCompare(b.showDate);
    }
    if (a.showTime !== b.showTime) {
      return a.showTime.localeCompare(b.showTime);
    }
    return a.id.localeCompare(b.id);
  });
}

function buildVenuesSubset(
  shows: ShowRecord[],
  venueMap: Map<string, VenueRecord>
): Record<string, VenueRecord> {
  const result: Record<string, VenueRecord> = {};
  for (const show of shows) {
    const venue = venueMap.get(show.venueId);
    if (venue) {
      result[venue.id] = venue;
    }
  }
  return result;
}

function moviesDiffer(a: MovieRecord, b: MovieRecord): boolean {
  return (
    a.slug !== b.slug ||
    a.titleEn !== b.titleEn ||
    a.titleBn !== b.titleBn ||
    a.synopsisEn !== b.synopsisEn ||
    a.posterUrl !== b.posterUrl ||
    a.trailerUrl !== b.trailerUrl ||
    a.releaseDate !== b.releaseDate ||
    a.localReleaseDate !== b.localReleaseDate ||
    a.bdReleaseMode !== b.bdReleaseMode ||
    a.releaseClassification !== b.releaseClassification ||
    a.language !== b.language ||
    a.certificate !== b.certificate ||
    a.duration !== b.duration ||
    a.wasEverBookable !== b.wasEverBookable ||
    a.genres.join(",") !== b.genres.join(",")
  );
}

function showsDiffer(a: ShowRecord, b: ShowRecord): boolean {
  return (
    a.movieId !== b.movieId ||
    a.venueId !== b.venueId ||
    a.showDate !== b.showDate ||
    a.showTime !== b.showTime ||
    a.format !== b.format ||
    a.language !== b.language ||
    a.status !== b.status ||
    a.salesChannel !== b.salesChannel ||
    a.totalSeats !== b.totalSeats ||
    a.availableSeats !== b.availableSeats ||
    a.onlineSeats !== b.onlineSeats ||
    a.cutoffMinutes !== b.cutoffMinutes ||
    a.minPriceBdt !== b.minPriceBdt ||
    a.maxPriceBdt !== b.maxPriceBdt ||
    a.isBookable !== b.isBookable
  );
}

function summarizeShows(
  shows: ShowRecord[],
  venueMap: Map<string, VenueRecord>
): string {
  const branchCodes = Array.from(
    new Set(shows.map((s) => venueMap.get(s.venueId)?.shortCode ?? s.venueId))
  );
  const dates = Array.from(new Set(shows.map((s) => s.showDate))).sort();
  return `${shows.length} show(s) across ${branchCodes.join(", ")} (${dates.join(", ")})`;
}

export function detectChanges(input: DetectChangesInput): DetectChangesOutput {
  const {
    prevMovies,
    prevShows,
    currMovies,
    currShows,
    venues,
    settings,
    isInitialSeed,
    nowUtcMs
  } = input;

  const nowIso = new Date(nowUtcMs).toISOString();
  const prevMovieMap = new Map(prevMovies.map((m) => [m.id, m]));
  const prevShowMap = new Map(prevShows.map((s) => [s.id, s]));
  const venueMap = new Map(venues.map((v) => [v.id, v]));

  // Group current shows by movieId (all branches, so full state is always preserved)
  const currBookableByMovieAll = new Map<string, ShowRecord[]>();
  let bookableShowsCount = 0;

  for (const show of currShows) {
    if (show.isBookable) {
      bookableShowsCount++;
      const list = currBookableByMovieAll.get(show.movieId) ?? [];
      list.push(show);
      currBookableByMovieAll.set(show.movieId, list);
    }
  }

  // Merge movie state across all branches
  const mergedMovieMap = new Map<string, MovieRecord>();
  const moviesToUpsert: MovieRecord[] = [];

  for (const curr of currMovies) {
    const prev = prevMovieMap.get(curr.id);
    const hasBookableNow = (currBookableByMovieAll.get(curr.id)?.length ?? 0) > 0;
    const merged: MovieRecord = {
      ...curr,
      firstSeenAt: prev?.firstSeenAt ?? curr.firstSeenAt ?? nowIso,
      lastSeenAt: nowIso,
      wasEverBookable: Boolean(prev?.wasEverBookable || hasBookableNow)
    };
    mergedMovieMap.set(merged.id, merged);

    if (!prev || moviesDiffer(prev, merged)) {
      moviesToUpsert.push(merged);
    }
  }

  // Merge show state across all branches
  const showsToUpsert: ShowRecord[] = [];
  for (const curr of currShows) {
    const prev = prevShowMap.get(curr.id);
    const merged: ShowRecord = {
      ...curr,
      firstSeenAt: prev?.firstSeenAt ?? curr.firstSeenAt ?? nowIso,
      lastSeenAt: nowIso,
      lastBookableAt: curr.isBookable
        ? nowIso
        : (prev?.lastBookableAt ?? null)
    };
    if (!prev || showsDiffer(prev, merged)) {
      showsToUpsert.push(merged);
    }
  }

  // Prune past shows (before today in Asia/Dhaka) or shows no longer returned by API
  const todayDhaka = getDhakaDateString(nowUtcMs, 0);
  const currShowIdSet = new Set(currShows.map((s) => s.id));
  const expiredShowIdsToPrune: string[] = [];
  for (const prev of prevShows) {
    if (
      prev.showDate < todayDhaka ||
      (currShows.length > 0 && !currShowIdSet.has(prev.id))
    ) {
      expiredShowIdsToPrune.push(prev.id);
    }
  }

  // On first run, seed silently without generating notification spam
  if (isInitialSeed) {
    return {
      moviesToUpsert,
      showsToUpsert,
      expiredShowIdsToPrune,
      events: [],
      bookableShowsCount
    };
  }

  const branchFilter =
    settings.preferredBranchIds.length > 0
      ? new Set(settings.preferredBranchIds)
      : null;

  const events: DetectedEvent[] = [];

  // Group current shows by movieId within allowed branches
  const currShowsByMovie = new Map<string, ShowRecord[]>();
  for (const show of currShows) {
    if (branchFilter && !branchFilter.has(show.venueId)) {
      continue;
    }
    const list = currShowsByMovie.get(show.movieId) ?? [];
    list.push(show);
    currShowsByMovie.set(show.movieId, list);
  }

  // Evaluate show-level events per movie
  for (const [movieId, movieShows] of currShowsByMovie.entries()) {
    const movie = mergedMovieMap.get(movieId);
    if (!movie) {
      continue;
    }

    const prevMovie = prevMovieMap.get(movieId);
    const newlyBookableShows: ShowRecord[] = [];
    const reopenedShows: ShowRecord[] = [];

    for (const currShow of movieShows) {
      if (!currShow.isBookable) {
        continue;
      }
      const prevShow = prevShowMap.get(currShow.id);
      if (!prevShow) {
        newlyBookableShows.push(currShow);
      } else if (!prevShow.isBookable) {
        reopenedShows.push(currShow);
      }
    }

    if (newlyBookableShows.length > 0) {
      const sortedNew = sortShowsChronologically(newlyBookableShows);
      const wasAlreadyBookable = Boolean(prevMovie?.wasEverBookable);

      if (!wasAlreadyBookable) {
        const primaryShow = sortedNew[0]!;
        events.push({
          dedupeKey: buildDedupeKey("movie_bookable", movie.id, sortedNew),
          eventType: "movie_bookable",
          movie,
          shows: sortedNew,
          venuesById: buildVenuesSubset(sortedNew, venueMap),
          bookingUrl: buildShowBookingUrl(primaryShow.id),
          summary: `Tickets now bookable: ${summarizeShows(sortedNew, venueMap)}`
        });
      } else if (settings.notifyNewShowtime) {
        const primaryShow = sortedNew[0]!;
        events.push({
          dedupeKey: buildDedupeKey("new_showtimes", movie.id, sortedNew),
          eventType: "new_showtimes",
          movie,
          shows: sortedNew,
          venuesById: buildVenuesSubset(sortedNew, venueMap),
          bookingUrl: buildShowBookingUrl(primaryShow.id),
          summary: `New showtime(s) added: ${summarizeShows(sortedNew, venueMap)}`
        });
      }
    }

    if (reopenedShows.length > 0 && settings.notifyReopened) {
      const sortedReopened = sortShowsChronologically(reopenedShows);
      const primaryShow = sortedReopened[0]!;
      events.push({
        dedupeKey: buildDedupeKey("show_reopened", movie.id, sortedReopened),
        eventType: "show_reopened",
        movie,
        shows: sortedReopened,
        venuesById: buildVenuesSubset(sortedReopened, venueMap),
        bookingUrl: buildShowBookingUrl(primaryShow.id),
        summary: `Previously unavailable show(s) reopened: ${summarizeShows(sortedReopened, venueMap)}`
      });
    }
  }

  // Evaluate newly announced Coming Soon movies
  if (settings.notifyComingSoon) {
    for (const currMovie of currMovies) {
      const prevMovie = prevMovieMap.get(currMovie.id);
      if (prevMovie) {
        continue;
      }
      const hasAnyBookableShow =
        (currBookableByMovieAll.get(currMovie.id)?.length ?? 0) > 0;
      if (!hasAnyBookableShow && isComingSoonMovie(currMovie)) {
        const merged = mergedMovieMap.get(currMovie.id) ?? currMovie;
        events.push({
          dedupeKey: buildDedupeKey("new_coming_soon", merged.id, []),
          eventType: "new_coming_soon",
          movie: merged,
          shows: [],
          venuesById: {},
          bookingUrl: buildMovieUrl(merged.slug),
          summary: `Newly announced Coming Soon: ${merged.titleEn}`
        });
      }
    }
  }

  events.sort(
    (a, b) => EVENT_PRIORITY[a.eventType] - EVENT_PRIORITY[b.eventType]
  );

  return {
    moviesToUpsert,
    showsToUpsert,
    expiredShowIdsToPrune,
    events,
    bookableShowsCount
  };
}
