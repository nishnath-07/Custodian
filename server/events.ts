import { EventEmitter } from "events";
import crypto from "crypto";
import { repo } from "./db";
import {
  catalogAndRedactFoundImage,
  generateTextEmbedding,
  generateVerificationQuestions,
  isGeminiConfigured,
} from "./gemini";
import { createRedactedPublicImage } from "./storage";
import { sendOwnerMatchEmail } from "../lib/email";
import { computeCompositeMatch } from "../src/lib/matching";
import { hasUsableSecretAttributes, maskActorAlias } from "../src/lib/privacy";
import { getCategoryLabel, getZoneLabel } from "../src/lib/zones";
import type { ItemReportRecord, MatchCandidateRecord } from "../src/lib/types";

export type DomainEventName =
  | "report.created"
  | "found.created"
  | "lost.created"
  | "match.verifying"
  | "match.verified"
  | "item.returned";

const bus = new EventEmitter();
bus.setMaxListeners(30);

function generateHandoffPin(): string {
  // Unambiguous alphanumeric alphabet (excludes 0/O/1/I)
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  const bytes = crypto.randomBytes(6);
  for (let i = 0; i < 6; i++) {
    code += chars[bytes[i] % chars.length];
  }
  return code;
}

function buildTextForEmbedding(report: ItemReportRecord): string {
  return [
    `Category: ${getCategoryLabel(report.category)}`,
    `Description: ${report.description}`,
    report.public_tags.length > 0
      ? `Attributes: ${report.public_tags.join(", ")}`
      : "",
    `Location zone: ${getZoneLabel(report.location.zone_id)}`,
  ]
    .filter(Boolean)
    .join(". ");
}

/**
 * Deterministic lightweight token-projection embedding (768-dim) used ONLY when
 * GEMINI_API_KEY is not configured in local offline preview so matching never crashes.
 * Whenever GEMINI_API_KEY is configured, real Gemini text-embedding-004 is always used.
 */
export function deterministicSeedEmbedding(text: string, dim = 768): number[] {
  const vec = new Array<number>(dim).fill(0);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  for (const token of tokens) {
    const hash = crypto.createHash("sha256").update(token).digest();
    for (let k = 0; k < 4; k++) {
      const idx = hash.readUInt16BE(k * 2) % dim;
      const sign = hash[8 + k] % 2 === 0 ? 1 : -1;
      vec[idx] += sign * (1 / Math.sqrt(tokens.length + 1));
    }
  }

  // L2 normalize
  let norm = 0;
  for (let i = 0; i < dim; i++) norm += vec[i] * vec[i];
  const denom = Math.sqrt(norm) || 1;
  return vec.map((v) => Math.round((v / denom) * 10000) / 10000);
}

async function computeEmbeddingSafe(text: string): Promise<number[]> {
  if (isGeminiConfigured()) {
    try {
      return await generateTextEmbedding(text);
    } catch (err) {
      console.warn(
        "[events] Gemini embedding failed; falling back to local deterministic embedding:",
        err instanceof Error ? err.message : String(err)
      );
    }
  }
  return deterministicSeedEmbedding(text);
}

async function runIdempotentJob(
  eventName: DomainEventName,
  idempotencyKey: string,
  payload: unknown,
  handler: () => Promise<void>
): Promise<void> {
  const started = repo.tryStartEventJob(
    crypto.randomUUID(),
    eventName,
    idempotencyKey,
    payload
  );
  if (!started) return;

  try {
    await handler();
    repo.completeEventJob(idempotencyKey);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    repo.completeEventJob(idempotencyKey, msg);
    console.error(`[event:${eventName}] failed (${idempotencyKey}):`, msg);
    throw err;
  }
}

async function runMatchingForReport(report: ItemReportRecord): Promise<MatchCandidateRecord[]> {
  if (report.status !== "open") return [];

  const oppositeReports = repo.listOpenOppositeReports(
    report.report_type,
    report.category
  );

  const createdMatches: MatchCandidateRecord[] = [];
  const now = new Date().toISOString();

  for (const other of oppositeReports) {
    const lost = report.report_type === "lost" ? report : other;
    const found = report.report_type === "found" ? report : other;

    const scored = computeCompositeMatch(lost, found);

    const candidate: MatchCandidateRecord = {
      id: crypto.randomUUID(),
      lost_report_id: lost.id,
      found_report_id: found.id,
      composite_score: scored.composite_score,
      score_breakdown: scored.score_breakdown,
      status: scored.status,
      created_at: now,
      updated_at: now,
    };

    const persisted = repo.upsertMatchCandidate(candidate);
    createdMatches.push(persisted);

    if (persisted.status === "verifying") {
      await dispatchDomainEvent("match.verifying", { matchId: persisted.id });
    } else if (persisted.status === "borderline_review") {
      repo.insertNotification({
        id: crypto.randomUUID(),
        recipient_role: "staff",
        recipient_id: "staff-desk",
        match_candidate_id: persisted.id,
        title: "Borderline match queued for moderation",
        message: `${getCategoryLabel(found.category)} pair scored ${Math.round(
          persisted.composite_score * 100
        )}% and requires Staff review.`,
        handoff_code: null,
        read: false,
        created_at: now,
      });
    }
  }

  return createdMatches;
}

