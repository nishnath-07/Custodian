import "dotenv/config";
import express from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { z } from "zod";
import { createServer as createViteServer } from "vite";
import { repo } from "./server/db";
import {
  ingestRawImageStripExif,
  purgePrivateImageFile,
  resolvePrivateFile,
  resolvePublicFile,
} from "./server/storage";
import { dispatchDomainEvent } from "./server/events";
import { gradeVerificationAnswers, isGeminiConfigured } from "./server/gemini";
import { seedRealisticDemoData } from "./server/seed";
import {
  claimFirstRunPasscode,
  getStaffAuthStatus,
  issueStaffToken,
  requireStaffAuth,
  verifyStaffPasscode,
  type StaffRequest,
} from "./server/auth";
import { maskActorAlias, toPublicItemDTO } from "./src/lib/privacy";
import { computeEvaluationMetrics } from "./src/lib/metrics";
import { ZONE_MAP } from "./src/lib/zones";
import type {
  ItemCategory,
  ItemReportRecord,
  ReportType,
  SecretAttributes,
} from "./src/lib/types";

const app = express();
app.set("trust proxy", true);
app.use(express.json({ limit: "20mb" }));
app.use(express.urlencoded({ extended: true, limit: "20mb" }));

// Multer in-memory upload (max 20MB, strictly validated image MIME types)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/^image\//i.test(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Only image files (JPEG, PNG, WebP, HEIC) are supported."));
    }
  },
});

function parseSinglePhotoUpload(
  req: express.Request,
  res: express.Response
): Promise<void> {
  return new Promise((resolve, reject) => {
    upload.single("photo")(req, res, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

const createReportSchema = z.object({
  report_type: z.enum(["lost", "found"]),
  category: z.enum(["electronics", "ids_wallets", "bags"]),
  description: z.string().trim().min(10, "Please provide at least 10 characters describing the item.").max(1200),
  zone_id: z.string().refine((z) => Boolean(ZONE_MAP[z]), "Select a valid campus zone."),
  spot_details: z.string().trim().max(240).optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  timestamp_start: z.string().min(4),
  timestamp_end: z.string().min(4).optional(),
  reporter_contact: z.string().trim().min(3, "Contact reference is required for recovery notifications.").max(160),
  public_tags: z.string().optional(),
  secret_notes: z.string().trim().max(800).optional(),
  secret_sticker: z.string().trim().max(300).optional(),
  secret_interior: z.string().trim().max(400).optional(),
});

// --- PUBLIC REDACTED IMAGE ROUTE ONLY (/storage/private is NEVER publicly mounted) ---
app.get("/api/public-images/:filename", (req, res) => {
  try {
    const absPath = resolvePublicFile(req.params.filename);
    if (!fs.existsSync(absPath)) {
      res.status(404).json({ error: "Redacted image not found." });
      return;
    }
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.sendFile(absPath);
  } catch {
    res.status(400).json({ error: "Invalid image path." });
  }
});

// --- HEALTH / CAPABILITIES ---
app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    gemini_configured: isGeminiConfigured(),
    staff_auth: getStaffAuthStatus(),
  });
});

// --- ONE-CLICK DEMO SEED ---
app.post("/api/seed", async (_req, res) => {
  try {
    const summary = await seedRealisticDemoData();
    res.json({ ok: true, ...summary });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to seed demo data.";
    res.status(500).json({ error: message });
  }
});

// --- PUBLIC BROWSE & REPORTS (STRICTLY toPublicItemDTO) ---
app.get("/api/reports", (req, res) => {
  const reportType = req.query.report_type as string | undefined;
  const category = req.query.category as string | undefined;
  const zoneId = req.query.zone_id as string | undefined;
  const status = req.query.status as string | undefined;
  const q = ((req.query.q as string) || "").trim().toLowerCase();

  let items = repo.listReports();

  if (reportType === "lost" || reportType === "found") {
    items = items.filter((r) => r.report_type === reportType);
  }
  if (category === "electronics" || category === "ids_wallets" || category === "bags") {
    items = items.filter((r) => r.category === category);
  }
  if (zoneId && ZONE_MAP[zoneId]) {
    items = items.filter((r) => r.location.zone_id === zoneId);
  }
  if (status && status !== "all") {
    items = items.filter((r) => r.status === status);
  }
  if (q) {
    items = items.filter(
      (r) =>
        r.description.toLowerCase().includes(q) ||
        r.public_tags.some((t) => t.toLowerCase().includes(q)) ||
        (r.visual_caption && r.visual_caption.toLowerCase().includes(q))
    );
  }

  // STRICT PRIVACY BOUNDARY: always serialize through toPublicItemDTO
  res.json({ items: items.map(toPublicItemDTO) });
});

