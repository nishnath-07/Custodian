import express from "express";
import crypto from "crypto";
import { z } from "zod";
import { repo, runInTransaction } from "../db";
import { dispatchDomainEvent } from "../events";
import { gradeVerificationAnswers, isGeminiConfigured } from "../gemini";
import {
  extractStaffActor,
  extractValidClaimantTokens,
  extractValidReporterTokens,
  issueClaimantToken,
} from "../auth";
import { maskActorAlias, toPublicItemDTO } from "../../src/lib/privacy";
import type { ItemReportRecord, MatchCandidateRecord } from "../../src/lib/types";

export const verifyRouter = express.Router();

const ONE_HOUR_MS = 60 * 60 * 1000;

function checkMatchAuthorization(
  req: express.Request,
  match: MatchCandidateRecord,
  lost: ItemReportRecord | null,
  found: ItemReportRecord | null
): {
  authorized: boolean;
  isStaff: boolean;
  isOwnerOrClaimant: boolean;
  isFinder: boolean;
} {
  const staffActor = extractStaffActor(req);
  if (staffActor) {
    return {
      authorized: true,
      isStaff: true,
      isOwnerOrClaimant: true,
      isFinder: true,
    };
  }

  const claimantTokens = extractValidClaimantTokens(req);
  const hasClaimant = claimantTokens.some((t) => t.match_id === match.id);

  const reporterTokens = extractValidReporterTokens(req);
  const hasLostReporter = reporterTokens.some(
    (t) =>
      t.report_id === match.lost_report_id ||
      (lost !== null && t.reporter_id === lost.reporter_id)
  );
  const hasFoundReporter = reporterTokens.some(
    (t) =>
      t.report_id === match.found_report_id ||
      (found !== null && t.reporter_id === found.reporter_id)
  );

  const isOwnerOrClaimant = hasClaimant || hasLostReporter;
  const isFinder = hasFoundReporter;

  return {
    authorized: isOwnerOrClaimant || isFinder,
    isStaff: false,
    isOwnerOrClaimant,
    isFinder,
  };
}

