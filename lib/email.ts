import fs from "fs";
import path from "path";
import nodemailer from "nodemailer";
import { getCategoryLabel, getZoneLabel } from "../src/lib/zones";

/**
 * Strict server-only email notification service.
 * NEVER import this module from client-side React components.
 */

const EMAIL_REGEX =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

function getDefaultOutboxPath(): string {
  const baseDir =
    process.env.STORAGE_DIR && process.env.STORAGE_DIR.trim().length > 0
      ? path.resolve(process.cwd(), process.env.STORAGE_DIR.trim())
      : process.env.VERCEL
      ? path.resolve("/tmp", "storage")
      : path.resolve(process.cwd(), "storage");
  return path.resolve(baseDir, "email-outbox.json");
}

// Deduplicate per matchId within process lifecycle (and cross-check outbox on disk)
const sentMatchIds = new Set<string>();

export interface OwnerMatchEmailParams {
  to: string;
  category: string;
  zoneId: string;
  matchId: string;
  timestamp: string;
}

export interface EmailSendResult {
  sent: boolean;
  mode: "smtp" | "dev_fallback" | "skipped";
  reason?: string;
  verifyUrl?: string;
}

export interface OutboxEmailEntry {
  id: string;
  matchId: string;
  to: string;
  from: string;
  subject: string;
  text: string;
  html: string;
  verifyUrl: string;
  mode: "dev_fallback" | "smtp_fallback";
  createdAt: string;
}

export function isValidEmail(email: string | null | undefined): boolean {
  if (!email || typeof email !== "string") return false;
  const trimmed = email.trim();
  if (trimmed.length === 0 || trimmed.length > 254) return false;
  // Reject header injection characters
  if (/[\r\n]/.test(trimmed)) return false;
  return EMAIL_REGEX.test(trimmed);
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatReadableTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toUTCString();
}

async function readOutboxSafe(
  outboxPath = getDefaultOutboxPath()
): Promise<OutboxEmailEntry[]> {
  try {
    if (!fs.existsSync(outboxPath)) return [];
    const raw = await fs.promises.readFile(outboxPath, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OutboxEmailEntry[]) : [];
  } catch {
    return [];
  }
}

async function appendToOutboxSafe(
  entry: OutboxEmailEntry,
  outboxPath = getDefaultOutboxPath()
): Promise<void> {
  try {
    await fs.promises.mkdir(path.dirname(outboxPath), { recursive: true });
    const existing = await readOutboxSafe(outboxPath);
    existing.push(entry);
    await fs.promises.writeFile(
      outboxPath,
      JSON.stringify(existing, null, 2),
      "utf8"
    );
  } catch (err) {
    console.warn(
      "[email] Unable to append to local email-outbox.json:",
      err instanceof Error ? err.message : String(err)
    );
  }
}

export function resetEmailDeduplicationForTests(): void {
  sentMatchIds.clear();
}

/**
 * Sends a privacy-safe match alert to the Lost item's owner.
 * Privacy guarantee: includes ONLY category, zone_id/zone label, timestamp, and verification link.
 * NEVER includes secret_attributes, raw images, or finder contact details.
 * Zero-crash guarantee: never throws an unhandled error.
 */
