import type {
  RawSeat,
  RawShowAvailability,
  SeatBlockOption
} from "./types.js";

export interface SeatRecommendationResult {
  showId: string;
  seatCount: number;
  totalAvailable: number;
  bestOptions: SeatBlockOption[];
}

function isSeatSelectable(seat: RawSeat): boolean {
  const status = (seat.status ?? "").trim().toLowerCase();
  if (status !== "available") return false;
  if (seat.wheelchair === true) return false;
  if (seat.onlineLocked === true) return false;
  if (seat.onlineHold === true) return false;
  return true;
}

/**
 * Finds the best contiguous side-by-side seats in the center-middle section of the hall.
 * - Rows are ordered A (front/screen) -> Z (back); ideal row is ~62% back from the screen.
 * - Columns must be strictly contiguous (col[i] === col[i-1] + 1) with the same category
 *   so blocks never span across walking aisles.
 */
export function findBestMiddleSeats(
  availability: RawShowAvailability,
  requestedSeatCount = 2
): SeatRecommendationResult {
  const seatCount = Math.min(6, Math.max(1, Math.trunc(requestedSeatCount || 2)));
  const allSeats = Array.isArray(availability.seats) ? availability.seats : [];

  if (allSeats.length === 0) {
    return {
      showId: availability.showId,
      seatCount,
      totalAvailable: availability.availableSeats ?? 0,
      bestOptions: []
    };
  }

  const rowSet = new Set<string>();
  let minCol = Infinity;
  let maxCol = -Infinity;

  for (const s of allSeats) {
    if (s.row) rowSet.add(s.row.trim().toUpperCase());
    if (Number.isFinite(s.column)) {
      if (s.column < minCol) minCol = s.column;
      if (s.column > maxCol) maxCol = s.column;
    }
  }

  const rows = Array.from(rowSet).sort((a, b) => a.localeCompare(b));
  const rowIndexMap = new Map(rows.map((r, idx) => [r, idx]));
  const idealRowIdx = Math.round((rows.length - 1) * 0.62);
  const midCol = (minCol + maxCol) / 2;
  const colHalfSpan = Math.max(1, (maxCol - minCol) / 2);
  const rowSpan = Math.max(1, rows.length - 1);

  const availByRow = new Map<string, RawSeat[]>();
  let totalAvailable = 0;

  for (const s of allSeats) {
    if (!isSeatSelectable(s)) continue;
    totalAvailable++;
    const r = s.row.trim().toUpperCase();
    const list = availByRow.get(r) ?? [];
    list.push(s);
    availByRow.set(r, list);
  }

  const candidates: SeatBlockOption[] = [];

  for (const [row, rowSeats] of availByRow.entries()) {
    const sorted = [...rowSeats].sort((a, b) => a.column - b.column);
    if (sorted.length < seatCount) continue;

    const rowIdx = rowIndexMap.get(row) ?? idealRowIdx;
    const rowNorm = Math.abs(rowIdx - idealRowIdx) / rowSpan;

    for (let i = 0; i <= sorted.length - seatCount; i++) {
      const first = sorted[i]!;
      const cat = (first.category ?? "standard").trim().toLowerCase();

      let contiguous = true;
      for (let j = 1; j < seatCount; j++) {
        const prev = sorted[i + j - 1]!;
        const curr = sorted[i + j]!;
        const currCat = (curr.category ?? "standard").trim().toLowerCase();
        if (curr.column !== prev.column + 1 || currCat !== cat) {
          contiguous = false;
          break;
        }
      }

      if (!contiguous) continue;

      const last = sorted[i + seatCount - 1]!;
      const windowMidCol = (first.column + last.column) / 2;
      const colNorm = Math.abs(windowMidCol - midCol) / colHalfSpan;
      const score = Number((colNorm * 2.2 + rowNorm * 1.4).toFixed(4));

      const labels: string[] = [];
      for (let j = 0; j < seatCount; j++) {
        labels.push(sorted[i + j]!.label);
      }

      candidates.push({
        row,
        labels,
        category: (first.category ?? "standard").trim(),
        score
      });
    }
  }

  candidates.sort((a, b) => a.score - b.score);

  const bestOptions: SeatBlockOption[] = [];
  const usedRows = new Set<string>();
  for (const c of candidates) {
    if (!usedRows.has(c.row)) {
      bestOptions.push(c);
      usedRows.add(c.row);
      if (bestOptions.length >= 2) break;
    }
  }
  if (bestOptions.length < 2) {
    for (const c of candidates) {
      if (!bestOptions.includes(c)) {
        bestOptions.push(c);
        if (bestOptions.length >= 2) break;
      }
    }
  }

  return {
    showId: availability.showId,
    seatCount,
    totalAvailable: availability.availableSeats ?? totalAvailable,
    bestOptions
  };
}

/**
 * Renders a compact, mobile-safe ASCII seat map for Telegram <pre> blocks.
 * Legend: ★ = recommended middle seats, · = available, × = booked/unavailable, space = aisle.
 */
export function renderAsciiSeatMap(
  availability: RawShowAvailability,
  bestOptions: SeatBlockOption[]
): string {
  const allSeats = Array.isArray(availability.seats) ? availability.seats : [];
  if (allSeats.length === 0) {
    return "No seat layout available.";
  }

  const recommended = new Set<string>(bestOptions[0]?.labels ?? []);
  const byRowCol = new Map<string, Map<number, RawSeat>>();
  let minCol = Infinity;
  let maxCol = -Infinity;

  for (const s of allSeats) {
    if (!s.row || !Number.isFinite(s.column)) continue;
    const r = s.row.trim().toUpperCase();
    if (s.column < minCol) minCol = s.column;
    if (s.column > maxCol) maxCol = s.column;
    let cols = byRowCol.get(r);
    if (!cols) {
      cols = new Map<number, RawSeat>();
      byRowCol.set(r, cols);
    }
    cols.set(s.column, s);
  }

  const rows = Array.from(byRowCol.keys()).sort((a, b) => a.localeCompare(b));
  const width = Math.max(10, maxCol - minCol + 1);
  const screenText = "SCREEN";
  const pad = Math.max(2, Math.floor((width - screenText.length) / 2));
  const screenLine = `   ${"=".repeat(pad)} ${screenText} ${"=".repeat(pad)}`;

  const lines: string[] = [screenLine];
  for (const r of rows) {
    const cols = byRowCol.get(r)!;
    let rowChars = "";
    for (let c = minCol; c <= maxCol; c++) {
      const seat = cols.get(c);
      if (!seat) {
        rowChars += " ";
      } else if (recommended.has(seat.label)) {
        rowChars += "★";
      } else if (isSeatSelectable(seat)) {
        rowChars += "·";
      } else {
        rowChars += "×";
      }
    }
    lines.push(`${r.padEnd(2)} ${rowChars}`);
  }

  return lines.join("\n");
}