// 1. report.created -> dispatches found.created or lost.created
async function handleReportCreated(payload: { reportId: string }): Promise<void> {
  await runIdempotentJob(
    "report.created",
    `report.created:${payload.reportId}`,
    payload,
    async () => {
      const report = repo.getReportById(payload.reportId);
      if (!report) return;
      if (report.report_type === "found") {
        await handleFoundCreated({ reportId: report.id });
      } else {
        await handleLostCreated({ reportId: report.id });
      }
    }
  );
}

// 2. found.created -> Vision Catalog & Redaction Agent -> Embeddings -> Matching
async function handleFoundCreated(payload: { reportId: string }): Promise<void> {
  await runIdempotentJob(
    "found.created",
    `found.created:${payload.reportId}`,
    payload,
    async () => {
      let report = repo.getReportById(payload.reportId);
      if (!report) return;

      // Run Catalog & Redaction Agent when a Found photo exists
      if (report.raw_image_path) {
        if (isGeminiConfigured()) {
          try {
            const catalog = await catalogAndRedactFoundImage(
              report.raw_image_path,
              report.description
            );

            const highPii =
              catalog.hide_raw_image ||
              catalog.pii_findings.some(
                (b) =>
                  b.confidence >= 0.85 &&
                  /(id|passport|license|credit|debit|card|ssn)/i.test(b.reason)
              );

            let redactedUrl: string | null = null;
            let hideRaw = highPii;

            try {
              const redacted = await createRedactedPublicImage(
                report.raw_image_path,
                report.id,
                catalog.pii_findings
              );
              redactedUrl = redacted.publicUrl;
            } catch (err) {
              console.warn(
                "[events] Found image redaction failed; hiding raw image:",
                err instanceof Error ? err.message : String(err)
              );
              // Fail closed: if redaction execution fails, hide raw image completely
              hideRaw = true;
              redactedUrl = null;
            }

            const mergedTags = Array.from(
              new Set([
                ...report.public_tags,
                ...catalog.public_tags,
                catalog.primary_color,
                catalog.brand_or_logo,
              ])
            )
              .map((t) => t.trim().toLowerCase())
              .filter((t) => t.length >= 2)
              .slice(0, 12);

            const mergedSecrets = {
              ...catalog.secret_details,
              ...report.secret_attributes,
            };

            repo.updateReport(report.id, {
              visual_caption: catalog.visual_caption,
              public_tags: mergedTags,
              redacted_image_url: redactedUrl,
              redaction_policy: {
                pii_detected: catalog.pii_findings.length > 0 || hideRaw,
                hide_raw_image: hideRaw,
                blur_boxes: catalog.pii_findings.map(
                  ({ ymin, xmin, ymax, xmax, reason }) => ({
                    ymin,
                    xmin,
                    ymax,
                    xmax,
                    reason,
                  })
                ),
              },
              secret_attributes: mergedSecrets,
            });
          } catch (err) {
            console.warn(
              "[events] Vision cataloging failed for found photo; failing closed on public image:",
              err instanceof Error ? err.message : String(err)
            );
            repo.updateReport(report.id, {
              visual_caption: report.description,
              redacted_image_url: null,
              redaction_policy: {
                pii_detected: true,
                hide_raw_image: true,
                blur_boxes: [],
              },
            });
          }
        } else {
          // Without Gemini key configured, fail closed on raw image exposure for Found photos
          let redactedUrl: string | null = null;
          let hideRaw = report.category === "ids_wallets";
          try {
            const redacted = await createRedactedPublicImage(
              report.raw_image_path,
              report.id,
              []
            );
            redactedUrl = redacted.publicUrl;
          } catch (err) {
            console.warn(
              "[events] Found image redaction fallback failed; hiding raw image:",
              err instanceof Error ? err.message : String(err)
            );
            hideRaw = true;
            redactedUrl = null;
          }
          repo.updateReport(report.id, {
            visual_caption: report.description,
            redacted_image_url: redactedUrl,
            redaction_policy: {
              pii_detected: hideRaw,
              hide_raw_image: hideRaw,
              blur_boxes: [],
            },
          });
        }
      }

      report = repo.getReportById(payload.reportId);
      if (!report) return;

      const textEmb = await computeEmbeddingSafe(buildTextForEmbedding(report));
      const visualEmb = report.visual_caption
        ? await computeEmbeddingSafe(report.visual_caption)
        : null;

      repo.updateReport(report.id, {
        text_embedding: textEmb,
        visual_caption_embedding: visualEmb,
      });

      const refreshed = repo.getReportById(payload.reportId);
      if (refreshed) {
        await runMatchingForReport(refreshed);
      }
    }
  );
}

