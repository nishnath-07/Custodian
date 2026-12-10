export type ReportType = "lost" | "found";

export type ItemCategory = "electronics" | "ids_wallets" | "bags";

export type ItemStatus =
  | "open"
  | "locked_for_handoff"
  | "returned"
  | "archived";

export type MatchStatus =
  | "suppressed"
  | "borderline_review"
  | "verifying"
  | "verified_match"
  | "rejected"
  | "flagged";

export interface ItemLocation {
  lat?: number;
  lng?: number;
  zone_id: string;
  spot_details?: string;
}

export interface BlurBox {
  ymin: number; // 0-1000 normalized
  xmin: number; // 0-1000 normalized
  ymax: number; // 0-1000 normalized
  xmax: number; // 0-1000 normalized
  reason: string;
}

export interface RedactionPolicy {
  pii_detected: boolean;
  hide_raw_image: boolean;
  blur_boxes: BlurBox[];
}

export interface SecretAttributes {
  distinguishing_marks?: string[];
  sticker_or_charm?: string;
  interior_contents?: string[];
  lock_screen_or_wallpaper?: string;
  id_or_serial_hint?: string;
  visible_pii_summary?: string;
  owner_notes?: string;
}

export interface ItemReportRecord {
  id: string;
  report_type: ReportType;
  reporter_id: string;
  reporter_contact: string;
  category: ItemCategory;
  description: string;
  public_tags: string[];
  raw_image_path: string | null;
  redacted_image_url: string | null;
  visual_caption: string | null;
  text_embedding: number[] | null;
  visual_caption_embedding: number[] | null;
  location: ItemLocation;
  timestamp_start: string;
  timestamp_end: string;
  status: ItemStatus;
  redaction_policy: RedactionPolicy;
  secret_attributes: SecretAttributes;
  ground_truth_pair_id?: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Public-safe serializer output.
 * STRICT PRIVACY BOUNDARY: NEVER contains secret_attributes, raw_image_path,
 * reporter_contact, text_embedding, or visual_caption_embedding.
 */
export interface PublicItemDTO {
  id: string;
  report_type: ReportType;
  category: ItemCategory;
  description: string;
  public_tags: string[];
  redacted_image_url: string | null;
  hide_raw_image: boolean;
  pii_detected: boolean;
  blur_box_count: number;
  visual_caption: string | null;
  location: {
    zone_id: string;
    zone_label: string;
    spot_details?: string;
    lat?: number;
    lng?: number;
  };
  timestamp_start: string;
  timestamp_end: string;
  status: ItemStatus;
  created_at: string;
  updated_at: string;
}

export interface ScoreBreakdown {
  semantic: number;
  visual_cross_modal: number;
  spatiotemporal: number;
  category: number;
  mode: "multimodal_both_photos" | "cross_modal_photoless_lost";
}

export interface MatchCandidateRecord {
  id: string;
  lost_report_id: string;
  found_report_id: string;
  composite_score: number;
  score_breakdown: ScoreBreakdown;
  status: MatchStatus;
  created_at: string;
  updated_at: string;
}

export interface VerificationQuestion {
  id: string;
  prompt: string;
  attribute_key: string;
}

export interface EvaluationLogEntry {
  attempt: number;
  timestamp: string;
  answers: Array<{ question_id: string; answer: string }>;
  passed: boolean;
  confidence: number;
  reasoning: string;
}

export interface VerificationSessionRecord {
  id: string;
  match_candidate_id: string;
  claimant_id: string;
  questions: VerificationQuestion[];
  attempts_used: number;
  max_attempts: number;
  evaluation_log: EvaluationLogEntry[];
  handoff_code: string | null;
  created_at: string;
  updated_at: string;
}

export interface NotificationRecord {
  id: string;
  recipient_role: "owner" | "finder" | "staff";
  recipient_id: string;
  match_candidate_id: string | null;
  title: string;
  message: string;
  handoff_code: string | null;
  read: boolean;
  created_at: string;
}

export interface ThreadMessageRecord {
  id: string;
  match_candidate_id: string;
  sender_role: "owner" | "finder" | "staff";
  sender_alias: string;
  body: string;
  created_at: string;
}

export interface AuditLogRecord {
  id: string;
  actor_id: string;
  action: string;
  target_type: "item_report" | "match_candidate" | "retention_job";
  target_id: string;
  details: string;
  created_at: string;
}

export interface EvaluationMetrics {
  recall_at_5: number | null;
  labeled_pairs_evaluated: number;
  labeled_pairs_recalled: number;
  verification_precision: number | null;
  verified_matches_count: number;
  median_time_to_match_minutes: number | null;
  overall_recovery_rate: number | null;
  returned_items_count: number;
  total_lost_reports: number;
  total_found_reports: number;
  borderline_pending_count: number;
  flagged_pending_count: number;
}
