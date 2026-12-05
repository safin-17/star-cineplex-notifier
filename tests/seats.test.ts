import { describe, expect, it } from "vitest";
import { findBestMiddleSeats } from "../src/core/seats.js";
import type { RawSeat, RawShowAvailability } from "../src/core/types.js";

function makeHallSeats(): RawSeat[] {
  const rows = ["A", "B", "C", "D", "E", "F", "G", "H"];
  const seats: RawSeat[] = [];
  for (const row of rows) {
    // Left wing: cols 1..3, aisle at 4..5, Center wing: cols 6..15, aisle at 16..17, Right wing: cols 18..20
    const cols = [1, 2, 3, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 18, 19, 20];
    for (const col of cols) {
      seats.push({
        seatId: `${row}${col}`,
        row,
        column: col,
        label: `${row}${String(col).padStart(2, "0")}`,
        category: row === "E" ? "semi-recliner" : "premium",
        status: "Available",
        wheelchair: false,
        onlineLocked: false,
        onlineHold: false
      });
    }
  }
  return seats;
}

describe("findBestMiddleSeats", () => {
  it("picks center-middle seats (~62% back) over front row A or edge seats", () => {
    const avail: RawShowAvailability = {
      showId: "show-1",
      availableSeats: 128,
      seats: makeHallSeats()
    };

    const res = findBestMiddleSeats(avail, 2);
    expect(res.bestOptions.length).toBe(2);
    // Ideal row for 8 rows (0..7) is round(7 * 0.62) = 4 => Row E; center cols around 10.5 => cols 10, 11
    expect(res.bestOptions[0]?.row).toBe("E");
    expect(res.bestOptions[0]?.labels).toEqual(["E10", "E11"]);
    expect(res.bestOptions[0]?.category).toBe("semi-recliner");
    // Second option is from a distinct nearby middle row (D or F)
    expect(["D", "F"]).toContain(res.bestOptions[1]?.row);
  });

  it("never joins seats across an aisle gap (col 3 -> col 6)", () => {
    const seats = makeHallSeats().map((s) => {
      // Block center wing cols 6..15 in all rows so only cols 1..3 and 18..20 remain,
      // and block col 1 and 20 so only col 2,3 and 18,19 remain; also block col 2 so col 3 & 6 would be adjacent in array if not checked
      if (s.column >= 6 && s.column <= 15) {
        return { ...s, status: "Booked" };
      }
      if (s.column === 1 || s.column === 2 || s.column === 18 || s.column === 19 || s.column === 20) {
        return { ...s, status: "Booked" };
      }
      return s;
    });

    // Only col 3 is available in every row; even if we unblock col 6, 3 and 6 must not pair
    const withCol6 = seats.map((s) =>
      s.column === 6 ? { ...s, status: "Available" } : s
    );
    const res = findBestMiddleSeats(
      { showId: "show-aisle", availableSeats: 16, seats: withCol6 },
      2
    );
    expect(res.bestOptions).toEqual([]);
  });

  it("excludes Booked, wheelchair, onlineLocked, and onlineHold seats", () => {
    const seats = makeHallSeats().map((s) => {
      if (s.row === "E" && s.column === 10) return { ...s, wheelchair: true };
      if (s.row === "E" && s.column === 11) return { ...s, onlineLocked: true };
      if (s.row === "E" && s.column === 9) return { ...s, onlineHold: true };
      return s;
    });

    const res = findBestMiddleSeats(
      { showId: "show-excl", availableSeats: 100, seats },
      2
    );
    expect(res.bestOptions[0]?.labels).not.toContain("E10");
    expect(res.bestOptions[0]?.labels).not.toContain("E11");
    expect(res.bestOptions[0]?.labels).not.toContain("E09");
  });

  it("supports 3 and 4 contiguous seats", () => {
    const avail: RawShowAvailability = {
      showId: "show-4",
      availableSeats: 128,
      seats: makeHallSeats()
    };

    const res4 = findBestMiddleSeats(avail, 4);
    expect(res4.seatCount).toBe(4);
    expect(res4.bestOptions[0]?.labels).toHaveLength(4);
    expect(res4.bestOptions[0]?.row).toBe("E");
    expect(res4.bestOptions[0]?.labels).toEqual(["E09", "E10", "E11", "E12"]);
  });
});