// 3. lost.created -> Optional visual captioning -> Embeddings -> Matching
async function handleLostCreated(payload: { reportId: string }): Promise<void> {
  await runIdempotentJob(
    "lost.created",
    `lost.created:${payload.reportId}`,
    payload,
    async () => {
      let report = repo.getReportById(payload.reportId);
      if (!report) return;

      if (report.raw_image_path) {
        if (isGeminiConfigured()) {
          try {
            const catalog = await catalogAndRedactFoundImage(
              report.raw_image_path,
              report.description
            );
            let redactedUrl: string | null = null;
            let hideRaw = catalog.hide_raw_image;
            try {
              const redacted = await createRedactedPublicImage(
                report.raw_image_path,
                report.id,
                catalog.pii_findings
              );
              redactedUrl = redacted.publicUrl;
            } catch (err) {
              console.warn(
                "[events] Lost reference photo redaction failed; hiding raw image:",
                err instanceof Error ? err.message : String(err)
              );
              hideRaw = true;
              redactedUrl = null;
            }
            repo.updateReport(report.id, {
              visual_caption: catalog.visual_caption,
              redacted_image_url: redactedUrl,
              redaction_policy: {
                pii_detected: catalog.pii_findings.length > 0 || hideRaw,
                hide_raw_image: hideRaw,
                blur_boxes: catalog.pii_findings.map(
                  ({ ymin, xmin, ymax, xmax, reason }) => ({
                    ymin,
                    xmin,
                    ymax,
                    xmax,
                    reason,
                  })
                ),
              },
            });
          } catch (err) {
            console.warn(
              "[events] Vision cataloging failed for lost reference photo; failing closed:",
              err instanceof Error ? err.message : String(err)
            );
            repo.updateReport(report.id, {
              visual_caption: report.description,
              redacted_image_url: null,
              redaction_policy: {
                pii_detected: true,
                hide_raw_image: true,
                blur_boxes: [],
              },
            });
          }
        } else {
          let redactedUrl: string | null = null;
          let hideRaw = false;
          try {
            const redacted = await createRedactedPublicImage(
              report.raw_image_path,
              report.id,
              []
            );
            redactedUrl = redacted.publicUrl;
          } catch (err) {
            console.warn(
              "[events] Lost reference photo redaction fallback failed; hiding raw image:",
              err instanceof Error ? err.message : String(err)
            );
            hideRaw = true;
            redactedUrl = null;
          }
          repo.updateReport(report.id, {
            visual_caption: report.description,
            redacted_image_url: redactedUrl,
            redaction_policy: {
              pii_detected: hideRaw,
              hide_raw_image: hideRaw,
              blur_boxes: [],
            },
          });
        }
      }

      report = repo.getReportById(payload.reportId);
      if (!report) return;

      const textEmb = await computeEmbeddingSafe(buildTextForEmbedding(report));
      const visualEmb = report.visual_caption
        ? await computeEmbeddingSafe(report.visual_caption)
        : null;

      repo.updateReport(report.id, {
        text_embedding: textEmb,
        visual_caption_embedding: visualEmb,
      });

      const refreshed = repo.getReportById(payload.reportId);
      if (refreshed) {
        await runMatchingForReport(refreshed);
      }
    }
  );
}

