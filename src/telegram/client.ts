import type { DetectedEvent } from "../core/types.js";
import {
  formatEventMessage,
  type TelegramInlineKeyboard
} from "./formatter.js";

export interface TelegramNotifier {
  getDefaultChatId?(): string;
  sendDetectedEvent(event: DetectedEvent, targetChatId?: string): Promise<void>;
  sendSystemMessage(htmlText: string, targetChatId?: string): Promise<void>;
}

export function getTelegramVisibleLength(html: string): number {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;|&lt;|&gt;|&quot;/g, "x").length;
}

export class TelegramApiError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = "TelegramApiError";
  }
}

export function isPermanentChatError(err: unknown): boolean {
  if (!(err instanceof TelegramApiError)) return false;
  if (err.statusCode === 403) return true;
  if (err.statusCode === 400) {
    const msg = err.message.toLowerCase();
    return (
      msg.includes("chat not found") ||
      msg.includes("user is deactivated") ||
      msg.includes("group chat was deactivated") ||
      msg.includes("chat_id is empty")
    );
  }
  return false;
}

export interface TelegramClientOptions {
  botToken: string;
  chatId: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

export class TelegramClient implements TelegramNotifier {
  private readonly apiBase: string;
  private readonly chatId: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: TelegramClientOptions) {
    this.apiBase = `https://api.telegram.org/bot${options.botToken}`;
    this.chatId = options.chatId;
    this.fetchFn =
      options.fetchFn ??
      ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 10_000;
  }

  getDefaultChatId(): string {
    return this.chatId;
  }

  private async postMethod<T>(
    method: string,
    payload: Record<string, unknown>
  ): Promise<T> {
    const url = `${this.apiBase}/${method}`;

    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await this.fetchFn(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(this.timeoutMs)
      });

      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        description?: string;
        parameters?: { retry_after?: number };
        result?: T;
      };

      if (res.ok && body.ok) {
        return body.result as T;
      }

      if (res.status === 429 && attempt === 0) {
        const waitSec = Math.min(3, body.parameters?.retry_after ?? 1);
        await new Promise((r) => setTimeout(r, waitSec * 1000));
        continue;
      }

      throw new TelegramApiError(
        res.status,
        `Telegram ${method} failed (${res.status}): ${body.description ?? "Unknown error"}`
      );
    }

    throw new Error(`Telegram ${method} failed after retry`);
  }

  async sendMessage(
    text: string,
    options?: {
      chatId?: string;
      inlineKeyboard?: TelegramInlineKeyboard;
      disableWebPagePreview?: boolean;
    }
  ): Promise<void> {
    await this.postMethod("sendMessage", {
      chat_id: options?.chatId ?? this.chatId,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: options?.disableWebPagePreview ?? true,
      ...(options?.inlineKeyboard
        ? { reply_markup: { inline_keyboard: options.inlineKeyboard } }
        : {})
    });
  }

  async sendPhoto(
    photoUrl: string,
    caption: string,
    options?: {
      chatId?: string;
      inlineKeyboard?: TelegramInlineKeyboard;
    }
  ): Promise<void> {
    await this.postMethod("sendPhoto", {
      chat_id: options?.chatId ?? this.chatId,
      photo: photoUrl,
      caption,
      parse_mode: "HTML",
      ...(options?.inlineKeyboard
        ? { reply_markup: { inline_keyboard: options.inlineKeyboard } }
        : {})
    });
  }

  async editMessageText(
    chatId: string | number,
    messageId: number,
    text: string,
    inlineKeyboard?: TelegramInlineKeyboard
  ): Promise<void> {
    await this.postMethod("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      ...(inlineKeyboard
        ? { reply_markup: { inline_keyboard: inlineKeyboard } }
        : {})
    });
  }

  async answerCallbackQuery(
    callbackQueryId: string,
    text?: string,
    options?: { url?: string; showAlert?: boolean }
  ): Promise<void> {
    await this.postMethod("answerCallbackQuery", {
      callback_query_id: callbackQueryId,
      ...(text ? { text } : {}),
      ...(options?.url ? { url: options.url } : {}),
      ...(options?.showAlert ? { show_alert: true } : {})
    });
  }

  async setWebhook(url: string, secretToken?: string): Promise<void> {
    await this.postMethod("setWebhook", {
      url,
      allowed_updates: ["message", "callback_query", "my_chat_member"],
      ...(secretToken ? { secret_token: secretToken } : {})
    });
  }

  async sendDetectedEvent(
    event: DetectedEvent,
    targetChatId?: string
  ): Promise<void> {
    const formatted = formatEventMessage(event);
    const chatId = targetChatId ?? this.chatId;
    if (formatted.photoUrl && getTelegramVisibleLength(formatted.text) <= 1024) {
      try {
        await this.sendPhoto(formatted.photoUrl, formatted.text, {
          chatId,
          inlineKeyboard: formatted.inlineKeyboard
        });
        return;
      } catch (err) {
        // Do not fallback if chat blocked/kicked the bot (403) or chat permanently gone
        if (isPermanentChatError(err)) {
          throw err;
        }
        // Fallback to plain text message if Telegram rejects remote image URL
      }
    }

    await this.sendMessage(formatted.text, {
      chatId,
      inlineKeyboard: formatted.inlineKeyboard
    });
  }

  async sendSystemMessage(
    htmlText: string,
    targetChatId?: string
  ): Promise<void> {
    await this.sendMessage(htmlText, { chatId: targetChatId ?? this.chatId });
  }
}