export async function sendOwnerMatchEmail(
  params: OwnerMatchEmailParams,
  options?: { outboxPath?: string }
): Promise<EmailSendResult> {
  const outboxPath = options?.outboxPath ?? getDefaultOutboxPath();

  try {
    const recipient = (params.to || "").trim();
    if (!isValidEmail(recipient)) {
      return { sent: false, mode: "skipped", reason: "invalid_email" };
    }

    const cleanMatchId = (params.matchId || "").trim();
    if (!cleanMatchId) {
      return { sent: false, mode: "skipped", reason: "missing_match_id" };
    }

    // Deduplicate per matchId in memory and in dev outbox
    if (sentMatchIds.has(cleanMatchId)) {
      return { sent: false, mode: "skipped", reason: "duplicate_match_id" };
    }
    const existingOutbox = await readOutboxSafe(outboxPath);
    if (existingOutbox.some((e) => e.matchId === cleanMatchId)) {
      sentMatchIds.add(cleanMatchId);
      return { sent: false, mode: "skipped", reason: "duplicate_match_id" };
    }

    const rawBaseUrl =
      process.env.NEXT_PUBLIC_APP_URL ||
      process.env.APP_URL ||
      "http://localhost:3000";
    const baseUrl = rawBaseUrl.replace(/\/+$/, "");
    const verifyUrl = `${baseUrl}/verify/${encodeURIComponent(cleanMatchId)}`;

    const categoryLabel = getCategoryLabel(params.category);
    const zoneLabel = getZoneLabel(params.zoneId);
    const formattedTime = formatReadableTimestamp(params.timestamp);
    const fromAddress =
      process.env.EMAIL_FROM?.trim() ||
      process.env.SMTP_USER?.trim() ||
      "Custodian Lost & Found <no-reply@custodian.local>";

    const subject = `Potential Match Found: ${categoryLabel} near ${zoneLabel}`;

    const text = [
      "Good news — a recently found item may match your lost item report on Custodian.",
      "",
      `Category: ${categoryLabel}`,
      `Zone: ${zoneLabel} (${params.zoneId})`,
      `Reported Found: ${formattedTime}`,
      "",
      "To protect your privacy, private traits and finder contact details are never included in emails.",
      "Complete the short ownership verification challenge to unlock your 6-character handoff PIN:",
      verifyUrl,
    ].join("\n");

    const html = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0F172A; max-width: 560px; margin: 0 auto; padding: 24px; background: #F8FAFC;">
        <div style="background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 12px; padding: 28px;">
          <p style="font-size: 12px; font-weight: 600; color: #4F46E5; margin: 0 0 8px 0;">CUSTODIAN LOST &amp; FOUND</p>
          <h1 style="font-size: 20px; font-weight: 700; margin: 0 0 12px 0; color: #0F172A;">A potential match for your lost item was found</h1>
          <p style="font-size: 14px; line-height: 1.6; color: #475569; margin: 0 0 20px 0;">
            Our privacy-safe matching engine identified a found item that closely matches your report.
          </p>
          <table style="width: 100%; border-collapse: collapse; margin-bottom: 22px; font-size: 13px;">
            <tr>
              <td style="padding: 8px 0; color: #64748B; border-bottom: 1px solid #F1F5F9;">Category</td>
              <td style="padding: 8px 0; color: #0F172A; font-weight: 600; text-align: right; border-bottom: 1px solid #F1F5F9;">${escapeHtml(categoryLabel)}</td>
            </tr>
            <tr>
              <td style="padding: 8px 0; color: #64748B; border-bottom: 1px solid #F1F5F9;">Zone</td>
              <td style="padding: 8px 0; color: #0F172A; font-weight: 600; text-align: right; border-bottom: 1px solid #F1F5F9;">${escapeHtml(zoneLabel)} (${escapeHtml(params.zoneId)})</td>
            </tr>
            <tr>
              <td style="padding: 8px 0; color: #64748B;">Timestamp</td>
              <td style="padding: 8px 0; color: #0F172A; font-weight: 600; text-align: right;">${escapeHtml(formattedTime)}</td>
            </tr>
          </table>
          <a href="${escapeHtml(verifyUrl)}" style="display: inline-block; background: #4F46E5; color: #FFFFFF; text-decoration: none; font-size: 14px; font-weight: 600; padding: 11px 20px; border-radius: 8px;">
            Verify Ownership &amp; Claim
          </a>
          <p style="font-size: 12px; color: #64748B; margin: 20px 0 0 0; line-height: 1.5;">
            For your security, private attributes, unredacted photos, and finder contacts are never sent over email.
          </p>
        </div>
      </div>
    `.trim();

    // Mark as sent before async IO to prevent concurrent duplicate dispatches
    sentMatchIds.add(cleanMatchId);

    const smtpHost = process.env.SMTP_HOST?.trim();
    const smtpUser = process.env.SMTP_USER?.trim();
    const smtpPass = process.env.SMTP_PASS?.trim();
    const smtpPort = Number(process.env.SMTP_PORT || "587") || 587;

    if (smtpHost && smtpUser && smtpPass) {
      try {
        const transporter = nodemailer.createTransport({
          host: smtpHost,
          port: smtpPort,
          secure: smtpPort === 465,
          auth: {
            user: smtpUser,
            pass: smtpPass,
          },
        });

        await transporter.sendMail({
          from: fromAddress,
          to: recipient,
          subject,
          text,
          html,
        });

        console.info(
          `[email] Sent owner match alert via SMTP to ${recipient} for match ${cleanMatchId}`
        );
        return { sent: true, mode: "smtp", verifyUrl };
      } catch (smtpErr) {
        console.warn(
          `[email] SMTP delivery failed for match ${cleanMatchId}; recording in local outbox:`,
          smtpErr instanceof Error ? smtpErr.message : String(smtpErr)
        );
        await appendToOutboxSafe(
          {
            id: `email_${Date.now()}_${cleanMatchId}`,
            matchId: cleanMatchId,
            to: recipient,
            from: fromAddress,
            subject,
            text,
            html,
            verifyUrl,
            mode: "smtp_fallback",
            createdAt: new Date().toISOString(),
          },
          outboxPath
        );
        return { sent: true, mode: "dev_fallback", verifyUrl };
      }
    }

    // Dev fallback when SMTP credentials are not configured
    console.info(
      [
        "=== [email:dev-fallback] Owner Match Notification ===",
        `To: ${recipient}`,
        `From: ${fromAddress}`,
        `Subject: ${subject}`,
        `Verify Link: ${verifyUrl}`,
        "--- Text Body ---",
        text,
        "--- HTML Body ---",
        html,
        "=====================================================",
      ].join("\n")
    );

    await appendToOutboxSafe(
      {
        id: `email_${Date.now()}_${cleanMatchId}`,
        matchId: cleanMatchId,
        to: recipient,
        from: fromAddress,
        subject,
        text,
        html,
        verifyUrl,
        mode: "dev_fallback",
        createdAt: new Date().toISOString(),
      },
      outboxPath
    );

    return { sent: true, mode: "dev_fallback", verifyUrl };
  } catch (err) {
    console.warn(
      "[email] Unexpected error in sendOwnerMatchEmail (swallowed to preserve zero-crash guarantee):",
      err instanceof Error ? err.message : String(err)
    );
    return { sent: false, mode: "skipped", reason: "unexpected_error" };
  }
}
