import { describe, expect, it } from "vitest";
import {
  buildMovieUrl,
  buildShowBookingUrl,
  formatDateDdMm,
  formatDateDdMmYyyy,
  formatHumanDateLabel,
  formatPriceBdt,
  formatTime12h,
  isComingSoonMovie,
  isShowBookable,
  parseDhakaDateTimeToUtcMs
} from "../src/core/bookability.js";

describe("bookability & formatting", () => {
  it("parses Asia/Dhaka date and time to UTC ms accurately", () => {
    // 2026-12-04 18:00 BST (UTC+6) == 2026-12-04T12:00:00.000Z
    const utcMs = parseDhakaDateTimeToUtcMs("2026-12-04", "18:00");
    expect(utcMs).toBe(Date.UTC(2026, 11, 4, 12, 0, 0, 0));
  });

  it("evaluates Selling + Both/Online + seats > 0 + before 60-min cutoff as bookable", () => {
    const baseShow = {
      status: "Selling",
      salesChannel: "Both",
      onlineSeats: 100,
      availableSeats: 50,
      showDate: "2026-12-04",
      showTime: "18:00",
      cutoffMinutes: 60
    };

    // 61 minutes before 18:00 BST => 16:59 BST => 10:59 UTC
    const beforeCutoff = Date.UTC(2026, 11, 4, 10, 59, 0);
    expect(isShowBookable(baseShow, beforeCutoff)).toBe(true);

    // 59 minutes before 18:00 BST => 17:01 BST => 11:01 UTC
    const afterCutoff = Date.UTC(2026, 11, 4, 11, 1, 0);
    expect(isShowBookable(baseShow, afterCutoff)).toBe(false);
  });

  it("rejects CounterOnly, zero availableSeats, and zero onlineSeats", () => {
    const validNow = Date.UTC(2026, 11, 4, 9, 0, 0);
    const baseShow = {
      status: "Selling",
      salesChannel: "Both",
      onlineSeats: 100,
      availableSeats: 50,
      showDate: "2026-12-04",
      showTime: "18:00",
      cutoffMinutes: 60
    };

    expect(
      isShowBookable({ ...baseShow, salesChannel: "CounterOnly" }, validNow)
    ).toBe(false);
    expect(
      isShowBookable({ ...baseShow, availableSeats: 0 }, validNow)
    ).toBe(false);
    expect(
      isShowBookable({ ...baseShow, onlineSeats: 0 }, validNow)
    ).toBe(false);
    expect(
      isShowBookable({ ...baseShow, status: "Cancelled" }, validNow)
    ).toBe(false);
  });

  it("identifies coming soon movies and formats URLs, prices, and 12h times", () => {
    expect(
      isComingSoonMovie({
        bdReleaseMode: "coming-soon",
        releaseClassification: "Unset"
      })
    ).toBe(true);
    expect(
      isComingSoonMovie({
        bdReleaseMode: null,
        releaseClassification: "ComingSoon"
      })
    ).toBe(true);
    expect(
      isComingSoonMovie({
        bdReleaseMode: null,
        releaseClassification: "Released"
      })
    ).toBe(false);

    expect(buildShowBookingUrl("show-123")).toBe(
      "https://starcineplex.com/shows/show-123/seats"
    );
    expect(buildMovieUrl("dune-part-three")).toBe(
      "https://starcineplex.com/movies/dune-part-three"
    );
    expect(formatTime12h("00:15")).toBe("12:15 AM");
    expect(formatTime12h("14:30")).toBe("2:30 PM");
    expect(formatPriceBdt(400, 650)).toBe("BDT 400–650");
    expect(formatPriceBdt(500, 500)).toBe("BDT 500");
    expect(formatPriceBdt(null, null)).toBeNull();

    expect(formatDateDdMm("2026-12-08")).toBe("08/12");
    expect(formatDateDdMmYyyy("2026-12-18")).toBe("18/12/2026");
    const dec08Utc = Date.UTC(2026, 11, 8, 9, 0, 0);
    expect(formatHumanDateLabel("2026-12-08", dec08Utc)).toBe("Today");
    expect(formatHumanDateLabel("2026-12-09", dec08Utc)).toBe("Tomorrow");
    expect(formatHumanDateLabel("2026-12-10", dec08Utc)).toBe("Thu 10/12");
  });
});
