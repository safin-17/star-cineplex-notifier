import {
  buildMovieUrl,
  buildShowBookingUrl,
  formatAlertDateLabel,
  formatSeatCountLabel,
  formatTime12h,
  getSeatIntensity,
  getSeatIntensityIcon
} from "./bookability.js";
import type { DetectedEvent, ShowRecord } from "./types.js";

export interface ExternalAlertEnv {
  ALERT_EMAIL_TO?: string;
  ALERT_EMAIL_FROM?: string;
  EMAIL_WEBHOOK_URL?: string;
  EMAIL_WEBHOOK_SECRET?: string;
  RESEND_API_KEY?: string;
  BREVO_API_KEY?: string;
  CALLMEBOT_PHONE?: string;
  CALLMEBOT_APIKEY?: string;
  NTFY_TOPIC?: string;
  NTFY_BASE_URL?: string;
}

export type EmailProviderType = "gmail_webhook" | "resend" | "brevo";

export interface WhatsAppCredentials {
  phone: string;
  apikey: string;
}

export interface ExternalNotifier {
  canSendEmail(): boolean;
  isEmailConfigured(): boolean;
  getEmailProvider(): EmailProviderType | null;
  isWhatsAppConfigured(): boolean;
  getDefaultEmailTo(): string | null;
  getDefaultWhatsApp(): WhatsAppCredentials | null;
  getDefaultNtfyTopic(): string | null;
  sendEmailEvent(event: DetectedEvent, toEmail?: string): Promise<void>;
  sendWhatsAppEvent(
    event: DetectedEvent,
    creds?: WhatsAppCredentials
  ): Promise<void>;
  sendNtfyEvent(event: DetectedEvent, topic?: string): Promise<void>;
  sendTestEmail(toEmail?: string): Promise<void>;
  sendTestWhatsApp(creds?: WhatsAppCredentials): Promise<void>;
  sendTestNtfy(topic?: string): Promise<void>;
}