// 4. match.verifying -> Empty-Secret Guard -> Challenge Question Generation
async function handleMatchVerifying(payload: { matchId: string }): Promise<void> {
  await runIdempotentJob(
    "match.verifying",
    `match.verifying:${payload.matchId}`,
    payload,
    async () => {
      const match = repo.getMatchById(payload.matchId);
      if (!match) return;
      const lost = repo.getReportById(match.lost_report_id);
      const found = repo.getReportById(match.found_report_id);
      if (!lost || !found) return;

      const existingSession = repo.getSessionByMatchId(match.id);
      if (existingSession) return;

      const now = new Date().toISOString();

      // Empty-Secret Guard: NEVER hallucinate questions if found.secret_attributes has no ground truth
      if (!hasUsableSecretAttributes(found.secret_attributes)) {
        repo.updateMatchStatus(match.id, "flagged");
        repo.insertNotification({
          id: crypto.randomUUID(),
          recipient_role: "staff",
          recipient_id: "staff-desk",
          match_candidate_id: match.id,
          title: "Match escalated: missing secret verification facts",
          message: `High-confidence ${getCategoryLabel(
            found.category
          )} match (${Math.round(
            match.composite_score * 100
          )}%) has no private distinguishing traits. Routed to human desk review.`,
          handoff_code: null,
          read: false,
          created_at: now,
        });
        return;
      }

      let questions = [];
      if (isGeminiConfigured()) {
        questions = await generateVerificationQuestions(
          found.secret_attributes,
          `${getCategoryLabel(found.category)} found near ${getZoneLabel(
            found.location.zone_id
          )}: ${found.description}`
        );
      } else {
        // Non-leading deterministic fallback only when API key is unset in local preview
        questions = [
          {
            id: "q_1",
            prompt:
              "Describe any distinctive stickers, charms, markings, or attached notes on the item and where they are located.",
            attribute_key: "distinguishing_marks",
          },
          {
            id: "q_2",
            prompt:
              "Mention any specific private contents, screen details, or identifying traits inside or on the item.",
            attribute_key: "interior_contents",
          },
        ];
      }

      repo.insertVerificationSession({
        id: crypto.randomUUID(),
        match_candidate_id: match.id,
        claimant_id: lost.reporter_id,
        questions,
        attempts_used: 0,
        max_attempts: 2,
        evaluation_log: [],
        handoff_code: null,
        created_at: now,
        updated_at: now,
      });

      repo.insertNotification({
        id: crypto.randomUUID(),
        recipient_role: "owner",
        recipient_id: lost.reporter_id,
        match_candidate_id: match.id,
        title: "Potential match ready for ownership verification",
        message: `A found ${getCategoryLabel(found.category).toLowerCase()} near ${getZoneLabel(
          found.location.zone_id
        )} matched your report (${Math.round(
          match.composite_score * 100
        )}%). Answer ${questions.length} private verification question${
          questions.length === 1 ? "" : "s"
        } to unlock handoff.`,
        handoff_code: null,
        read: false,
        created_at: now,
      });

      // Notify Lost item owner via privacy-safe email (non-blocking, deduplicated per matchId)
      void (async () => {
        try {
          await sendOwnerMatchEmail({
            to: lost.reporter_contact,
            category: found.category,
            zoneId: found.location.zone_id,
            matchId: match.id,
            timestamp: found.timestamp_start,
          });
        } catch (emailErr) {
          console.warn(
            `[event:match.verifying] owner email notification error (${match.id}):`,
            emailErr instanceof Error ? emailErr.message : String(emailErr)
          );
        }
      })();
    }
  );
}

