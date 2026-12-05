import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  formatDhakaTimestamp,
  isComingSoonMovie
} from "../src/core/bookability.js";
import { detectChanges } from "../src/core/diff.js";
import { KicholeClient } from "../src/core/kichole.js";
import { runMonitorCheck } from "../src/core/monitor.js";
import {
  InMemoryStorageAdapter,
  type SerializedMemoryState
} from "../src/db/memory.js";
import { TelegramClient } from "../src/telegram/client.js";
import { formatEventMessage } from "../src/telegram/formatter.js";

function loadDevVars(): void {
  const devVarsPath = resolve(process.cwd(), ".dev.vars");
  if (!existsSync(devVarsPath)) return;
  const content = readFileSync(devVarsPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim();
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

async function main(): Promise<void> {
  loadDevVars();
  const args = new Set(process.argv.slice(2));
  const usePersist = args.has("--persist");
  const sendTest = args.has("--send-test");

  const storage = new InMemoryStorageAdapter();
  const stateFile = resolve(process.cwd(), "local-state.json");

  if (usePersist && existsSync(stateFile)) {
    const raw = JSON.parse(readFileSync(stateFile, "utf8")) as SerializedMemoryState;
    storage.importState(raw);
    console.log(`Loaded persisted state from ${stateFile}`);
  }

  const client = new KicholeClient();
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  const telegram =
    sendTest && botToken && chatId
      ? new TelegramClient({ botToken, chatId })
      : null;

  const t0 = Date.now();
  const result = await runMonitorCheck({
    client,
    storage,
    telegram,
    forceRun: true
  });
  const elapsedMs = Date.now() - t0;

  if (result.status === "error") {
    console.error(`Check failed: ${result.errorMessage}`);
    process.exitCode = 1;
    return;
  }

  const [venues, movies, shows] = await Promise.all([
    storage.getVenues(),
    storage.getMovies(),
    storage.getShows()
  ]);
  const venueMap = new Map(venues.map((v) => [v.id, v]));
  const movieMap = new Map(movies.map((m) => [m.id, m]));

  console.log(`\n=== Star Cineplex Live Check (${elapsedMs}ms) ===`);
  console.log(`Checked at: ${formatDhakaTimestamp(Date.now())}`);
  console.log(`Initial Seed: ${result.isInitialSeed}`);
  console.log(
    `Venues: ${venues.length} | Movies: ${result.moviesCount} | Shows: ${result.showsCount} | Bookable Shows: ${result.bookableShowsCount}`
  );
  console.log(
    `Events Detected: ${result.eventsDetected} | Notifications Sent: ${result.notificationsSent}`
  );

  console.log("\nBranches:");
  for (const v of venues) {
    console.log(`  [${v.shortCode}] ${v.nameEn} (${v.cityName})`);
  }

  const bookableByMovie = new Map<string, typeof shows>();
  for (const s of shows) {
    if (!s.isBookable) continue;
    const list = bookableByMovie.get(s.movieId) ?? [];
    list.push(s);
    bookableByMovie.set(s.movieId, list);
  }

  console.log(`\nCurrently Bookable Movies (${bookableByMovie.size}):`);
  for (const [movieId, mShows] of bookableByMovie.entries()) {
    const m = movieMap.get(movieId);
    if (!m) continue;
    const codes = Array.from(
      new Set(mShows.map((s) => venueMap.get(s.venueId)?.shortCode ?? s.venueId))
    ).join(", ");
    console.log(`  - ${m.titleEn}: ${mShows.length} bookable shows [${codes}]`);
  }

  const comingSoon = movies.filter((m) => isComingSoonMovie(m));
  console.log(`\nComing Soon Movies (${comingSoon.length}):`);
  for (const m of comingSoon) {
    console.log(
      `  - ${m.titleEn} (release: ${m.localReleaseDate ?? m.releaseDate ?? "TBA"})`
    );
  }

  // Preview a formatted Telegram alert for the first bookable movie
  const firstEntry = bookableByMovie.entries().next().value as
    | [string, typeof shows]
    | undefined;
  if (firstEntry) {
    const [movieId, mShows] = firstEntry;
    const movie = movieMap.get(movieId)!;
    const sampleDiff = detectChanges({
      prevMovies: [],
      prevShows: [],
      currMovies: [movie],
      currShows: mShows.slice(0, 6),
      venues,
      settings: await storage.getSettings(),
      isInitialSeed: false,
      nowUtcMs: Date.now()
    });
    const sampleEvent = sampleDiff.events[0];
    if (sampleEvent) {
      const formatted = formatEventMessage(sampleEvent);
      console.log("\n=== Sample Telegram Alert Preview ===");
      console.log(`Poster: ${formatted.photoUrl ?? "None"}`);
      console.log(formatted.text);
      console.log(
        "Buttons:",
        formatted.inlineKeyboard.flat().map((b) => `${b.text} -> ${b.url}`)
      );

      if (sendTest && telegram && result.eventsDetected === 0) {
        console.log("\nSending sample preview alert to Telegram...");
        await telegram.sendDetectedEvent(sampleEvent);
        console.log("Test message sent!");
      }
    }
  }

  if (usePersist) {
    writeFileSync(stateFile, JSON.stringify(storage.exportState(), null, 2));
    console.log(`\nPersisted state to ${stateFile}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