export function isValidNtfyTopic(raw: string): string | null {
  let cleaned = raw.trim();
  cleaned = cleaned.replace(/^https?:\/\/ntfy\.sh\//i, "");
  cleaned = cleaned.replace(/^\/+|\/+$/g, "");
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

function toAsciiHeader(input: string): string {
  return input
    .replace(/[^\x20-\x7E]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeHtmlBasic(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sortShows(
  shows: ShowRecord[],
  venuesById: DetectedEvent["venuesById"]
): ShowRecord[] {
  return [...shows].sort((a, b) => {
    if (a.showDate !== b.showDate) return a.showDate.localeCompare(b.showDate);
    const vA = venuesById[a.venueId]?.nameEn ?? a.venueId;
    const vB = venuesById[b.venueId]?.nameEn ?? b.venueId;
    if (vA !== vB) return vA.localeCompare(vB);
    if (a.showTime !== b.showTime) return a.showTime.localeCompare(b.showTime);
    return a.id.localeCompare(b.id);
  });
}

export function formatEmailAlert(event: DetectedEvent): {
  subject: string;
  html: string;
  text: string;
} {
  const sorted = sortShows(event.shows, event.venuesById);
  const dates = Array.from(new Set(sorted.map((s) => formatAlertDateLabel(s.showDate))));
  const prefix = event.isHighAlert ? "🚨 HIGH ALERT: " : "🎟 ";
  const subject = `${prefix}${event.movie.titleEn} — ${sorted.length} show${sorted.length === 1 ? "" : "s"} open (${dates.join(", ")})`;

  const byDate = new Map<string, Map<string, ShowRecord[]>>();
  for (const s of sorted) {
    let byVenue = byDate.get(s.showDate);
    if (!byVenue) {
      byVenue = new Map<string, ShowRecord[]>();
      byDate.set(s.showDate, byVenue);
    }
    const list = byVenue.get(s.venueId) ?? [];
    list.push(s);
    byVenue.set(s.venueId, list);
  }

  const htmlSections: string[] = [];
  const textLines: string[] = [
    `TICKETS OPEN: ${event.movie.titleEn} (${sorted.length} shows)`,
    ""
  ];

  for (const [date, byVenue] of byDate.entries()) {
    const dateLbl = formatAlertDateLabel(date);
    textLines.push(`📅 ${dateLbl}`);
    const venueHtml: string[] = [];

    for (const [venueId, vShows] of byVenue.entries()) {
      const venueName = event.venuesById[venueId]?.nameEn ?? venueId;
      textLines.push(`  📍 ${venueName}`);
      const showItems = vShows
        .map((s) => {
          const icon = getSeatIntensityIcon(getSeatIntensity(s));
          const seatLabel = formatSeatCountLabel(s);
          const fmt = s.format && s.format !== "2D" ? ` ${s.format}` : "";
          const url = buildShowBookingUrl(s.id);
          textLines.push(
            `    ${icon} ${formatTime12h(s.showTime)}${fmt} · ${seatLabel} -> ${url}`
          );
          return `<li style="margin:6px 0;">${icon} <a href="${escapeHtmlBasic(url)}" style="color:#10b981;font-weight:600;text-decoration:none;">${escapeHtmlBasic(formatTime12h(s.showTime))}${escapeHtmlBasic(fmt)}</a> · ${escapeHtmlBasic(seatLabel)}</li>`;
        })
        .join("");

      venueHtml.push(
        `<div style="margin:10px 0;"><strong>📍 ${escapeHtmlBasic(venueName)}</strong><ul style="list-style:none;padding:0;margin:6px 0 0 0;">${showItems}</ul></div>`
      );
    }

    htmlSections.push(
      `<div style="background:#18181b;border:1px solid #27272a;border-radius:10px;padding:14px;margin:12px 0;"><div style="font-size:15px;font-weight:700;color:#fafafa;margin-bottom:8px;">🗓 ${escapeHtmlBasic(dateLbl)}</div>${venueHtml.join("")}</div>`
    );
    textLines.push("");
  }

  const movieUrl = buildMovieUrl(event.movie.slug);
  textLines.push(`All Showtimes: ${movieUrl}`);

  const html = [
    `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#09090b;color:#e4e4e7;padding:20px;border-radius:12px;max-width:560px;">`,
    `<div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#10b981;font-weight:700;">Star Cineplex Ticket Alert</div>`,
    `<h2 style="margin:6px 0 4px 0;color:#ffffff;">🎬 ${escapeHtmlBasic(event.movie.titleEn)}</h2>`,
    `<div style="font-size:13px;color:#a1a1aa;margin-bottom:14px;">${sorted.length} show${sorted.length === 1 ? "" : "s"} available · Click any time to open its seat page</div>`,
    htmlSections.join(""),
    `<div style="margin-top:16px;"><a href="${escapeHtmlBasic(movieUrl)}" style="display:inline-block;background:#10b981;color:#052e16;font-weight:700;padding:10px 16px;border-radius:8px;text-decoration:none;">🎬 All Showtimes on Star Cineplex</a></div>`,
    `</div>`
  ].join("");

  return { subject, html, text: textLines.join("\n") };
}

export function formatWhatsAppAlert(event: DetectedEvent): string {
  const sorted = sortShows(event.shows, event.venuesById);
  const lines: string[] = [
    event.isHighAlert ? `🚨 *HIGH ALERT · BOOKING OPEN*` : `🎟 *BOOKING OPEN*`,
    `🎬 *${event.movie.titleEn}* (${sorted.length} show${sorted.length === 1 ? "" : "s"})`,
    ""
  ];

  const byDate = new Map<string, Map<string, ShowRecord[]>>();
  for (const s of sorted.slice(0, 12)) {
    let byVenue = byDate.get(s.showDate);
    if (!byVenue) {
      byVenue = new Map<string, ShowRecord[]>();
      byDate.set(s.showDate, byVenue);
    }
    const list = byVenue.get(s.venueId) ?? [];
    list.push(s);
    byVenue.set(s.venueId, list);
  }

  for (const [date, byVenue] of byDate.entries()) {
    lines.push(`🗓 *${formatAlertDateLabel(date)}*`);
    for (const [venueId, vShows] of byVenue.entries()) {
      const code = event.venuesById[venueId]?.shortCode ?? venueId;
      lines.push(`📍 *${code}*`);
      for (const s of vShows) {
        const icon = getSeatIntensityIcon(getSeatIntensity(s));
        const seatLabel = formatSeatCountLabel(s);
        const fmt = s.format && s.format !== "2D" ? ` ${s.format}` : "";
        lines.push(
          `${icon} ${formatTime12h(s.showTime)}${fmt} · ${seatLabel}\n${buildShowBookingUrl(s.id)}`
        );
      }
    }
    lines.push("");
  }

  if (sorted.length > 12) {
    lines.push(`+ ${sorted.length - 12} more show(s): ${buildMovieUrl(event.movie.slug)}`);
  }

  const msg = lines.join("\n").trim();
  return msg.length <= 1800 ? msg : `${msg.slice(0, 1790)}…`;
}

export function formatNtfyAlert(event: DetectedEvent): {
  title: string;
  body: string;
  clickUrl: string;
  actions: string;
  tags: string;
  priority: "urgent" | "high";
} {
  const sorted = sortShows(event.shows, event.venuesById);
  const asciiTitle = toAsciiHeader(event.movie.titleEn) || "Star Cineplex";
  const title = `HIGH ALERT: ${asciiTitle} (${sorted.length} show${sorted.length === 1 ? "" : "s"})`;
  const clickUrl = buildShowBookingUrl(sorted[0]!.id);
  const movieUrl = buildMovieUrl(event.movie.slug);
  const actions = `view, Open Seat Map, ${clickUrl}; view, All Showtimes, ${movieUrl}`;

  const byDate = new Map<string, Map<string, ShowRecord[]>>();
  for (const s of sorted.slice(0, 12)) {
    let byVenue = byDate.get(s.showDate);
    if (!byVenue) {
      byVenue = new Map<string, ShowRecord[]>();
      byDate.set(s.showDate, byVenue);
    }
    const list = byVenue.get(s.venueId) ?? [];
    list.push(s);
    byVenue.set(s.venueId, list);
  }

  const bodyLines: string[] = [];
  for (const [date, byVenue] of byDate.entries()) {
    bodyLines.push(`📅 ${formatAlertDateLabel(date)}`);
    for (const [venueId, vShows] of byVenue.entries()) {
      const code = event.venuesById[venueId]?.shortCode ?? venueId;
      const slots = vShows
        .map((s) => {
          const icon = getSeatIntensityIcon(getSeatIntensity(s));
          const seatLabel = formatSeatCountLabel(s);
          const fmt = s.format && s.format !== "2D" ? ` ${s.format}` : "";
          return `${icon} ${formatTime12h(s.showTime)}${fmt} (${seatLabel})`;
        })
        .join(" · ");
      bodyLines.push(`📍 ${code}: ${slots}`);
    }
  }
  if (sorted.length > 12) {
    bodyLines.push(`+ ${sorted.length - 12} more show(s)`);
  }

  return {
    title,
    body: bodyLines.join("\n"),
    clickUrl,
    actions,
    tags: "rotating_light,ticket",
    priority: "urgent"
  };
}

export class ExternalAlertClient implements ExternalNotifier {
  private readonly env: ExternalAlertEnv;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(
    env: ExternalAlertEnv,
    options?: { fetchFn?: typeof fetch; timeoutMs?: number }
  ) {
    this.env = env;
    this.fetchFn =
      options?.fetchFn ??
      ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
    this.timeoutMs = options?.timeoutMs ?? 10_000;
  }

  getEmailProvider(): EmailProviderType | null {
    if (this.env.EMAIL_WEBHOOK_URL) {
      return "gmail_webhook";
    }
    if (this.env.RESEND_API_KEY) {
      return "resend";
    }
    if (this.env.BREVO_API_KEY && this.env.ALERT_EMAIL_FROM) {
      return "brevo";
    }
    return null;
  }

  canSendEmail(): boolean {
    return this.getEmailProvider() !== null;
  }

  isEmailConfigured(): boolean {
    return this.canSendEmail() && Boolean(this.env.ALERT_EMAIL_TO);
  }

  getDefaultEmailTo(): string | null {
    return this.env.ALERT_EMAIL_TO?.trim() || null;
  }

  isWhatsAppConfigured(): boolean {
    return Boolean(this.env.CALLMEBOT_PHONE && this.env.CALLMEBOT_APIKEY);
  }

  getDefaultWhatsApp(): WhatsAppCredentials | null {
    if (!this.env.CALLMEBOT_PHONE || !this.env.CALLMEBOT_APIKEY) {
      return null;
    }
    return {
      phone: this.env.CALLMEBOT_PHONE,
      apikey: this.env.CALLMEBOT_APIKEY
    };
  }

  getDefaultNtfyTopic(): string | null {
    if (!this.env.NTFY_TOPIC) return null;
    return isValidNtfyTopic(this.env.NTFY_TOPIC);
  }

  private async sendEmailPayload(
    payload: {
      subject: string;
      html: string;
      text: string;
    },
    toOverride?: string
  ): Promise<void> {
    const provider = this.getEmailProvider();
    const to = (toOverride ?? this.env.ALERT_EMAIL_TO ?? "").trim();
    if (!provider || !to) {
      throw new Error("Email delivery is not configured");
    }

    if (provider === "gmail_webhook") {
      const res = await this.fetchFn(this.env.EMAIL_WEBHOOK_URL!, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          secret: this.env.EMAIL_WEBHOOK_SECRET ?? "",
          to,
          subject: payload.subject,
          html: payload.html,
          text: payload.text
        }),
        signal: AbortSignal.timeout(this.timeoutMs)
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(`Gmail webhook failed (${res.status}): ${errText.slice(0, 160)}`);
      }
      const resText = (await res.text().catch(() => "")).trim();
      const resLower = resText.toLowerCase();
      if (
        resLower === "forbidden" ||
        resLower.startsWith("<!doctype") ||
        resLower.startsWith("<html")
      ) {
        throw new Error(
          resLower === "forbidden"
            ? "Gmail webhook rejected secret (Forbidden)"
            : "Gmail webhook returned an HTML error page"
        );
      }
      return;
    }

    if (provider === "resend") {
      const from =
        this.env.ALERT_EMAIL_FROM ||
        "Star Cineplex Notifier <onboarding@resend.dev>";
      const res = await this.fetchFn("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.env.RESEND_API_KEY!}`
        },
        body: JSON.stringify({
          from,
          to: [to],
          subject: payload.subject,
          html: payload.html,
          text: payload.text
        }),
        signal: AbortSignal.timeout(this.timeoutMs)
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(`Resend failed (${res.status}): ${errText.slice(0, 160)}`);
      }
      return;
    }

    // Brevo (free 300/day)
    const res = await this.fetchFn("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-key": this.env.BREVO_API_KEY!
      },
      body: JSON.stringify({
        sender: {
          name: "Star Cineplex Notifier",
          email: this.env.ALERT_EMAIL_FROM!
        },
        to: [{ email: to }],
        subject: payload.subject,
        htmlContent: payload.html,
        textContent: payload.text
      }),
      signal: AbortSignal.timeout(this.timeoutMs)
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Brevo failed (${res.status}): ${errText.slice(0, 160)}`);
    }
  }

  private async sendWhatsAppText(
    text: string,
    credsOverride?: WhatsAppCredentials
  ): Promise<void> {
    const creds = credsOverride ?? this.getDefaultWhatsApp();
    if (!creds?.phone || !creds?.apikey) {
      throw new Error("WhatsApp CallMeBot is not configured");
    }
    const url =
      `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(creds.phone)}` +
      `&text=${encodeURIComponent(text)}` +
      `&apikey=${encodeURIComponent(creds.apikey)}`;
    const res = await this.fetchFn(url, {
      method: "GET",
      signal: AbortSignal.timeout(this.timeoutMs)
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`CallMeBot WhatsApp failed (${res.status}): ${errText.slice(0, 160)}`);
    }
  }

  async sendEmailEvent(event: DetectedEvent, toEmail?: string): Promise<void> {
    await this.sendEmailPayload(formatEmailAlert(event), toEmail);
  }

  async sendWhatsAppEvent(
    event: DetectedEvent,
    creds?: WhatsAppCredentials
  ): Promise<void> {
    await this.sendWhatsAppText(formatWhatsAppAlert(event), creds);
  }

  async sendTestEmail(toEmail?: string): Promise<void> {
    await this.sendEmailPayload(
      {
        subject: "✅ Star Cineplex Notifier — Email Test",
        html: `<div style="font-family:sans-serif;padding:16px;background:#09090b;color:#e4e4e7;border-radius:10px;"><h3 style="color:#10b981;margin-top:0;">✅ Email Alerts Connected</h3><p>Your Star Cineplex Notifier will send your chosen High Alerts to this email address.</p></div>`,
        text: "✅ Star Cineplex Notifier: Email alerts are connected and ready for your chosen High Alerts."
      },
      toEmail
    );
  }

  async sendTestWhatsApp(creds?: WhatsAppCredentials): Promise<void> {
    await this.sendWhatsAppText(
      "✅ *Star Cineplex Notifier*\nWhatsApp alerts are connected and ready for your chosen High Alerts!",
      creds
    );
  }

  private async postNtfy(
    payload: {
      title: string;
      body: string;
      clickUrl?: string;
      actions?: string;
      tags?: string;
      priority?: "urgent" | "high";
    },
    topicOverride?: string
  ): Promise<void> {
    const topic = topicOverride
      ? isValidNtfyTopic(topicOverride)
      : this.getDefaultNtfyTopic();
    if (!topic) {
      throw new Error("ntfy topic is not configured or invalid");
    }
    const baseUrl = (this.env.NTFY_BASE_URL || "https://ntfy.sh").replace(/\/+$/, "");
    const headers: Record<string, string> = {
      "Content-Type": "text/plain; charset=utf-8",
      Title: toAsciiHeader(payload.title) || "Star Cineplex Alert",
      Priority: payload.priority ?? "urgent",
      Tags: payload.tags ?? "rotating_light,ticket"
    };
    if (payload.clickUrl) headers.Click = payload.clickUrl;
    if (payload.actions) headers.Actions = payload.actions;

    const res = await this.fetchFn(`${baseUrl}/${encodeURIComponent(topic)}`, {
      method: "POST",
      headers,
      body: payload.body,
      signal: AbortSignal.timeout(this.timeoutMs)
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`ntfy failed (${res.status}): ${errText.slice(0, 160)}`);
    }
  }

  async sendNtfyEvent(event: DetectedEvent, topic?: string): Promise<void> {
    await this.postNtfy(formatNtfyAlert(event), topic);
  }

  async sendTestNtfy(topic?: string): Promise<void> {
    await this.postNtfy(
      {
        title: "Star Cineplex High Alert Alarm Connected",
        body: "Urgent ntfy alarm is working! Your chosen High Alerts will ring here with a direct link to the seat map.",
        clickUrl: "https://starcineplex.com/",
        tags: "rotating_light,white_check_mark",
        priority: "urgent"
      },
      topic
    );
  }
}