app.post("/api/reports", async (req, res) => {
  try {
    // Parse multipart FormData safely inside try/catch so upload errors always return valid JSON
    const contentType = req.headers["content-type"] || "";
    if (contentType.includes("multipart/form-data")) {
      try {
        await parseSinglePhotoUpload(req, res);
      } catch (uploadErr) {
        const message =
          uploadErr instanceof Error
            ? uploadErr.message
            : "Failed to parse uploaded photo.";
        res.status(400).json({ error: message });
        return;
      }
    }

    const parsed = createReportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid report payload.",
        issues: parsed.error.issues,
      });
      return;
    }

    const input = parsed.data;
    const reportId = crypto.randomUUID();
    const now = new Date().toISOString();
    const zone = ZONE_MAP[input.zone_id];

    let rawImagePath: string | null = null;
    if (req.file && req.file.buffer && req.file.buffer.length > 0) {
      const ingested = await ingestRawImageStripExif(req.file.buffer, reportId);
      rawImagePath = ingested.rawAbsPath;
    }

    const parsedTags = (input.public_tags || "")
      .split(",")
      .map((t) => t.trim().toLowerCase())
      .filter((t) => t.length >= 2)
      .slice(0, 10);

    const secretAttributes: SecretAttributes = {};
    if (input.secret_notes) secretAttributes.owner_notes = input.secret_notes;
    if (input.secret_sticker) secretAttributes.sticker_or_charm = input.secret_sticker;
    if (input.secret_interior) {
      secretAttributes.interior_contents = input.secret_interior
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    }

    const startDate = new Date(input.timestamp_start);
    const endDate = new Date(input.timestamp_end || input.timestamp_start);
    const safeStartIso = Number.isNaN(startDate.getTime()) ? now : startDate.toISOString();
    const safeEndIso = Number.isNaN(endDate.getTime()) ? safeStartIso : endDate.toISOString();

    const report: ItemReportRecord = {
      id: reportId,
      report_type: input.report_type as ReportType,
      reporter_id: `${input.report_type}-${crypto.randomBytes(3).toString("hex")}`,
      reporter_contact: input.reporter_contact,
      category: input.category as ItemCategory,
      description: input.description,
      public_tags: parsedTags,
      raw_image_path: rawImagePath,
      redacted_image_url: null,
      visual_caption: null,
      text_embedding: null,
      visual_caption_embedding: null,
      location: {
        zone_id: input.zone_id,
        spot_details: input.spot_details || undefined,
        lat: input.lat ?? zone.lat,
        lng: input.lng ?? zone.lng,
      },
      timestamp_start: safeStartIso,
      timestamp_end: safeEndIso,
      status: "open",
      redaction_policy: {
        pii_detected: false,
        hide_raw_image: false,
        blur_boxes: [],
      },
      secret_attributes: secretAttributes,
      ground_truth_pair_id: null,
      created_at: now,
      updated_at: now,
    };

    // Persist ItemReport immediately before running AI cataloging, embeddings, or matching
    repo.insertReport(report);

    let processingWarning: string | undefined;
    try {
      // Bound request wait to 12s so reverse proxies never drop the connection with "Failed to fetch"
      const pipelinePromise = dispatchDomainEvent("report.created", { reportId }).catch(
        (pipelineErr) => {
          console.error(
            `[POST /api/reports] background pipeline error for ${reportId}:`,
            pipelineErr instanceof Error ? pipelineErr.message : String(pipelineErr)
          );
          processingWarning =
            "Report saved, but AI redaction or matching encountered an issue and will be retried.";
        }
      );

      await Promise.race([
        pipelinePromise,
        new Promise<void>((resolve) => setTimeout(resolve, 12000)),
      ]);
    } catch (eventErr) {
      console.error(
        `[POST /api/reports] event dispatch error for ${reportId}:`,
        eventErr instanceof Error ? eventErr.message : String(eventErr)
      );
      processingWarning =
        "Report saved; automated matching is continuing in the background.";
    }

    const updated = repo.getReportById(reportId) ?? report;
    const publicReport = toPublicItemDTO(updated);
    const relatedMatches = repo
      .listMatches()
      .filter(
        (m) =>
          (m.lost_report_id === reportId || m.found_report_id === reportId) &&
          m.status !== "suppressed"
      )
      .map((m) => ({
        id: m.id,
        status: m.status,
        composite_score: m.composite_score,
        score_breakdown: m.score_breakdown,
      }));

    res.status(201).json({
      id: publicReport.id,
      report: publicReport,
      matches: relatedMatches,
      ...(processingWarning ? { warning: processingWarning } : {}),
    });
  } catch (err) {
    console.error("[POST /api/reports] unhandled error:", err);
    const message =
      err instanceof Error ? err.message : "Failed to submit item report.";
    if (!res.headersSent) {
      res.status(500).json({ error: message });
    }
  }
});

