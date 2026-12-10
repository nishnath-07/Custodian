import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  like,
  lt,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import fs from "fs";
import path from "path";
import * as schema from "./schema";
import type {
  AuditLogRecord,
  EvaluationLogEntry,
  ItemCategory,
  ItemLocation,
  ItemReportRecord,
  ItemStatus,
  MatchCandidateRecord,
  MatchStatus,
  NotificationRecord,
  RedactionPolicy,
  ReportType,
  ScoreBreakdown,
  SecretAttributes,
  ThreadMessageRecord,
  VerificationQuestion,
  VerificationSessionRecord,
} from "../../src/lib/types";

const DEFAULT_DB_PATH = process.env.VERCEL
  ? "/tmp/custodian.db"
  : "./data/custodian.db";

const DB_PATH = path.resolve(
  process.cwd(),
  process.env.DATABASE_PATH || DEFAULT_DB_PATH
);

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

export const sqlite = new Database(DB_PATH);
sqlite.pragma("journal_mode = WAL");
sqlite.pragma("foreign_keys = ON");

// Deterministic zero-config schema bootstrap (PostgreSQL-portable structure)
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS item_reports (
    id TEXT PRIMARY KEY,
    report_type TEXT NOT NULL,
    reporter_id TEXT NOT NULL,
    reporter_contact TEXT NOT NULL,
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    public_tags_json TEXT NOT NULL DEFAULT '[]',
    raw_image_path TEXT,
    redacted_image_url TEXT,
    visual_caption TEXT,
    text_embedding_json TEXT,
    visual_caption_embedding_json TEXT,
    location_json TEXT NOT NULL,
    timestamp_start TEXT NOT NULL,
    timestamp_end TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    redaction_policy_json TEXT NOT NULL,
    secret_attributes_json TEXT NOT NULL DEFAULT '{}',
    ground_truth_pair_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_reports_type_status_category
    ON item_reports (report_type, status, category);

  CREATE INDEX IF NOT EXISTS idx_reports_created_at
    ON item_reports (created_at DESC);

  CREATE TABLE IF NOT EXISTS match_candidates (
    id TEXT PRIMARY KEY,
    lost_report_id TEXT NOT NULL,
    found_report_id TEXT NOT NULL,
    composite_score REAL NOT NULL,
    score_breakdown_json TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_match_pair
    ON match_candidates (lost_report_id, found_report_id);

  CREATE INDEX IF NOT EXISTS idx_matches_status_score
    ON match_candidates (status, composite_score DESC);

  CREATE INDEX IF NOT EXISTS idx_matches_lost_report
    ON match_candidates (lost_report_id);

  CREATE INDEX IF NOT EXISTS idx_matches_found_report
    ON match_candidates (found_report_id);

  CREATE TABLE IF NOT EXISTS verification_sessions (
    id TEXT PRIMARY KEY,
    match_candidate_id TEXT NOT NULL UNIQUE,
    claimant_id TEXT NOT NULL,
    questions_json TEXT NOT NULL DEFAULT '[]',
    attempts_used INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 2,
    evaluation_log_json TEXT NOT NULL DEFAULT '[]',
    handoff_code TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    recipient_role TEXT NOT NULL,
    recipient_id TEXT NOT NULL,
    match_candidate_id TEXT,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    handoff_code TEXT,
    read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_notifications_created_at
    ON notifications (created_at DESC);

  CREATE TABLE IF NOT EXISTS thread_messages (
    id TEXT PRIMARY KEY,
    match_candidate_id TEXT NOT NULL,
    sender_role TEXT NOT NULL,
    sender_alias TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_thread_match_created
    ON thread_messages (match_candidate_id, created_at ASC);

  CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    actor_id TEXT NOT NULL,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    details TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rate_limits (
    id TEXT PRIMARY KEY,
    limiter_key TEXT NOT NULL,
    created_at_ms INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_rate_limits_key_time
    ON rate_limits (limiter_key, created_at_ms);

  CREATE TABLE IF NOT EXISTS staff_credentials (
    id TEXT PRIMARY KEY,
    passcode_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    claimed_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS event_jobs (
    id TEXT PRIMARY KEY,
    event_name TEXT NOT NULL,
    idempotency_key TEXT NOT NULL UNIQUE,
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    error_message TEXT,
    created_at TEXT NOT NULL,
    processed_at TEXT
  );
`);

export const db = drizzle(sqlite, { schema });

export function runInTransaction<T>(fn: () => T): T {
  return sqlite.transaction(fn)();
}

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

type ReportSummaryRow = Omit<
  typeof schema.itemReports.$inferSelect,
  "text_embedding_json" | "visual_caption_embedding_json"
>;

export function hydrateReportSummary(row: ReportSummaryRow): ItemReportRecord {
  return {
    id: row.id,
    report_type: row.report_type as ReportType,
    reporter_id: row.reporter_id,
    reporter_contact: row.reporter_contact,
    category: row.category as ItemCategory,
    description: row.description,
    public_tags: safeJson<string[]>(row.public_tags_json, []),
    raw_image_path: row.raw_image_path,
    redacted_image_url: row.redacted_image_url,
    visual_caption: row.visual_caption,
    text_embedding: null,
    visual_caption_embedding: null,
    location: safeJson<ItemLocation>(row.location_json, { zone_id: "lib_north" }),
    timestamp_start: row.timestamp_start,
    timestamp_end: row.timestamp_end,
    status: row.status as ItemStatus,
    redaction_policy: safeJson<RedactionPolicy>(row.redaction_policy_json, {
      pii_detected: false,
      hide_raw_image: false,
      blur_boxes: [],
    }),
    secret_attributes: safeJson<SecretAttributes>(row.secret_attributes_json, {}),
    ground_truth_pair_id: row.ground_truth_pair_id,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function hydrateReport(
  row: typeof schema.itemReports.$inferSelect
): ItemReportRecord {
  return {
    ...hydrateReportSummary(row),
    text_embedding: safeJson<number[] | null>(row.text_embedding_json, null),
    visual_caption_embedding: safeJson<number[] | null>(
      row.visual_caption_embedding_json,
      null
    ),
  };
}

export function hydrateMatch(
  row: typeof schema.matchCandidates.$inferSelect
): MatchCandidateRecord {
  return {
    id: row.id,
    lost_report_id: row.lost_report_id,
    found_report_id: row.found_report_id,
    composite_score: row.composite_score,
    score_breakdown: safeJson<ScoreBreakdown>(row.score_breakdown_json, {
      semantic: 0,
      visual_cross_modal: 0,
      spatiotemporal: 0,
      category: 0,
      mode: "cross_modal_photoless_lost",
    }),
    status: row.status as MatchStatus,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function hydrateSession(
  row: typeof schema.verificationSessions.$inferSelect
): VerificationSessionRecord {
  return {
    id: row.id,
    match_candidate_id: row.match_candidate_id,
    claimant_id: row.claimant_id,
    questions: safeJson<VerificationQuestion[]>(row.questions_json, []),
    attempts_used: row.attempts_used,
    max_attempts: row.max_attempts,
    evaluation_log: safeJson<EvaluationLogEntry[]>(row.evaluation_log_json, []),
    handoff_code: row.handoff_code,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export interface ReportSummaryFilters {
  report_type?: ReportType;
  category?: ItemCategory;
  zone_id?: string;
  status?: ItemStatus;
  q?: string;
  limit?: number;
  offset?: number;
}

const REPORT_SUMMARY_COLUMNS = {
  id: schema.itemReports.id,
  report_type: schema.itemReports.report_type,
  reporter_id: schema.itemReports.reporter_id,
  reporter_contact: schema.itemReports.reporter_contact,
  category: schema.itemReports.category,
  description: schema.itemReports.description,
  public_tags_json: schema.itemReports.public_tags_json,
  raw_image_path: schema.itemReports.raw_image_path,
  redacted_image_url: schema.itemReports.redacted_image_url,
  visual_caption: schema.itemReports.visual_caption,
  location_json: schema.itemReports.location_json,
  timestamp_start: schema.itemReports.timestamp_start,
  timestamp_end: schema.itemReports.timestamp_end,
  status: schema.itemReports.status,
  redaction_policy_json: schema.itemReports.redaction_policy_json,
  secret_attributes_json: schema.itemReports.secret_attributes_json,
  ground_truth_pair_id: schema.itemReports.ground_truth_pair_id,
  created_at: schema.itemReports.created_at,
  updated_at: schema.itemReports.updated_at,
};

export const repo = {
  // Reports
  insertReport(report: ItemReportRecord): void {
    db.insert(schema.itemReports)
      .values({
        id: report.id,
        report_type: report.report_type,
        reporter_id: report.reporter_id,
        reporter_contact: report.reporter_contact,
        category: report.category,
        description: report.description,
        public_tags_json: JSON.stringify(report.public_tags),
        raw_image_path: report.raw_image_path,
        redacted_image_url: report.redacted_image_url,
        visual_caption: report.visual_caption,
        text_embedding_json: report.text_embedding
          ? JSON.stringify(report.text_embedding)
          : null,
        visual_caption_embedding_json: report.visual_caption_embedding
          ? JSON.stringify(report.visual_caption_embedding)
          : null,
        location_json: JSON.stringify(report.location),
        timestamp_start: report.timestamp_start,
        timestamp_end: report.timestamp_end,
        status: report.status,
        redaction_policy_json: JSON.stringify(report.redaction_policy),
        secret_attributes_json: JSON.stringify(report.secret_attributes),
        ground_truth_pair_id: report.ground_truth_pair_id ?? null,
        created_at: report.created_at,
        updated_at: report.updated_at,
      })
      .run();
  },

  getReportById(id: string): ItemReportRecord | null {
    const row = db
      .select()
      .from(schema.itemReports)
      .where(eq(schema.itemReports.id, id))
      .get();
    return row ? hydrateReport(row) : null;
  },

  getReportSummaryById(id: string): ItemReportRecord | null {
    const row = db
      .select(REPORT_SUMMARY_COLUMNS)
      .from(schema.itemReports)
      .where(eq(schema.itemReports.id, id))
      .get();
    return row ? hydrateReportSummary(row) : null;
  },

  listReports(): ItemReportRecord[] {
    return db
      .select()
      .from(schema.itemReports)
      .orderBy(desc(schema.itemReports.created_at))
      .all()
      .map(hydrateReport);
  },

  /**
   * Selects all report columns EXCEPT embedding JSON vectors, with SQL WHERE + LIMIT/OFFSET.
   */
  listReportsSummary(filters?: ReportSummaryFilters): ItemReportRecord[] {
    const conditions: SQL[] = [];

    if (filters?.report_type) {
      conditions.push(eq(schema.itemReports.report_type, filters.report_type));
    }
    if (filters?.category) {
      conditions.push(eq(schema.itemReports.category, filters.category));
    }
    if (filters?.status) {
      conditions.push(eq(schema.itemReports.status, filters.status));
    }
    if (filters?.zone_id) {
      conditions.push(
        sql`json_extract(${schema.itemReports.location_json}, '$.zone_id') = ${filters.zone_id}`
      );
    }
    if (filters?.q) {
      const escaped = filters.q.trim().replace(/[%_\\]/g, "\\$&");
      if (escaped.length > 0) {
        const pattern = `%${escaped}%`;
        const textFilter = or(
          like(schema.itemReports.description, pattern),
          like(schema.itemReports.public_tags_json, pattern),
          like(schema.itemReports.visual_caption, pattern)
        );
        if (textFilter) {
          conditions.push(textFilter);
        }
      }
    }

    const baseQuery = db
      .select(REPORT_SUMMARY_COLUMNS)
      .from(schema.itemReports);

    const filteredQuery =
      conditions.length > 0 ? baseQuery.where(and(...conditions)) : baseQuery;

    const orderedQuery = filteredQuery.orderBy(desc(schema.itemReports.created_at));

    const limitVal =
      typeof filters?.limit === "number" && filters.limit > 0
        ? Math.min(filters.limit, 500)
        : undefined;
    const offsetVal =
      typeof filters?.offset === "number" && filters.offset >= 0
        ? filters.offset
        : undefined;

    if (limitVal !== undefined && offsetVal !== undefined) {
      return orderedQuery.limit(limitVal).offset(offsetVal).all().map(hydrateReportSummary);
    }
    if (limitVal !== undefined) {
      return orderedQuery.limit(limitVal).all().map(hydrateReportSummary);
    }
    if (offsetVal !== undefined) {
      return orderedQuery.limit(500).offset(offsetVal).all().map(hydrateReportSummary);
    }

    return orderedQuery.all().map(hydrateReportSummary);
  },

  listOpenOppositeReports(
    reportType: ReportType,
    category: ItemCategory
  ): ItemReportRecord[] {
    const opposite: ReportType = reportType === "lost" ? "found" : "lost";
    return db
      .select()
      .from(schema.itemReports)
      .where(
        and(
          eq(schema.itemReports.report_type, opposite),
          eq(schema.itemReports.status, "open"),
          eq(schema.itemReports.category, category)
        )
      )
      .all()
      .map(hydrateReport);
  },

  updateReport(
    id: string,
    patch: Partial<{
      public_tags: string[];
      raw_image_path: string | null;
      redacted_image_url: string | null;
      visual_caption: string | null;
      text_embedding: number[] | null;
      visual_caption_embedding: number[] | null;
      status: ItemStatus;
      redaction_policy: RedactionPolicy;
      secret_attributes: SecretAttributes;
      updated_at: string;
    }>
  ): void {
    const values: Partial<typeof schema.itemReports.$inferInsert> = {
      updated_at: patch.updated_at ?? new Date().toISOString(),
    };
    if (patch.public_tags !== undefined) {
      values.public_tags_json = JSON.stringify(patch.public_tags);
    }
    if (patch.raw_image_path !== undefined) {
      values.raw_image_path = patch.raw_image_path;
    }
    if (patch.redacted_image_url !== undefined) {
      values.redacted_image_url = patch.redacted_image_url;
    }
    if (patch.visual_caption !== undefined) {
      values.visual_caption = patch.visual_caption;
    }
    if (patch.text_embedding !== undefined) {
      values.text_embedding_json = patch.text_embedding
        ? JSON.stringify(patch.text_embedding)
        : null;
    }
    if (patch.visual_caption_embedding !== undefined) {
      values.visual_caption_embedding_json = patch.visual_caption_embedding
        ? JSON.stringify(patch.visual_caption_embedding)
        : null;
    }
    if (patch.status !== undefined) {
      values.status = patch.status;
    }
    if (patch.redaction_policy !== undefined) {
      values.redaction_policy_json = JSON.stringify(patch.redaction_policy);
    }
    if (patch.secret_attributes !== undefined) {
      values.secret_attributes_json = JSON.stringify(patch.secret_attributes);
    }

    db.update(schema.itemReports)
      .set(values)
      .where(eq(schema.itemReports.id, id))
      .run();
  },

  // Matches
  upsertMatchCandidate(match: MatchCandidateRecord): MatchCandidateRecord {
    const existing = db
      .select()
      .from(schema.matchCandidates)
      .where(
        and(
          eq(schema.matchCandidates.lost_report_id, match.lost_report_id),
          eq(schema.matchCandidates.found_report_id, match.found_report_id)
        )
      )
      .get();

    if (existing) {
      return hydrateMatch(existing);
    }

    db.insert(schema.matchCandidates)
      .values({
        id: match.id,
        lost_report_id: match.lost_report_id,
        found_report_id: match.found_report_id,
        composite_score: match.composite_score,
        score_breakdown_json: JSON.stringify(match.score_breakdown),
        status: match.status,
        created_at: match.created_at,
        updated_at: match.updated_at,
      })
      .run();
    return match;
  },

  getMatchById(id: string): MatchCandidateRecord | null {
    const row = db
      .select()
      .from(schema.matchCandidates)
      .where(eq(schema.matchCandidates.id, id))
      .get();
    return row ? hydrateMatch(row) : null;
  },

  listMatches(): MatchCandidateRecord[] {
    return db
      .select()
      .from(schema.matchCandidates)
      .orderBy(desc(schema.matchCandidates.composite_score))
      .all()
      .map(hydrateMatch);
  },

  listMatchesForReport(reportId: string): MatchCandidateRecord[] {
    return db
      .select()
      .from(schema.matchCandidates)
      .where(
        or(
          eq(schema.matchCandidates.lost_report_id, reportId),
          eq(schema.matchCandidates.found_report_id, reportId)
        )
      )
      .orderBy(desc(schema.matchCandidates.composite_score))
      .all()
      .map(hydrateMatch);
  },

  updateMatchStatus(id: string, status: MatchStatus): void {
    db.update(schema.matchCandidates)
      .set({ status, updated_at: new Date().toISOString() })
      .where(eq(schema.matchCandidates.id, id))
      .run();
  },

  // Verification sessions
  insertVerificationSession(session: VerificationSessionRecord): void {
    db.insert(schema.verificationSessions)
      .values({
        id: session.id,
        match_candidate_id: session.match_candidate_id,
        claimant_id: session.claimant_id,
        questions_json: JSON.stringify(session.questions),
        attempts_used: session.attempts_used,
        max_attempts: session.max_attempts,
        evaluation_log_json: JSON.stringify(session.evaluation_log),
        handoff_code: session.handoff_code,
        created_at: session.created_at,
        updated_at: session.updated_at,
      })
      .run();
  },

  getSessionByMatchId(matchId: string): VerificationSessionRecord | null {
    const row = db
      .select()
      .from(schema.verificationSessions)
      .where(eq(schema.verificationSessions.match_candidate_id, matchId))
      .get();
    return row ? hydrateSession(row) : null;
  },

  listSessionsByMatchIds(matchIds: string[]): Map<string, VerificationSessionRecord> {
    const map = new Map<string, VerificationSessionRecord>();
    if (matchIds.length === 0) return map;

    const uniqueIds = Array.from(new Set(matchIds));
    const rows = db
      .select()
      .from(schema.verificationSessions)
      .where(inArray(schema.verificationSessions.match_candidate_id, uniqueIds))
      .all();

    for (const row of rows) {
      const hydrated = hydrateSession(row);
      map.set(hydrated.match_candidate_id, hydrated);
    }
    return map;
  },

  getSessionByHandoffCode(code: string): VerificationSessionRecord | null {
    const row = db
      .select()
      .from(schema.verificationSessions)
      .where(eq(schema.verificationSessions.handoff_code, code.toUpperCase()))
      .get();
    return row ? hydrateSession(row) : null;
  },

  updateVerificationSession(
    matchId: string,
    patch: Partial<{
      questions: VerificationQuestion[];
      attempts_used: number;
      evaluation_log: EvaluationLogEntry[];
      handoff_code: string | null;
    }>
  ): void {
    const values: Partial<typeof schema.verificationSessions.$inferInsert> = {
      updated_at: new Date().toISOString(),
    };
    if (patch.questions !== undefined) {
      values.questions_json = JSON.stringify(patch.questions);
    }
    if (patch.attempts_used !== undefined) {
      values.attempts_used = patch.attempts_used;
    }
    if (patch.evaluation_log !== undefined) {
      values.evaluation_log_json = JSON.stringify(patch.evaluation_log);
    }
    if (patch.handoff_code !== undefined) {
      values.handoff_code = patch.handoff_code;
    }
    db.update(schema.verificationSessions)
      .set(values)
      .where(eq(schema.verificationSessions.match_candidate_id, matchId))
      .run();
  },

  // Notifications
  insertNotification(n: NotificationRecord): void {
    db.insert(schema.notifications)
      .values({
        id: n.id,
        recipient_role: n.recipient_role,
        recipient_id: n.recipient_id,
        match_candidate_id: n.match_candidate_id,
        title: n.title,
        message: n.message,
        handoff_code: n.handoff_code,
        read: n.read ? 1 : 0,
        created_at: n.created_at,
      })
      .run();
  },

  listNotifications(): NotificationRecord[] {
    return db
      .select()
      .from(schema.notifications)
      .orderBy(desc(schema.notifications.created_at))
      .all()
      .map((r) => ({
        id: r.id,
        recipient_role: r.recipient_role as NotificationRecord["recipient_role"],
        recipient_id: r.recipient_id,
        match_candidate_id: r.match_candidate_id,
        title: r.title,
        message: r.message,
        handoff_code: r.handoff_code,
        read: r.read === 1,
        created_at: r.created_at,
      }));
  },

  getNotificationById(id: string): NotificationRecord | null {
    const r = db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.id, id))
      .get();
    if (!r) return null;
    return {
      id: r.id,
      recipient_role: r.recipient_role as NotificationRecord["recipient_role"],
      recipient_id: r.recipient_id,
      match_candidate_id: r.match_candidate_id,
      title: r.title,
      message: r.message,
      handoff_code: r.handoff_code,
      read: r.read === 1,
      created_at: r.created_at,
    };
  },

  markNotificationRead(id: string): void {
    db.update(schema.notifications)
      .set({ read: 1 })
      .where(eq(schema.notifications.id, id))
      .run();
  },

  // Masked coordination thread
  insertThreadMessage(msg: ThreadMessageRecord): void {
    db.insert(schema.threadMessages).values(msg).run();
  },

  listThreadMessages(matchId: string): ThreadMessageRecord[] {
    return db
      .select()
      .from(schema.threadMessages)
      .where(eq(schema.threadMessages.match_candidate_id, matchId))
      .orderBy(asc(schema.threadMessages.created_at))
      .all()
      .map((r) => ({
        id: r.id,
        match_candidate_id: r.match_candidate_id,
        sender_role: r.sender_role as ThreadMessageRecord["sender_role"],
        sender_alias: r.sender_alias,
        body: r.body,
        created_at: r.created_at,
      }));
  },

  // Audit logs
  insertAuditLog(entry: AuditLogRecord): void {
    db.insert(schema.auditLogs).values(entry).run();
  },

  listAuditLogs(limit = 50): AuditLogRecord[] {
    return db
      .select()
      .from(schema.auditLogs)
      .orderBy(desc(schema.auditLogs.created_at))
      .limit(limit)
      .all()
      .map((r) => ({
        id: r.id,
        actor_id: r.actor_id,
        action: r.action,
        target_type: r.target_type as AuditLogRecord["target_type"],
        target_id: r.target_id,
        details: r.details,
        created_at: r.created_at,
      }));
  },

  // Transactional sliding-window rate limiting
  checkAndRecordRateLimit(
    limiterKey: string,
    maxPerWindow = 5,
    windowMs = 60 * 60 * 1000
  ): {
    allowed: boolean;
    remaining: number;
    count: number;
  } {
    return runInTransaction(() => {
      const now = Date.now();
      const windowStart = now - windowMs;
      const globalStaleCutoff = now - Math.max(windowMs, 24 * 60 * 60 * 1000);

      // Prune expired entries for this key and globally stale records (> 24h)
      db.delete(schema.rateLimits)
        .where(
          or(
            and(
              eq(schema.rateLimits.limiter_key, limiterKey),
              lt(schema.rateLimits.created_at_ms, windowStart)
            ),
            lt(schema.rateLimits.created_at_ms, globalStaleCutoff)
          )
        )
        .run();

      const recent = db
        .select()
        .from(schema.rateLimits)
        .where(
          and(
            eq(schema.rateLimits.limiter_key, limiterKey),
            gte(schema.rateLimits.created_at_ms, windowStart)
          )
        )
        .all();

      if (recent.length >= maxPerWindow) {
        return { allowed: false, remaining: 0, count: recent.length };
      }

      db.insert(schema.rateLimits)
        .values({
          id: `${limiterKey}-${now}-${Math.random().toString(36).slice(2, 8)}`,
          limiter_key: limiterKey,
          created_at_ms: now,
        })
        .run();

      return {
        allowed: true,
        remaining: Math.max(0, maxPerWindow - (recent.length + 1)),
        count: recent.length + 1,
      };
    });
  },

  // Event job idempotency ledger
  tryStartEventJob(
    id: string,
    eventName: string,
    idempotencyKey: string,
    payload: unknown
  ): boolean {
    const existing = db
      .select()
      .from(schema.eventJobs)
      .where(eq(schema.eventJobs.idempotency_key, idempotencyKey))
      .get();
    if (existing) return false;

    db.insert(schema.eventJobs)
      .values({
        id,
        event_name: eventName,
        idempotency_key: idempotencyKey,
        payload_json: JSON.stringify(payload),
        status: "pending",
        created_at: new Date().toISOString(),
      })
      .run();
    return true;
  },

  completeEventJob(idempotencyKey: string, error?: string): void {
    db.update(schema.eventJobs)
      .set({
        status: error ? "failed" : "completed",
        error_message: error ?? null,
        processed_at: new Date().toISOString(),
      })
      .where(eq(schema.eventJobs.idempotency_key, idempotencyKey))
      .run();
  },

  // Staff credentials (first-run fallback when process.env.ADMIN_PASSCODE is unset)
  getStaffCredential() {
    return db
      .select()
      .from(schema.staffCredentials)
      .where(eq(schema.staffCredentials.id, "primary_staff"))
      .get();
  },

  claimStaffCredential(passcodeHash: string, salt: string): boolean {
    return runInTransaction(() => {
      const existing = this.getStaffCredential();
      if (existing) return false;
      db.insert(schema.staffCredentials)
        .values({
          id: "primary_staff",
          passcode_hash: passcodeHash,
          salt,
          claimed_at: new Date().toISOString(),
        })
        .run();
      return true;
    });
  },

  // Reset all domain tables atomically (used cleanly before re-seeding demo data)
  clearDomainData(): void {
    runInTransaction(() => {
      db.delete(schema.threadMessages).run();
      db.delete(schema.notifications).run();
      db.delete(schema.verificationSessions).run();
      db.delete(schema.matchCandidates).run();
      db.delete(schema.itemReports).run();
      db.delete(schema.eventJobs).run();
    });
  },
};
