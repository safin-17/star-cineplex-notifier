import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { TelegramClient } from "../src/telegram/client.js";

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
  const workerBase = process.argv[2]?.replace(/\/+$/, "");
  if (!workerBase || !workerBase.startsWith("https://")) {
    console.error(
      "Usage: node ./node_modules/tsx/dist/cli.mjs scripts/set-webhook.ts https://<worker>.workers.dev"
    );
    process.exitCode = 1;
    return;
  }

  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID ?? "";
  const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET;

  if (!botToken) {
    console.error("Missing TELEGRAM_BOT_TOKEN in .dev.vars or environment.");
    process.exitCode = 1;
    return;
  }

  const webhookUrl = `${workerBase}/telegram/webhook`;
  const client = new TelegramClient({ botToken, chatId });
  await client.setWebhook(webhookUrl, webhookSecret);
  console.log(JSON.stringify({ ok: true, webhookUrl }));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