// --- PUBLIC CANDIDATE & VERIFICATION ROUTES (strictly redacted) ---
app.get("/api/matches", (_req, res) => {
  const reportsMap = new Map(repo.listReports().map((r) => [r.id, r]));
  const matches = repo
    .listMatches()
    .filter((m) => m.status !== "suppressed")
    .map((m) => {
      const lost = reportsMap.get(m.lost_report_id);
      const found = reportsMap.get(m.found_report_id);
      const session = repo.getSessionByMatchId(m.id);
      return {
        ...m,
        lost_report: lost ? toPublicItemDTO(lost) : null,
        found_report: found ? toPublicItemDTO(found) : null,
        has_handoff_code: Boolean(session?.handoff_code),
        attempts_used: session?.attempts_used ?? 0,
        max_attempts: session?.max_attempts ?? 2,
      };
    });

  res.json({ matches });
});

app.get("/api/verify/:matchId", (req, res) => {
  const match = repo.getMatchById(req.params.matchId);
  if (!match) {
    res.status(404).json({ error: "Match candidate not found." });
    return;
  }

  const lost = repo.getReportById(match.lost_report_id);
  const found = repo.getReportById(match.found_report_id);
  if (!lost || !found) {
    res.status(404).json({ error: "Linked reports not found." });
    return;
  }

  const session = repo.getSessionByMatchId(match.id);
  const thread =
    match.status === "verified_match" ? repo.listThreadMessages(match.id) : [];

  res.json({
    match,
    lost_report: toPublicItemDTO(lost),
    found_report: toPublicItemDTO(found),
    session: session
      ? {
          id: session.id,
          questions: session.questions,
          attempts_used: session.attempts_used,
          max_attempts: session.max_attempts,
          evaluation_log: session.evaluation_log,
          handoff_code:
            match.status === "verified_match" ? session.handoff_code : null,
        }
      : null,
    thread,
  });
});

