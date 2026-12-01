/**
 * Email channel adapter.
 *
 * Outbound SMTP through Nodemailer (`createTransport`, never an email *server*), or a
 * transactional provider (Resend, SendGrid, Postmark) selected by `EMAIL_PROVIDER`.
 *
 * Configuration comes from environment variables only:
 *   EMAIL_ENABLED   — "1" to enable
 *   EMAIL_PROVIDER  — "smtp" | "resend" | "sendgrid" | "postmark" (default "smtp")
 *   EMAIL_FROM      — required sender address
 *   EMAIL_SMTP_HOST, EMAIL_SMTP_PORT, EMAIL_SMTP_USER, EMAIL_SMTP_PASS, EMAIL_SMTP_SECURE
 *   RESEND_API_KEY / SENDGRID_API_KEY / POSTMARK_API_KEY — for transactional providers
 *
 * A failure returns `{ ok: false, error }` with a bounded, credential-free message. Nothing in
 * this module ever changes an approval's state: delivery is a notification, not a decision.
 */

import { isChannelEnabled, type ChannelConfig, type ChannelMessage, type ChannelSendResult } from "./base";
import { isConfiguredToolApprover } from "../tool-approver.ts";
import type { RemoteChannel } from "../../types";

export const channel: RemoteChannel = "email";

/** A deliberately small SMTP configuration check that never reads a secret into a message. */
export interface SmtpSettings {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}

export function readSmtpSettings(): SmtpSettings | null {
  const host = (process.env.EMAIL_SMTP_HOST ?? "").trim();
  const from = (process.env.EMAIL_FROM ?? "").trim();
  if (!host || !from) return null;
  const port = Number(process.env.EMAIL_SMTP_PORT ?? "587");
  return {
    host,
    port: Number.isInteger(port) && port > 0 && port < 65_536 ? port : 587,
    secure: isChannelEnabled("EMAIL_SMTP_SECURE"),
    user: (process.env.EMAIL_SMTP_USER ?? "").trim(),
    pass: process.env.EMAIL_SMTP_PASS ?? "",
    from,
  };
}

export const config: ChannelConfig = {
  enabled: isChannelEnabled("EMAIL_ENABLED") && (process.env.EMAIL_FROM ?? "").trim().length > 0,
};

/** True when the SMTP path can actually send: enabled channel, host and sender configured. */
export function isSmtpConfigured(): boolean {
  return config.enabled && readSmtpSettings() !== null;
}

/**
 * Nodemailer transport for the configured relay. Created per send so a rotated password in the
 * environment takes effect without a restart; Nodemailer pools connections internally.
 */
export async function createEmailTransport(settings: SmtpSettings) {
  const nodemailer = await import("nodemailer");
  return nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.secure,
    ...(settings.user || settings.pass ? { auth: { user: settings.user, pass: settings.pass } } : {}),
    // A bounded connection attempt: a dead relay must not hold an approval notice forever.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
}

/**
 * Remove a configured credential from an error string before it is logged or returned.
 * SMTP servers echo the address and, on a few misconfigurations, the credential itself.
 */
export function redactSmtpError(message: string): string {
  const pass = process.env.EMAIL_SMTP_PASS ?? "";
  let safe = typeof message === "string" ? message : "Email send failed";
  if (pass.length >= 4) safe = safe.split(pass).join("[redacted]");
  safe = safe.replace(/\b(?:[A-Za-z0-9+/=_-]{28,})\b/g, "[redacted]");
  return safe.slice(0, 300);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] ?? c));
}

/**
 * Send an email. Returns the provider result; never throws and never leaks a credential.
 */
export async function send(to: string, message: ChannelMessage): Promise<ChannelSendResult> {
  if (!config.enabled) return { ok: false, error: "Email channel is disabled" };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to.trim())) return { ok: false, error: "Recipient address is invalid" };

  const html = `
    <h2>${escapeHtml(message.title)}</h2>
    <p>${escapeHtml(message.body).replace(/\n/g, "<br>")}</p>
    ${message.href ? `<p><a href="${escapeHtml(message.href)}">Open in RADOF-Ai</a></p>` : ""}
    ${message.actions ? `<p><a href="${escapeHtml(message.actions.approve)}">✅ Approve</a> · <a href="${escapeHtml(message.actions.reject)}">❌ Reject</a></p>` : ""}
  `;

  try {
    switch (PROVIDER) {
      case "resend":
        return await sendResend(to, message.title, html, message.body);
      case "sendgrid":
        return await sendSendGrid(to, message.title, html, message.body);
      case "postmark":
        return await sendPostmark(to, message.title, html, message.body);
      default:
        return await sendSmtp(to, message.title, html, message.body);
    }
  } catch (error) {
    return { ok: false, error: redactSmtpError(error instanceof Error ? error.message : "Email send failed") };
  }
}

const PROVIDER = (process.env.EMAIL_PROVIDER ?? "smtp") as "smtp" | "resend" | "sendgrid" | "postmark";

async function sendSmtp(to: string, subject: string, html: string, text: string): Promise<ChannelSendResult> {
  const settings = readSmtpSettings();
  if (!settings) return { ok: false, error: "SMTP is not configured: set EMAIL_SMTP_HOST and EMAIL_FROM" };
  const transport = await createEmailTransport(settings);
  try {
    const info = await transport.sendMail({ from: settings.from, to, subject, text, html });
    return { ok: true, ...(info.messageId ? { providerMessageId: String(info.messageId).slice(0, 200) } : {}) };
  } catch (error) {
    return { ok: false, error: redactSmtpError(error instanceof Error ? error.message : "SMTP send failed") };
  } finally {
    transport.close();
  }
}

