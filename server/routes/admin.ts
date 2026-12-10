import express from "express";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { z } from "zod";
import { repo } from "../db";
import { purgePrivateImageFile, resolvePrivateFile } from "../storage";
import { dispatchDomainEvent } from "../events";
import {
  claimFirstRunPasscode,
  getStaffAuthStatus,
  issueStaffToken,
  requireStaffAuth,
  verifyStaffPasscode,
  type StaffRequest,
} from "../auth";
import { toPublicItemDTO } from "../../src/lib/privacy";
import { computeEvaluationMetrics } from "../../src/lib/metrics";

export const adminRouter = express.Router();

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

// --- STAFF AUTH ROUTES ---
adminRouter.get("/api/admin/auth/status", (_req, res) => {
  res.json(getStaffAuthStatus());
});

adminRouter.post("/api/admin/auth/claim", (req, res) => {
  const clientIp = req.ip || req.socket.remoteAddress || "unknown";
  const rateCheck = repo.checkAndRecordRateLimit(
    `auth:claim:${clientIp}`,
    5,
    FIFTEEN_MINUTES_MS
  );
  if (!rateCheck.allowed) {
    res.status(429).json({
      error: "Too many passcode setup attempts. Please wait 15 minutes before retrying.",
    });
    return;
  }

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

adminRouter.post("/api/admin/auth/login", (req, res) => {
  const clientIp = req.ip || req.socket.remoteAddress || "unknown";
  const rateCheck = repo.checkAndRecordRateLimit(
    `auth:login:${clientIp}`,
    10,
    FIFTEEN_MINUTES_MS
  );
  if (!rateCheck.allowed) {
    res.status(429).json({
      error: "Too many sign-in attempts. Please wait 15 minutes before retrying.",
    });
    return;
  }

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
adminRouter.get(
  "/api/admin/dashboard",
  requireStaffAuth,
  (_req: StaffRequest, res) => {
    const reports = repo.listReportsSummary();
    const matches = repo.listMatches();
    const reportMap = new Map(reports.map((r) => [r.id, r]));

    const relevantMatches = matches.filter((m) =>
      ["borderline_review", "flagged", "verifying", "verified_match"].includes(
        m.status
      )
    );
    const sessionMap = repo.listSessionsByMatchIds(
      relevantMatches.map((m) => m.id)
    );

    const queue = relevantMatches.map((m) => {
      const lost = reportMap.get(m.lost_report_id);
      const found = reportMap.get(m.found_report_id);
      const session = sessionMap.get(m.id);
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
  }
);

// Audit-logged unredacted raw image viewer (Staff ONLY)
adminRouter.get(
  "/api/admin/raw-image/:reportId",
  requireStaffAuth,
  (req: StaffRequest, res) => {
    const report = repo.getReportSummaryById(req.params.reportId);
    if (!report || !report.raw_image_path) {
      res.status(404).json({ error: "Raw image not available for this report." });
      return;
    }

    try {
      const safeAbs = resolvePrivateFile(path.basename(report.raw_image_path));
      if (!fs.existsSync(safeAbs)) {
        res
          .status(404)
          .json({ error: "Raw image file has been purged or is missing." });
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
adminRouter.post(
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
      console.error("[POST /api/admin/matches/:matchId/action] error:", err);
      res.status(500).json({ error: "Moderation action failed." });
    }
  }
);

// Retention Policy Cleanup Job: purges raw_image_path for returned > 7 days or archived > 30 days
adminRouter.post(
  "/api/admin/retention-cleanup",
  requireStaffAuth,
  async (req: StaffRequest, res) => {
    try {
      const now = Date.now();
      const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
      const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;

      const reports = repo.listReportsSummary();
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

      res.json({
        ok: true,
        purged_count: purgedIds.length,
        purged_ids: purgedIds,
      });
    } catch (err) {
      console.error("[POST /api/admin/retention-cleanup] error:", err);
      res.status(500).json({ error: "Retention cleanup failed." });
    }
  }
);
