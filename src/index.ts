import {
  constantTimeEqual,
  handleApiRequest,
  jsonResponse
} from "./api/routes.js";
import {
  ExternalAlertClient,
  type ExternalAlertEnv
} from "./core/external-alerts.js";
import { KicholeClient } from "./core/kichole.js";
import { runMonitorCheck } from "./core/monitor.js";
import { D1StorageAdapter } from "./db/d1.js";
import { TelegramClient } from "./telegram/client.js";
import {
  handleTelegramUpdate,
  type TelegramUpdate
} from "./telegram/commands.js";
import { renderDashboardHtml } from "./ui/dashboard.js";

export interface Env extends ExternalAlertEnv {
  DB: D1Database;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  DASHBOARD_ADMIN_TOKEN?: string;
}

function createTelegramClient(env: Env): TelegramClient | null {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    return null;
  }
  return new TelegramClient({
    botToken: env.TELEGRAM_BOT_TOKEN,
    chatId: env.TELEGRAM_CHAT_ID
  });
}

export default {
  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext
  ): Promise<void> {
    const storage = new D1StorageAdapter(env.DB);
    const client = new KicholeClient();
    const telegram = createTelegramClient(env);
    const external = new ExternalAlertClient(env);

    ctx.waitUntil(
      runMonitorCheck({
        client,
        storage,
        telegram,
        external
      })
    );
  },

  async fetch(
    request: Request,
    env: Env,
    _ctx: ExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return new Response(renderDashboardHtml(), {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "strict-origin-when-cross-origin",
          "X-Frame-Options": "DENY"
        }
      });
    }

    if (url.pathname.startsWith("/api/")) {
      const storage = new D1StorageAdapter(env.DB);
      const client = new KicholeClient();
      const telegram = createTelegramClient(env);
      const external = new ExternalAlertClient(env);
      return handleApiRequest(request, env, storage, client, telegram, external);
    }

    if (request.method === "POST" && url.pathname === "/telegram/webhook") {
      if (env.TELEGRAM_WEBHOOK_SECRET) {
        const headerSecret =
          request.headers.get("X-Telegram-Bot-Api-Secret-Token") ?? "";
        if (!constantTimeEqual(headerSecret, env.TELEGRAM_WEBHOOK_SECRET)) {
          return jsonResponse({ error: "Unauthorized" }, 401);
        }
      }

      const telegram = createTelegramClient(env);
      if (!telegram || !env.TELEGRAM_CHAT_ID) {
        return jsonResponse(
          { error: "Telegram secrets not configured" },
          503
        );
      }

      const update = (await request.json().catch(() => null)) as
        | TelegramUpdate
        | null;
      if (!update) {
        return jsonResponse({ error: "Invalid JSON payload" }, 400);
      }

      const storage = new D1StorageAdapter(env.DB);
      const client = new KicholeClient();
      const external = new ExternalAlertClient(env);
      const result = await handleTelegramUpdate({
        update,
        storage,
        telegram,
        client,
        external,
        authorizedChatId: env.TELEGRAM_CHAT_ID
      });

      return jsonResponse({ ok: true, ...result });
    }

    return jsonResponse({ error: "Not found" }, 404);
  }
};