async function sendResend(to: string, subject: string, html: string, text: string): Promise<ChannelSendResult> {
  const key = process.env.RESEND_API_KEY ?? "";
  if (!key) return { ok: false, error: "RESEND_API_KEY not configured" };
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: (process.env.EMAIL_FROM ?? "").trim(), to, subject, html, text }),
    });
    if (!res.ok) return { ok: false, error: `Resend returned ${res.status}` };
    return { ok: true };
  } catch {
    return { ok: false, error: "Resend send failed" };
  }
}

async function sendSendGrid(to: string, subject: string, html: string, text: string): Promise<ChannelSendResult> {
  const key = process.env.SENDGRID_API_KEY ?? "";
  if (!key) return { ok: false, error: "SENDGRID_API_KEY not configured" };
  try {
    const res = await fetch("https://api.sendgrid.com/v3/mail/send", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: to }] }],
        from: { email: (process.env.EMAIL_FROM ?? "").trim() },
        subject,
        content: [{ type: "text/plain", value: text }, { type: "text/html", value: html }],
      }),
    });
    if (!res.ok) return { ok: false, error: `SendGrid returned ${res.status}` };
    return { ok: true };
  } catch {
    return { ok: false, error: "SendGrid send failed" };
  }
}

async function sendPostmark(to: string, subject: string, html: string, text: string): Promise<ChannelSendResult> {
  const key = process.env.POSTMARK_API_KEY ?? "";
  if (!key) return { ok: false, error: "POSTMARK_API_KEY not configured" };
  try {
    const res = await fetch("https://api.postmarkapp.com/email", {
      method: "POST",
      headers: { "X-Postmark-Server-Token": key, "Content-Type": "application/json" },
      body: JSON.stringify({ From: (process.env.EMAIL_FROM ?? "").trim(), To: to, Subject: subject, HtmlBody: html, TextBody: text }),
    });
    if (!res.ok) return { ok: false, error: `Postmark returned ${res.status}` };
    return { ok: true };
  } catch {
    return { ok: false, error: "Postmark send failed" };
  }
}

/* ------------------------------------------------------------------------------------------------
 * Harness approval mail (M2)
 *
 * Minimum information only: the tool name, its version, who asked, a bounded summary and the two
 * links. Never the arguments, the file body, a database row or the bearer in a log line.
 * ---------------------------------------------------------------------------------------------- */

export interface ToolApprovalEmailInput {
  to: string;
  requestId: string;
  toolName: string;
  toolVersion: number;
  principalName: string;
  /** Already bounded by the caller (≤120 characters). */
  summary: string;
  approveLink: string;
  rejectLink: string;
  expiresAt: Date;
}

export interface ToolApprovalEmailResult {
  ok: boolean;
  error?: string;
  /** Hash-safe description of where it went, safe to store in `notification_log`. */
  recipientDigest?: string;
}

function approvalBody(input: ToolApprovalEmailInput): { subject: string; text: string; html: string } {
  const subject = `[RADOF-Ai] Approval required: ${input.toolName} v${input.toolVersion} by ${input.principalName}`.slice(0, 180);
  const expires = input.expiresAt.toISOString();
  const text = [
    `${input.principalName || "A bot"} requested the tool ${input.toolName} v${input.toolVersion}.`,
    `Summary: ${input.summary}`,
    "",
    "Opening a link only shows the request; nothing runs until you confirm on the page.",
    `Approve: ${input.approveLink}`,
    `Reject:  ${input.rejectLink}`,
    "",
    `This request expires at ${expires}.`,
    "If you were not expecting this request, reject it and review the audit log.",
  ].join("\n");
  const html = `
    <h2>Approval required</h2>
    <p><strong>${escapeHtml(input.principalName || "A bot")}</strong> requested <code>${escapeHtml(input.toolName)}</code> v${input.toolVersion}.</p>
    <p>Summary: ${escapeHtml(input.summary)}</p>
    <p>Opening a link only shows the request — nothing runs until you confirm on the page.</p>
    <p><a href="${escapeHtml(input.approveLink)}">Review and approve</a> · <a href="${escapeHtml(input.rejectLink)}">Review and reject</a></p>
    <p>This request expires at ${escapeHtml(expires)}. If you were not expecting it, reject it and review the audit log.</p>
  `;
  return { subject, text, html };
}

/**
 * Send one harness approval notice. A failure is reported, never thrown, and never changes the
 * request's state — the operator can retry the decision from the approval page at any time.
 */
export async function sendApprovalEmail(input: ToolApprovalEmailInput): Promise<ToolApprovalEmailResult> {
  if (!config.enabled) return { ok: false, error: "Email channel is disabled" };
  if (!isConfiguredToolApprover(input.to)) {
    // The caller checks this too; repeating it here keeps the adapter safe on its own.
    return { ok: false, error: "Not an approval recipient" };
  }
  const body = approvalBody(input);
  const settings = readSmtpSettings();
  if (PROVIDER !== "smtp") {
    const sent = await send(input.to, {
      title: body.subject,
      body: input.summary,
      actions: { approve: input.approveLink, reject: input.rejectLink },
    });
    return sent.ok ? { ok: true } : { ok: false, error: sent.error };
  }
  if (!settings) return { ok: false, error: "SMTP is not configured: set EMAIL_SMTP_HOST and EMAIL_FROM" };

  const transport = await createEmailTransport(settings);
  try {
    await transport.sendMail({
      from: settings.from,
      to: input.to,
      subject: body.subject,
      text: body.text,
      html: body.html,
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: redactSmtpError(error instanceof Error ? error.message : "SMTP send failed") };
  } finally {
    transport.close();
  }
}
