import express from "express";
import { repo } from "../db";
import {
  extractStaffActor,
  extractValidClaimantTokens,
  extractValidReporterTokens,
} from "../auth";
import type { NotificationRecord } from "../../src/lib/types";

export const notificationsRouter = express.Router();

function redactPinInMessage(message: string, handoffCode: string | null): string {
  let sanitized = message.replace(/\bPIN\s+[A-Z0-9]{6,8}\b/gi, "PIN [REDACTED]");
  if (handoffCode && handoffCode.trim().length > 0) {
    const escaped = handoffCode.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    sanitized = sanitized.replace(new RegExp(escaped, "gi"), "[REDACTED]");
  }
  return sanitized;
}

notificationsRouter.get("/api/notifications", (req, res) => {
  const isStaff = Boolean(extractStaffActor(req));
  const claimantTokens = extractValidClaimantTokens(req);
  const reporterTokens = extractValidReporterTokens(req);

  const all = repo.listNotifications();
  if (isStaff) {
    res.json({ notifications: all });
    return;
  }

  const authorizedReporterIds = new Set(reporterTokens.map((t) => t.reporter_id));
  const authorizedClaimantMatchIds = new Set(claimantTokens.map((t) => t.match_id));
  const authorizedClaimantIds = new Set(claimantTokens.map((t) => t.claimant_id));

  const filtered: NotificationRecord[] = all
    .filter((n) => n.recipient_role !== "staff")
    .map((n) => {
      const isAuthorizedRecipient =
        authorizedReporterIds.has(n.recipient_id) ||
        authorizedClaimantIds.has(n.recipient_id) ||
        (n.match_candidate_id !== null &&
          authorizedClaimantMatchIds.has(n.match_candidate_id));

      if (isAuthorizedRecipient) {
        return n;
      }

      return {
        ...n,
        handoff_code: null,
        message: redactPinInMessage(n.message, n.handoff_code),
      };
    });

  res.json({ notifications: filtered });
});

notificationsRouter.post("/api/notifications/:id/read", (req, res) => {
  const existing = repo.getNotificationById(req.params.id);
  if (!existing) {
    res.status(404).json({ error: "Notification not found." });
    return;
  }
  if (existing.recipient_role === "staff" && !extractStaffActor(req)) {
    res.status(403).json({ error: "Staff authentication required." });
    return;
  }
  repo.markNotificationRead(req.params.id);
  res.json({ ok: true });
});
