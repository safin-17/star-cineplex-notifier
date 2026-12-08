import {
  DEFAULT_CUTOFF_MINUTES,
  KICHOLE_API_BASE,
  STAR_CINEPLEX_ORG_ID
} from "./constants.js";
import { isShowBookable } from "./bookability.js";
import type {
  LocalizedText,
  MovieRecord,
  RawMovie,
  RawScheduleWindow,
  RawShow,
  RawShowAvailability,
  RawVenue,
  ShowRecord,
  VenueRecord
} from "./types.js";

export interface KicholeClientOptions {
  baseUrl?: string;
  orgId?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  maxRetries?: number;
}

function readLocalized(
  val: LocalizedText | string | null | undefined,
  lang: "en" | "bn"
): string {
  if (!val) {
    return "";
  }
  if (typeof val === "string") {
    return val.trim();
  }
  const primary = val[lang];
  const fallback = lang === "en" ? val.bn : val.en;
  return (primary ?? fallback ?? "").trim();
}

function paisaToBdt(paisa: number | null | undefined): number | null {
  if (typeof paisa !== "number" || !Number.isFinite(paisa)) {
    return null;
  }
  return Math.round(paisa / 100);
}

export class KicholeClient {
  private readonly baseUrl: string;
  private readonly orgId: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;

  constructor(options: KicholeClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? KICHOLE_API_BASE).replace(/\/+$/, "");
    this.orgId = options.orgId ?? STAR_CINEPLEX_ORG_ID;
    this.fetchFn =
      options.fetchFn ??
      ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.maxRetries = options.maxRetries ?? 2;
  }

  private async getJson<T>(path: string): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    let lastError: unknown;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const res = await this.fetchFn(url, {
          method: "GET",
          headers: {
            Accept: "application/json",
            "User-Agent": "StarCineplexNotifier/1.0"
          },
          signal: AbortSignal.timeout(this.timeoutMs)
        });

        if (res.ok) {
          return (await res.json()) as T;
        }

        const retryable = res.status >= 500 || res.status === 429;
        const bodyPreview = await res.text().catch(() => "");
        const err = new Error(
          `Kichole GET ${path} failed with HTTP ${res.status}: ${bodyPreview.slice(0, 200)}`
        );
        if (!retryable || attempt === this.maxRetries) {
          throw err;
        }
        lastError = err;
      } catch (err) {
        lastError = err;
        if (attempt === this.maxRetries) {
          throw err;
        }
      }

      const backoffMs = 250 * (attempt + 1);
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }

    throw lastError instanceof Error
      ? lastError
      : new Error(`Kichole GET ${path} failed`);
  }

  async fetchVenues(nowIso = new Date().toISOString()): Promise<VenueRecord[]> {
    const raw = await this.getJson<RawVenue[]>("/catalog/api/venues");
    return raw
      .filter((v) => !v.ownerOrgId || v.ownerOrgId === this.orgId)
      .map((v) => ({
        id: v.id,
        shortCode: (v.shortCode ?? v.slug).trim().toUpperCase(),
        nameEn: readLocalized(v.name, "en") || v.slug,
        nameBn: readLocalized(v.name, "bn") || readLocalized(v.name, "en") || v.slug,
        slug: v.slug,
        cityName: (v.cityName ?? "").trim(),
        addressEn: readLocalized(v.address, "en"),
        isActive: v.isActive !== false,
        updatedAt: nowIso
      }));
  }

  async fetchMovies(nowIso = new Date().toISOString()): Promise<MovieRecord[]> {
    const raw = await this.getJson<RawMovie[]>(
      `/catalog/api/movies?orgId=${encodeURIComponent(this.orgId)}`
    );
    return raw.map((m) => {
      const trailer = (m.trailerUrl ?? "").trim();
      return {
        id: m.id,
        slug: m.slug,
        titleEn: readLocalized(m.title, "en") || m.slug,
        titleBn:
          readLocalized(m.title, "bn") || readLocalized(m.title, "en") || m.slug,
        synopsisEn: readLocalized(m.synopsis, "en"),
        posterUrl: m.posterUrl ?? null,
        trailerUrl: trailer.length > 0 ? trailer : null,
        releaseDate: m.releaseDate ?? null,
        localReleaseDate: m.localReleaseDate ?? null,
        bdReleaseMode: m.bdReleaseMode ?? null,
        releaseClassification: m.releaseClassification ?? "Unset",
        language: m.language ?? "",
        certificate: (m.certificate ?? "").trim(),
        genres: Array.isArray(m.genres) ? m.genres : [],
        duration: typeof m.duration === "number" ? m.duration : 0,
        firstSeenAt: nowIso,
        lastSeenAt: nowIso,
        wasEverBookable: false
      };
    });
  }

  async fetchShows(nowUtcMs = Date.now()): Promise<ShowRecord[]> {
    const nowIso = new Date(nowUtcMs).toISOString();
    const raw = await this.getJson<RawShow[]>(
      `/inventory/api/shows?orgId=${encodeURIComponent(this.orgId)}`
    );
    return raw
      .filter((s) => !s.ownerOrgId || s.ownerOrgId === this.orgId)
      .map((s) => {
        const status = (s.status ?? "").trim();
        const salesChannel = (
          s.effectiveSalesChannel ??
          s.salesChannel ??
          ""
        ).trim();
        const totalSeats = Number(s.totalSeats ?? 0);
        const availableSeats = Number(s.availableSeats ?? 0);
        const onlineSeats = Number(s.onlineSeats ?? 0);
        const cutoffMinutes = Number(
          s.effectiveOnlineSalesCutoffMinutes ??
            s.onlineSalesCutoffMinutes ??
            DEFAULT_CUTOFF_MINUTES
        );
        const bookable = isShowBookable(
          {
            status,
            salesChannel,
            onlineSeats,
            availableSeats,
            showDate: s.date,
            showTime: s.time,
            cutoffMinutes
          },
          nowUtcMs
        );

        return {
          id: s.id,
          movieId: s.movieId,
          venueId: s.venueId,
          showDate: s.date,
          showTime: s.time,
          format: (s.format ?? "2D").trim() || "2D",
          language: (s.language ?? "en").trim() || "en",
          status,
          salesChannel,
          totalSeats,
          availableSeats,
          onlineSeats,
          cutoffMinutes,
          minPriceBdt: paisaToBdt(s.priceRange?.minPaisa),
          maxPriceBdt: paisaToBdt(s.priceRange?.maxPaisa),
          isBookable: bookable,
          firstSeenAt: nowIso,
          lastSeenAt: nowIso,
          lastBookableAt: bookable ? nowIso : null
        };
      });
  }

  async fetchScheduleWindow(): Promise<number | null> {
    try {
      const data = await this.getJson<RawScheduleWindow>(
        `/ticketing/api/orgs/${encodeURIComponent(this.orgId)}/online-schedule-window`
      );
      return typeof data.visibilityHorizonDays === "number"
        ? data.visibilityHorizonDays
        : null;
    } catch {
      return null;
    }
  }

  async fetchShowAvailability(
    showId: string
  ): Promise<RawShowAvailability | null> {
    try {
      return await this.getJson<RawShowAvailability>(
        `/inventory/api/shows/${encodeURIComponent(showId)}/availability`
      );
    } catch {
      return null;
    }
  }
}