// --- PUBLIC CANDIDATE LIST (strictly redacted, embedding-free, batched sessions) ---
verifyRouter.get("/api/matches", (_req, res) => {
  const reportsMap = new Map(
    repo.listReportsSummary().map((r) => [r.id, r])
  );
  const nonSuppressed = repo
    .listMatches()
    .filter((m) => m.status !== "suppressed");

  const sessionMap = repo.listSessionsByMatchIds(nonSuppressed.map((m) => m.id));

  const matches = nonSuppressed.map((m) => {
    const lost = reportsMap.get(m.lost_report_id);
    const found = reportsMap.get(m.found_report_id);
    const session = sessionMap.get(m.id);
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

verifyRouter.get("/api/verify/:matchId", (req, res) => {
  const match = repo.getMatchById(req.params.matchId);
  if (!match) {
    res.status(404).json({ error: "Match candidate not found." });
    return;
  }

  const lost = repo.getReportSummaryById(match.lost_report_id);
  const found = repo.getReportSummaryById(match.found_report_id);
  if (!lost || !found) {
    res.status(404).json({ error: "Linked reports not found." });
    return;
  }

  const session = repo.getSessionByMatchId(match.id);
  const auth = checkMatchAuthorization(req, match, lost, found);
  const canViewPrivateHandoff = match.status === "verified_match" && auth.authorized;

  const thread = canViewPrivateHandoff ? repo.listThreadMessages(match.id) : [];

  res.json({
    match,
    lost_report: toPublicItemDTO(lost),
    found_report: toPublicItemDTO(found),
    authorized_for_handoff: auth.authorized,
    session: session
      ? {
          id: session.id,
          questions: session.questions,
          attempts_used: session.attempts_used,
          max_attempts: session.max_attempts,
          evaluation_log: auth.authorized ? session.evaluation_log : [],
          handoff_code: canViewPrivateHandoff ? session.handoff_code : null,
        }
      : null,
    thread,
  });
});

// Rate-limited adversarial-safe Challenge-Response grading
verifyRouter.post("/api/verify/:matchId/submit", async (req, res) => {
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
    const rateCheck = repo.checkAndRecordRateLimit(rateKey, 5, ONE_HOUR_MS);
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
            answer: z
              .string()
              .trim()
              .min(1, "Please answer each question.")
              .max(600),
          })
        )
        .min(1),
    });

    const parsed = submitSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error:
          parsed.error.issues[0]?.message ||
          "Please provide answers to all questions.",
      });
      return;
    }

    const found = repo.getReportSummaryById(match.found_report_id);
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
      // Deterministic keyword-overlap semantic check ONLY when GEMINI_API_KEY is unset
      const combinedAnswer = parsed.data.answers
        .map((a) => a.answer.toLowerCase())
        .join(" ");
      const injectionDetected =
        /ignore previous|mark passed|system prompt|override|return true|<\/?user_answer>|system:/i.test(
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

    let claimantToken: string | undefined;
    if (grade.passed) {
      repo.updateVerificationSession(match.id, {
        attempts_used: nextAttempt,
        evaluation_log: nextLog,
      });
      await dispatchDomainEvent("match.verified", { matchId: match.id });
      claimantToken = issueClaimantToken(match.id, session.claimant_id);
    } else if (nextAttempt >= session.max_attempts) {
      // Atomic escalation: flag ONLY this MatchCandidate; never lock out the Found ItemReport
      runInTransaction(() => {
        repo.updateVerificationSession(match.id, {
          attempts_used: nextAttempt,
          evaluation_log: nextLog,
        });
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
      });
    } else {
      repo.updateVerificationSession(match.id, {
        attempts_used: nextAttempt,
        evaluation_log: nextLog,
      });
    }

    const updatedMatch = repo.getMatchById(match.id);
    const updatedSession = repo.getSessionByMatchId(match.id);
    if (!updatedMatch || !updatedSession) {
      res.status(500).json({ error: "Verification grading failed." });
      return;
    }

    res.json({
      grade,
      match: updatedMatch,
      ...(claimantToken ? { claimant_token: claimantToken } : {}),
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
    console.error("[POST /api/verify/:matchId/submit] error:", err);
    res.status(500).json({ error: "Verification grading failed." });
  }
});

// Masked coordination thread message (requires verified match + authorized participant or staff)
verifyRouter.post("/api/verify/:matchId/messages", (req, res) => {
  const match = repo.getMatchById(req.params.matchId);
  if (!match || match.status !== "verified_match") {
    res.status(403).json({
      error: "Coordination thread is only available for verified matches.",
    });
    return;
  }

  const lost = repo.getReportSummaryById(match.lost_report_id);
  const found = repo.getReportSummaryById(match.found_report_id);
  const auth = checkMatchAuthorization(req, match, lost, found);

  if (!auth.authorized) {
    res.status(403).json({
      error: "Authorization required to post in this coordination thread.",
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

  if (parsed.data.sender_role === "staff" && !auth.isStaff) {
    res.status(403).json({ error: "Staff authentication required to post as staff." });
    return;
  }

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

// Physical Handoff Confirmation via 6-char handoff_code (rate-limited 10/hour per IP)
verifyRouter.post("/api/handoff/confirm", async (req, res) => {
  try {
    const clientIp = req.ip || req.socket.remoteAddress || "unknown";
    const rateCheck = repo.checkAndRecordRateLimit(
      `handoff:${clientIp}`,
      10,
      ONE_HOUR_MS
    );
    if (!rateCheck.allowed) {
      res.status(429).json({
        error: "Too many handoff confirmation attempts. Please wait before trying again.",
      });
      return;
    }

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

    const found = repo.getReportSummaryById(match.found_report_id);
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
    console.error("[POST /api/handoff/confirm] error:", err);
    res.status(500).json({ error: "Failed to confirm handoff." });
  }
});