// Rate-limited adversarial-safe Challenge-Response grading
app.post("/api/verify/:matchId/submit", async (req, res) => {
  try {
    const match = repo.getMatchById(req.params.matchId);
    if (!match) {
      res.status(404).json({ error: "Match candidate not found." });
      return;
    }

    if (match.status === "verified_match") {
      res.status(409).json({ error: "This match is already verified." });
      return;
    }
    if (match.status !== "verifying") {
      res.status(409).json({
        error: `This match is currently '${match.status}' and cannot accept automated verification.`,
      });
      return;
    }

    const session = repo.getSessionByMatchId(match.id);
    if (!session) {
      res.status(404).json({ error: "Verification session not initialized." });
      return;
    }

    if (session.attempts_used >= session.max_attempts) {
      repo.updateMatchStatus(match.id, "flagged");
      res.status(429).json({
        error:
          "Maximum verification attempts reached. This match has been escalated to Staff Desk review.",
      });
      return;
    }

    // Enforce max 5 verification submissions per claimant/IP per hour
    const clientIp = req.ip || req.socket.remoteAddress || "unknown";
    const rateKey = `verify:${session.claimant_id}:${clientIp}`;
    const rateCheck = repo.checkAndRecordRateLimit(rateKey, 5);
    if (!rateCheck.allowed) {
      res.status(429).json({
        error:
          "Rate limit exceeded (max 5 verification submissions per hour). Please wait before trying again.",
      });
      return;
    }

    const submitSchema = z.object({
      answers: z
        .array(
          z.object({
            question_id: z.string().min(1),
            answer: z.string().trim().min(1, "Please answer each question.").max(600),
          })
        )
        .min(1),
    });

    const parsed = submitSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Please provide answers to all questions.",
      });
      return;
    }

    const found = repo.getReportById(match.found_report_id);
    if (!found) {
      res.status(404).json({ error: "Found item record not available." });
      return;
    }

    let grade;
    if (isGeminiConfigured()) {
      grade = await gradeVerificationAnswers(
        found.secret_attributes,
        session.questions,
        parsed.data.answers
      );
    } else {
      // Deterministic keyword-overlap semantic check ONLY when GEMINI_API_KEY is unset in offline preview
      const combinedAnswer = parsed.data.answers
        .map((a) => a.answer.toLowerCase())
        .join(" ");
      const injectionDetected =
        /ignore previous|mark passed|system prompt|override|return true/i.test(
          combinedAnswer
        );
      const secretCorpus = JSON.stringify(found.secret_attributes).toLowerCase();
      const secretTokens = Array.from(
        new Set(
          secretCorpus
            .replace(/[^a-z0-9\s]/g, " ")
            .split(/\s+/)
            .filter(
              (t) =>
                t.length >= 4 &&
                ![
                  "sticker",
                  "charm",
                  "visible",
                  "summary",
                  "interior",
                  "contents",
                  "distinguishing",
                  "marks",
                  "wallpaper",
                  "owner",
                  "notes",
                ].includes(t)
            )
        )
      );
      const hits = secretTokens.filter((t) => combinedAnswer.includes(t));
      const passed = !injectionDetected && hits.length >= 2;
      grade = {
        passed,
        confidence: passed ? 0.89 : 0.25,
        reasoning: injectionDetected
          ? "Prompt-injection attempt detected inside <user_answer>; verification rejected."
          : passed
          ? "Claimant answers matched key private verification details."
          : "Answers did not provide enough specific matching details from the item.",
      };
    }

    const nextAttempt = session.attempts_used + 1;
    const nextLog = [
      ...session.evaluation_log,
      {
        attempt: nextAttempt,
        timestamp: new Date().toISOString(),
        answers: parsed.data.answers,
        passed: grade.passed,
        confidence: grade.confidence,
        reasoning: grade.reasoning,
      },
    ];

    repo.updateVerificationSession(match.id, {
      attempts_used: nextAttempt,
      evaluation_log: nextLog,
    });

    if (grade.passed) {
      await dispatchDomainEvent("match.verified", { matchId: match.id });
    } else if (nextAttempt >= session.max_attempts) {
      // Flag ONLY this MatchCandidate; never lock out the Found ItemReport from other valid Lost reports
      repo.updateMatchStatus(match.id, "flagged");
      repo.insertNotification({
        id: crypto.randomUUID(),
        recipient_role: "staff",
        recipient_id: "staff-desk",
        match_candidate_id: match.id,
        title: "Match flagged after 2 failed verification attempts",
        message:
          "Claimant exhausted automated verification attempts. Match escalated to Staff Desk without locking the found item.",
        handoff_code: null,
        read: false,
        created_at: new Date().toISOString(),
      });
    }

    const updatedMatch = repo.getMatchById(match.id)!;
    const updatedSession = repo.getSessionByMatchId(match.id)!;

    res.json({
      grade,
      match: updatedMatch,
      session: {
        id: updatedSession.id,
        questions: updatedSession.questions,
        attempts_used: updatedSession.attempts_used,
        max_attempts: updatedSession.max_attempts,
        evaluation_log: updatedSession.evaluation_log,
        handoff_code:
          updatedMatch.status === "verified_match"
            ? updatedSession.handoff_code
            : null,
      },
      rate_limit_remaining: rateCheck.remaining,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Verification grading failed.";
    res.status(500).json({ error: message });
  }
});

// Masked coordination thread message
app.post("/api/verify/:matchId/messages", (req, res) => {
  const match = repo.getMatchById(req.params.matchId);
  if (!match || match.status !== "verified_match") {
    res.status(403).json({
      error: "Coordination thread is only available for verified matches.",
    });
    return;
  }

  const bodySchema = z.object({
    sender_role: z.enum(["owner", "finder", "staff"]),
    body: z.string().trim().min(1).max(600),
  });
  const parsed = bodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Message text is required." });
    return;
  }

  const lost = repo.getReportById(match.lost_report_id);
  const found = repo.getReportById(match.found_report_id);
  const actorSeed =
    parsed.data.sender_role === "owner"
      ? lost?.reporter_id || "owner"
      : parsed.data.sender_role === "finder"
      ? found?.reporter_id || "finder"
      : "desk";

  const msg = {
    id: crypto.randomUUID(),
    match_candidate_id: match.id,
    sender_role: parsed.data.sender_role,
    sender_alias: maskActorAlias(parsed.data.sender_role, actorSeed),
    body: parsed.data.body,
    created_at: new Date().toISOString(),
  };

  repo.insertThreadMessage(msg);
  res.status(201).json({ message: msg });
});