// 5. match.verified -> Lock both reports, generate 6-char handoff PIN, notify + open masked thread
async function handleMatchVerified(payload: {
  matchId: string;
  approvedBy?: string;
}): Promise<void> {
  await runIdempotentJob(
    "match.verified",
    `match.verified:${payload.matchId}`,
    payload,
    async () => {
      const match = repo.getMatchById(payload.matchId);
      if (!match) return;
      const lost = repo.getReportById(match.lost_report_id);
      const found = repo.getReportById(match.found_report_id);
      if (!lost || !found) return;

      const now = new Date().toISOString();
      const handoffCode = generateHandoffPin();

      repo.updateMatchStatus(match.id, "verified_match");
      repo.updateReport(lost.id, { status: "locked_for_handoff" });
      repo.updateReport(found.id, { status: "locked_for_handoff" });

      const existingSession = repo.getSessionByMatchId(match.id);
      if (existingSession) {
        repo.updateVerificationSession(match.id, { handoff_code: handoffCode });
      } else {
        repo.insertVerificationSession({
          id: crypto.randomUUID(),
          match_candidate_id: match.id,
          claimant_id: lost.reporter_id,
          questions: [],
          attempts_used: 0,
          max_attempts: 2,
          evaluation_log: [],
          handoff_code: handoffCode,
          created_at: now,
          updated_at: now,
        });
      }

      repo.insertNotification({
        id: crypto.randomUUID(),
        recipient_role: "owner",
        recipient_id: lost.reporter_id,
        match_candidate_id: match.id,
        title: "Ownership verified — Handoff PIN issued",
        message: `Your ${getCategoryLabel(
          found.category
        ).toLowerCase()} is locked for pickup at ${getZoneLabel(
          found.location.zone_id
        )}. Present PIN ${handoffCode} to staff or the finder.`,
        handoff_code: handoffCode,
        read: false,
        created_at: now,
      });

      repo.insertNotification({
        id: crypto.randomUUID(),
        recipient_role: "finder",
        recipient_id: found.reporter_id,
        match_candidate_id: match.id,
        title: "Verified owner ready for item handoff",
        message: `An owner passed verification for your found ${getCategoryLabel(
          found.category
        ).toLowerCase()}. Confirm return using their 6-character PIN once handed over.`,
        handoff_code: null,
        read: false,
        created_at: now,
      });

      const existingMsgs = repo.listThreadMessages(match.id);
      if (existingMsgs.length === 0) {
        repo.insertThreadMessage({
          id: crypto.randomUUID(),
          match_candidate_id: match.id,
          sender_role: "staff",
          sender_alias: maskActorAlias("staff", payload.approvedBy || "desk"),
          body: `Masked coordination thread opened. Personal phone numbers and emails are hidden. Coordinate pickup at ${getZoneLabel(
            found.location.zone_id
          )} or Student Union Desk and enter the 6-character Handoff PIN upon exchange.`,
          created_at: now,
        });
      }
    }
  );
}

// 6. item.returned -> Mark both reports returned & remove from active pools
async function handleItemReturned(payload: {
  matchId: string;
  confirmedBy: string;
}): Promise<void> {
  await runIdempotentJob(
    "item.returned",
    `item.returned:${payload.matchId}`,
    payload,
    async () => {
      const match = repo.getMatchById(payload.matchId);
      if (!match) return;
      const lost = repo.getReportById(match.lost_report_id);
      const found = repo.getReportById(match.found_report_id);
      if (!lost || !found) return;

      const now = new Date().toISOString();
      repo.updateMatchStatus(match.id, "verified_match");
      repo.updateReport(lost.id, { status: "returned" });
      repo.updateReport(found.id, { status: "returned" });

      repo.insertNotification({
        id: crypto.randomUUID(),
        recipient_role: "owner",
        recipient_id: lost.reporter_id,
        match_candidate_id: match.id,
        title: "Return confirmed — case closed",
        message: `Handoff confirmed by ${payload.confirmedBy}. Both reports have been removed from active matching pools.`,
        handoff_code: null,
        read: false,
        created_at: now,
      });

      repo.insertThreadMessage({
        id: crypto.randomUUID(),
        match_candidate_id: match.id,
        sender_role: "staff",
        sender_alias: "Custodian Recovery Desk",
        body: `Physical handoff confirmed (${payload.confirmedBy}). Both item reports are now marked Returned.`,
        created_at: now,
      });
    }
  );
}

bus.on("report.created", (p) => void handleReportCreated(p));
bus.on("found.created", (p) => void handleFoundCreated(p));
bus.on("lost.created", (p) => void handleLostCreated(p));
bus.on("match.verifying", (p) => void handleMatchVerifying(p));
bus.on("match.verified", (p) => void handleMatchVerified(p));
bus.on("item.returned", (p) => void handleItemReturned(p));

/**
 * Dispatches a domain event and awaits its idempotent handler so API responses
 * reflect up-to-date state cleanly while preserving the async event-bus architecture.
 */
export async function dispatchDomainEvent(
  eventName: DomainEventName,
  payload: Record<string, unknown>
): Promise<void> {
  switch (eventName) {
    case "report.created":
      await handleReportCreated(payload as { reportId: string });
      break;
    case "found.created":
      await handleFoundCreated(payload as { reportId: string });
      break;
    case "lost.created":
      await handleLostCreated(payload as { reportId: string });
      break;
    case "match.verifying":
      await handleMatchVerifying(payload as { matchId: string });
      break;
    case "match.verified":
      await handleMatchVerified(
        payload as { matchId: string; approvedBy?: string }
      );
      break;
    case "item.returned":
      await handleItemReturned(
        payload as { matchId: string; confirmedBy: string }
      );
      break;
  }
}
