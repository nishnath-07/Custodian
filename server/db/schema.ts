import { sqliteTable, text, integer, real } from "drizzle-orm/sqlite-core";

export const itemReports = sqliteTable("item_reports", {
  id: text("id").primaryKey(),
  report_type: text("report_type").notNull(), // "lost" | "found"
  reporter_id: text("reporter_id").notNull(),
  reporter_contact: text("reporter_contact").notNull(),
  category: text("category").notNull(), // "electronics" | "ids_wallets" | "bags"
  description: text("description").notNull(),
  public_tags_json: text("public_tags_json").notNull().default("[]"),
  raw_image_path: text("raw_image_path"),
  redacted_image_url: text("redacted_image_url"),
  visual_caption: text("visual_caption"),
  text_embedding_json: text("text_embedding_json"),
  visual_caption_embedding_json: text("visual_caption_embedding_json"),
  location_json: text("location_json").notNull(),
  timestamp_start: text("timestamp_start").notNull(),
  timestamp_end: text("timestamp_end").notNull(),
  status: text("status").notNull().default("open"), // open | locked_for_handoff | returned | archived
  redaction_policy_json: text("redaction_policy_json").notNull(),
  secret_attributes_json: text("secret_attributes_json").notNull().default("{}"),
  ground_truth_pair_id: text("ground_truth_pair_id"),
  created_at: text("created_at").notNull(),
  updated_at: text("updated_at").notNull(),
});

export const matchCandidates = sqliteTable("match_candidates", {
  id: text("id").primaryKey(),
  lost_report_id: text("lost_report_id").notNull(),
  found_report_id: text("found_report_id").notNull(),
  composite_score: real("composite_score").notNull(),
  score_breakdown_json: text("score_breakdown_json").notNull(),
  status: text("status").notNull(), // suppressed | borderline_review | verifying | verified_match | rejected | flagged
  created_at: text("created_at").notNull(),
  updated_at: text("updated_at").notNull(),
});

export const verificationSessions = sqliteTable("verification_sessions", {
  id: text("id").primaryKey(),
  match_candidate_id: text("match_candidate_id").notNull().unique(),
  claimant_id: text("claimant_id").notNull(),
  questions_json: text("questions_json").notNull().default("[]"),
  attempts_used: integer("attempts_used").notNull().default(0),
  max_attempts: integer("max_attempts").notNull().default(2),
  evaluation_log_json: text("evaluation_log_json").notNull().default("[]"),
  handoff_code: text("handoff_code"),
  created_at: text("created_at").notNull(),
  updated_at: text("updated_at").notNull(),
});

export const notifications = sqliteTable("notifications", {
  id: text("id").primaryKey(),
  recipient_role: text("recipient_role").notNull(), // owner | finder | staff
  recipient_id: text("recipient_id").notNull(),
  match_candidate_id: text("match_candidate_id"),
  title: text("title").notNull(),
  message: text("message").notNull(),
  handoff_code: text("handoff_code"),
  read: integer("read").notNull().default(0),
  created_at: text("created_at").notNull(),
});

export const threadMessages = sqliteTable("thread_messages", {
  id: text("id").primaryKey(),
  match_candidate_id: text("match_candidate_id").notNull(),
  sender_role: text("sender_role").notNull(), // owner | finder | staff
  sender_alias: text("sender_alias").notNull(),
  body: text("body").notNull(),
  created_at: text("created_at").notNull(),
});

export const auditLogs = sqliteTable("audit_logs", {
  id: text("id").primaryKey(),
  actor_id: text("actor_id").notNull(),
  action: text("action").notNull(),
  target_type: text("target_type").notNull(),
  target_id: text("target_id").notNull(),
  details: text("details").notNull(),
  created_at: text("created_at").notNull(),
});

export const rateLimits = sqliteTable("rate_limits", {
  id: text("id").primaryKey(),
  limiter_key: text("limiter_key").notNull(),
  created_at_ms: integer("created_at_ms").notNull(),
});

export const staffCredentials = sqliteTable("staff_credentials", {
  id: text("id").primaryKey(),
  passcode_hash: text("passcode_hash").notNull(),
  salt: text("salt").notNull(),
  claimed_at: text("claimed_at").notNull(),
});

export const eventJobs = sqliteTable("event_jobs", {
  id: text("id").primaryKey(),
  event_name: text("event_name").notNull(),
  idempotency_key: text("idempotency_key").notNull().unique(),
  payload_json: text("payload_json").notNull(),
  status: text("status").notNull().default("pending"), // pending | completed | failed
  error_message: text("error_message"),
  created_at: text("created_at").notNull(),
  processed_at: text("processed_at"),
});