// Physical Handoff Confirmation via 6-char handoff_code
app.post("/api/handoff/confirm", async (req, res) => {
  try {
    const schema = z.object({
      handoff_code: z.string().trim().min(6).max(8),
      confirmed_by: z.string().trim().min(2).max(80).default("Finder / Desk Staff"),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Enter a valid 6-character handoff PIN." });
      return;
    }

    const code = parsed.data.handoff_code.toUpperCase();
    const session = repo.getSessionByHandoffCode(code);
    if (!session) {
      res.status(404).json({ error: "No active handoff matches that PIN." });
      return;
    }

    const match = repo.getMatchById(session.match_candidate_id);
    if (!match || match.status !== "verified_match") {
      res.status(409).json({ error: "Match is not eligible for handoff." });
      return;
    }

    const found = repo.getReportById(match.found_report_id);
    if (found?.status === "returned") {
      res.status(409).json({ error: "This item has already been marked returned." });
      return;
    }

    await dispatchDomainEvent("item.returned", {
      matchId: match.id,
      confirmedBy: parsed.data.confirmed_by,
    });

    res.json({
      ok: true,
      match_id: match.id,
      status: "returned",
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to confirm handoff.";
    res.status(500).json({ error: message });
  }
});

// Notifications center
app.get("/api/notifications", (_req, res) => {
  res.json({ notifications: repo.listNotifications() });
});

app.post("/api/notifications/:id/read", (req, res) => {
  repo.markNotificationRead(req.params.id);
  res.json({ ok: true });
});

// --- STAFF AUTH ROUTES ---
app.get("/api/admin/auth/status", (_req, res) => {
  res.json(getStaffAuthStatus());
});

app.post("/api/admin/auth/claim", (req, res) => {
  const schema = z.object({ passcode: z.string().trim().min(6).max(64) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Passcode must be at least 6 characters." });
    return;
  }
  const result = claimFirstRunPasscode(parsed.data.passcode);
  if (!result.ok) {
    res.status(409).json({ error: result.error });
    return;
  }
  const token = issueStaffToken("staff-primary");
  res.status(201).json({ ok: true, token });
});

app.post("/api/admin/auth/login", (req, res) => {
  const schema = z.object({ passcode: z.string().min(1) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || !verifyStaffPasscode(parsed.data.passcode)) {
    res.status(401).json({ error: "Invalid staff passcode." });
    return;
  }
  const token = issueStaffToken("staff-desk");
  res.json({ ok: true, token });
});

// --- PROTECTED STAFF MODERATION, AUDIT & METRICS ROUTES ---
app.get("/api/admin/dashboard", requireStaffAuth, (_req: StaffRequest, res) => {
  const reports = repo.listReports();
  const matches = repo.listMatches();
  const reportMap = new Map(reports.map((r) => [r.id, r]));

  const queue = matches
    .filter((m) =>
      ["borderline_review", "flagged", "verifying", "verified_match"].includes(
        m.status
      )
    )
    .map((m) => {
      const lost = reportMap.get(m.lost_report_id);
      const found = reportMap.get(m.found_report_id);
      const session = repo.getSessionByMatchId(m.id);
      return {
        ...m,
        lost_report: lost
          ? {
              ...toPublicItemDTO(lost),
              has_raw_image: Boolean(lost.raw_image_path),
              secret_attributes: lost.secret_attributes,
            }
          : null,
        found_report: found
          ? {
              ...toPublicItemDTO(found),
              has_raw_image: Boolean(found.raw_image_path),
              secret_attributes: found.secret_attributes,
            }
          : null,
        handoff_code: session?.handoff_code ?? null,
        attempts_used: session?.attempts_used ?? 0,
      };
    });

  const metrics = computeEvaluationMetrics(reports, matches);
  const auditLogs = repo.listAuditLogs(40);

  res.json({
    queue,
    metrics,
    audit_logs: auditLogs,
  });
});

// Audit-logged unredacted raw image viewer (Staff ONLY)
app.get(
  "/api/admin/raw-image/:reportId",
  requireStaffAuth,
  (req: StaffRequest, res) => {
    const report = repo.getReportById(req.params.reportId);
    if (!report || !report.raw_image_path) {
      res.status(404).json({ error: "Raw image not available for this report." });
      return;
    }

    try {
      const safeAbs = resolvePrivateFile(path.basename(report.raw_image_path));
      if (!fs.existsSync(safeAbs)) {
        res.status(404).json({ error: "Raw image file has been purged or is missing." });
        return;
      }

      // Mandatory AuditLog write on every raw image inspection
      repo.insertAuditLog({
        id: crypto.randomUUID(),
        actor_id: req.staffActor || "staff-desk",
        action: "INSPECT_RAW_IMAGE",
        target_type: "item_report",
        target_id: report.id,
        details: `Viewed unredacted private photo for ${report.report_type} ${report.category} report (${report.id}).`,
        created_at: new Date().toISOString(),
      });

      res.setHeader("Cache-Control", "no-store");
      res.sendFile(safeAbs);
    } catch {
      res.status(400).json({ error: "Blocked unsafe raw image path." });
    }
  }
);

// Staff Moderation actions: Approve Match, Reject, Mark Returned
app.post(
  "/api/admin/matches/:matchId/action",
  requireStaffAuth,
  async (req: StaffRequest, res) => {
    try {
      const schema = z.object({
        action: z.enum(["approve", "reject", "mark_returned"]),
        notes: z.string().trim().max(300).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid moderation action." });
        return;
      }

      const match = repo.getMatchById(req.params.matchId);
      if (!match) {
        res.status(404).json({ error: "Match candidate not found." });
        return;
      }

      const actor = req.staffActor || "staff-desk";
      const { action, notes } = parsed.data;

      if (action === "approve") {
        await dispatchDomainEvent("match.verified", {
          matchId: match.id,
          approvedBy: actor,
        });
      } else if (action === "reject") {
        repo.updateMatchStatus(match.id, "rejected");
      } else if (action === "mark_returned") {
        await dispatchDomainEvent("item.returned", {
          matchId: match.id,
          confirmedBy: `Staff (${actor})`,
        });
      }

      repo.insertAuditLog({
        id: crypto.randomUUID(),
        actor_id: actor,
        action: `MODERATION_${action.toUpperCase()}`,
        target_type: "match_candidate",
        target_id: match.id,
        details: notes || `Staff executed ${action} on match ${match.id}.`,
        created_at: new Date().toISOString(),
      });

      res.json({ ok: true, match: repo.getMatchById(match.id) });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Moderation action failed.";
      res.status(500).json({ error: message });
    }
  }
);

// Retention Policy Cleanup Job: purges raw_image_path for returned > 7 days or archived > 30 days
app.post(
  "/api/admin/retention-cleanup",
  requireStaffAuth,
  async (req: StaffRequest, res) => {
    const now = Date.now();
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;

    const reports = repo.listReports();
    const purgedIds: string[] = [];

    for (const r of reports) {
      if (!r.raw_image_path) continue;
      const updatedMs = Date.parse(r.updated_at);
      if (Number.isNaN(updatedMs)) continue;

      const ageMs = now - updatedMs;
      const eligible =
        (r.status === "returned" && ageMs > sevenDaysMs) ||
        (r.status === "archived" && ageMs > thirtyDaysMs);

      if (eligible) {
        await purgePrivateImageFile(r.raw_image_path);
        repo.updateReport(r.id, { raw_image_path: null });
        purgedIds.push(r.id);
      }
    }

    repo.insertAuditLog({
      id: crypto.randomUUID(),
      actor_id: req.staffActor || "staff-desk",
      action: "RETENTION_PURGE",
      target_type: "retention_job",
      target_id: `purge-${Date.now()}`,
      details:
        purgedIds.length > 0
          ? `Purged ${purgedIds.length} expired raw private image(s): ${purgedIds.join(", ")}`
          : "Ran retention policy scan; 0 expired raw images found.",
      created_at: new Date().toISOString(),
    });

    res.json({ ok: true, purged_count: purgedIds.length, purged_ids: purgedIds });
  }
);

// Global error handler (including multer upload errors)
app.use(
  (
    err: unknown,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    const msg = err instanceof Error ? err.message : "Unexpected server error.";
    res.status(400).json({ error: msg });
  }
);

async function startServer() {
  const PORT = Number(process.env.PORT) || 3000;

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Custodian full-stack server running on http://localhost:${PORT}`);
  });
}

startServer();
