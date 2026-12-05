# Star Cineplex Smart Ticket Release Notifier

Automated, **$0/month** ticket release monitor for **Star Cineplex Bangladesh** (`https://starcineplex.com/`), powered by **Cloudflare Workers + Cloudflare D1 + Telegram Bot API**.

## Features

- **1-Minute Turbo Monitoring:** Runs on Cloudflare Workers Cron (`* * * * *`), adjustable live between `1m`, `2m`, `3m`, `5m`, and `10m`.
- **Real-Time Ticket Bookability Detection:** Uses Star Cineplex's public JSON endpoints (`api.kichole.com`) to verify `Selling` status, `Online`/`Both` sales channel, `onlineSeats > 0`, `availableSeats > 0`, and the 60-minute Asia/Dhaka cutoff before showtime.
- **Zero Duplicate Alerts:** Tracks each show UUID in D1 SQLite; when a 5th showtime is added to an existing movie, only the 5th showtime is notified.
- **Best-Middle-Seat Recommender:** Scores contiguous side-by-side seats (`1–6`) in the center-middle section of each hall (never pairing across aisles) and shows them in alerts, interactive showtime buttons, and the Dashboard.
- **7-Day Weekly Schedule Browser:** Browse all 7 days in Telegram (`/week` / `📅 Week`) and on the Dashboard with interactive day, movie, and direct seat-map tabs.
- **Open Multi-User & Telegram Group Support:** Anyone can `/start` or add `@MoviePagluu_bot` to a group with independent `/branches` and `/seats` filters, while admin controls (`/pause`, `/resume`, `/interval`, `/check`) stay locked to the owner.
- **Dark-Theme SaaS Dashboard:** Responsive Overview, Movies & Showtimes, Notification History, and authenticated Settings hosted on the same Worker (`https://<your-worker>.workers.dev/`).

## \$0/Month Free-Tier Architecture

| Component | Service | Monthly Cost | Free-Tier Limits |
| :--- | :--- | :---: | :--- |
| Compute & Cron (`* * * * *`) | Cloudflare Workers Free | \$0 | 100,000 req/day, 10ms CPU/invocation |
| Database | Cloudflare D1 Free | \$0 | 5M reads/day, 100k writes/day, 500 MB/DB |
| Dashboard | Cloudflare Workers | \$0 | Included on `*.workers.dev` |
| Notifications | Telegram Bot API | \$0 | Unlimited personal bot alerts |

No credit card is required on Cloudflare's Workers Free + D1 Free tier. Hard daily caps stop execution safely instead of generating charges.

## Local Development & Verification

```powershell
# Typecheck
node ./node_modules/typescript/bin/tsc --noEmit

# Unit & integration tests
node ./node_modules/vitest/vitest.mjs run

# Live API check (read-only)
node ./node_modules/tsx/dist/cli.mjs scripts/local-check.ts
```

## Cloud Deployment (Cloudflare Workers + D1)

1. **Authenticate Wrangler (once):**
   ```powershell
   node ./node_modules/wrangler/bin/wrangler.js login
   ```
2. **Create D1 Database & Apply Migration:**
   ```powershell
   node ./node_modules/wrangler/bin/wrangler.js d1 create star-cineplex-db
   # Copy the returned database_id into wrangler.toml
   node ./node_modules/wrangler/bin/wrangler.js d1 migrations apply star-cineplex-db --remote
   ```
3. **Upload Secrets (never committed to git):**
   ```powershell
   node ./node_modules/wrangler/bin/wrangler.js secret put TELEGRAM_BOT_TOKEN
   node ./node_modules/wrangler/bin/wrangler.js secret put TELEGRAM_CHAT_ID
   node ./node_modules/wrangler/bin/wrangler.js secret put TELEGRAM_WEBHOOK_SECRET
   node ./node_modules/wrangler/bin/wrangler.js secret put DASHBOARD_ADMIN_TOKEN
   ```
4. **Deploy Worker & Register Telegram Webhook:**
   ```powershell
   node ./node_modules/wrangler/bin/wrangler.js deploy
   node ./node_modules/tsx/dist/cli.mjs scripts/set-webhook.ts https://<your-worker>.workers.dev
   ```
