import test from "node:test";
import assert from "node:assert/strict";
import {
  computeCompositeMatch,
  computeSpatiotemporalScore,
  cosineSimilarity,
  routeMatchThreshold,
} from "./matching";
import {
  hasUsableSecretAttributes,
  normalizedBoxesToPixels,
  toPublicItemDTO,
} from "./privacy";
import { computeEvaluationMetrics } from "./metrics";
import type { ItemReportRecord, MatchCandidateRecord } from "./types";

function makeUnitVec(seedIndex: number, dim = 16): number[] {
  const vec = new Array<number>(dim).fill(0);
  vec[seedIndex % dim] = 1;
  return vec;
}

function makeReport(overrides: Partial<ItemReportRecord> = {}): ItemReportRecord {
  const now = new Date("2026-12-09T14:00:00.000Z").toISOString();
  return {
    id: "rep-1",
    report_type: "lost",
    reporter_id: "user-123",
    reporter_contact: "alex@university.edu",
    category: "electronics",
    description: "Silver 14-inch laptop left in North Reading Library",
    public_tags: ["silver", "laptop", "aluminum", "14-inch"],
    raw_image_path: "/storage/private/secret-raw.jpg",
    redacted_image_url: "/api/public-images/redacted.jpg",
    visual_caption: null,
    text_embedding: makeUnitVec(0),
    visual_caption_embedding: null,
    location: { zone_id: "lib_north", spot_details: "2nd floor oak table" },
    timestamp_start: "2026-12-09T13:00:00.000Z",
    timestamp_end: "2026-12-09T15:00:00.000Z",
    status: "open",
    redaction_policy: {
      pii_detected: true,
      hide_raw_image: false,
      blur_boxes: [{ ymin: 700, xmin: 635, ymax: 825, xmax: 840, reason: "sticky_note_pii" }],
    },
    secret_attributes: {
      sticker_or_charm: "Green Trail Blazers Mt. Rainier pine sticker",
      visible_pii_summary: "Yellow sticky note reading Alex M. 555-0198",
    },
    ground_truth_pair_id: "pair-laptop",
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

test("toPublicItemDTO strictly strips all private and secret fields", () => {
  const report = makeReport();
  const dto = toPublicItemDTO(report) as unknown as Record<string, unknown>;

  assert.equal("secret_attributes" in dto, false);
  assert.equal("raw_image_path" in dto, false);
  assert.equal("reporter_contact" in dto, false);
  assert.equal("reporter_id" in dto, false);
  assert.equal("text_embedding" in dto, false);
  assert.equal("visual_caption_embedding" in dto, false);
  assert.equal(dto.redacted_image_url, "/api/public-images/redacted.jpg");
});

test("toPublicItemDTO hides redacted_image_url when hide_raw_image is true", () => {
  const wallet = makeReport({
    category: "ids_wallets",
    redaction_policy: {
      pii_detected: true,
      hide_raw_image: true,
      blur_boxes: [{ ymin: 410, xmin: 215, ymax: 675, xmax: 485, reason: "student_id" }],
    },
  });
  const dto = toPublicItemDTO(wallet);
  assert.equal(dto.hide_raw_image, true);
  assert.equal(dto.redacted_image_url, null);
});

test("hasUsableSecretAttributes enforces Empty-Secret Guard", () => {
  assert.equal(hasUsableSecretAttributes({}), false);
  assert.equal(
    hasUsableSecretAttributes({ distinguishing_marks: ["", "  "], owner_notes: "no" }),
    false
  );
  assert.equal(
    hasUsableSecretAttributes({ sticker_or_charm: "Brass compass enamel pin" }),
    true
  );
});

test("normalizedBoxesToPixels converts 0-1000 boxes safely with clamping", () => {
  const rects = normalizedBoxesToPixels(
    [{ ymin: 500, xmin: 250, ymax: 1050, xmax: 750, reason: "id_card" }],
    1000,
    800
  );
  assert.equal(rects.length, 1);
  assert.equal(rects[0].left, 250);
  assert.equal(rects[0].top, 400);
  assert.equal(rects[0].width, 500);
  assert.equal(rects[0].height, 400);
});

test("photo-less Lost report crosses 0.80 threshold via dynamic weight renormalization", () => {
  const vec = [0.7, 0.5, 0.4, 0.3, 0.1, 0, 0, 0];
  const lost = makeReport({
    id: "lost-laptop",
    report_type: "lost",
    visual_caption_embedding: null,
    text_embedding: vec,
    location: { zone_id: "lib_north" },
    timestamp_start: "2026-12-09T13:00:00.000Z",
    timestamp_end: "2026-12-09T15:00:00.000Z",
  });
  const found = makeReport({
    id: "found-laptop",
    report_type: "found",
    text_embedding: vec,
    visual_caption_embedding: vec,
    location: { zone_id: "lib_north" },
    timestamp_start: "2026-12-09T14:15:00.000Z",
    timestamp_end: "2026-12-09T14:15:00.000Z",
  });

  const result = computeCompositeMatch(lost, found);
  assert.equal(result.score_breakdown.mode, "cross_modal_photoless_lost");
  assert.ok(result.composite_score >= 0.8, `Expected >= 0.80, got ${result.composite_score}`);
  assert.equal(result.status, "verifying");
});

test("both-photo borderline match routes to borderline_review (0.55 - 0.79)", () => {
  const lost = makeReport({
    id: "lost-bag",
    report_type: "lost",
    category: "bags",
    public_tags: ["slate", "gray", "commuter", "backpack", "nylon"],
    text_embedding: [0.8, 0.6, 0.0, 0.0],
    visual_caption_embedding: [0.85, 0.5, 0.0, 0.1],
    location: { zone_id: "cafe_commons" },
    timestamp_start: "2026-12-09T10:00:00.000Z",
    timestamp_end: "2026-12-09T12:00:00.000Z",
  });
  const found = makeReport({
    id: "found-bag",
    report_type: "found",
    category: "bags",
    public_tags: ["charcoal", "gray", "canvas", "backpack"],
    text_embedding: [0.35, 0.55, 0.75, 0.1],
    visual_caption_embedding: [0.3, 0.5, 0.8, 0.1],
    location: { zone_id: "eng_quad" },
    timestamp_start: "2026-12-09T15:30:00.000Z",
    timestamp_end: "2026-12-09T15:30:00.000Z",
  });

  const result = computeCompositeMatch(lost, found);
  assert.equal(result.score_breakdown.mode, "multimodal_both_photos");
  assert.ok(
    result.composite_score >= 0.55 && result.composite_score < 0.8,
    `Expected 0.55..0.79, got ${result.composite_score}`
  );
  assert.equal(result.status, "borderline_review");
});

test("spatiotemporal score decays smoothly across zone distance and elapsed hours", () => {
  const lost = makeReport({
    location: { zone_id: "lib_north" },
    timestamp_start: "2026-12-09T12:00:00.000Z",
    timestamp_end: "2026-12-09T14:00:00.000Z",
  });
  const exact = computeSpatiotemporalScore(
    lost,
    makeReport({
      location: { zone_id: "lib_north" },
      timestamp_start: "2026-12-09T13:00:00.000Z",
      timestamp_end: "2026-12-09T13:00:00.000Z",
    })
  );
  const adjacentLater = computeSpatiotemporalScore(
    lost,
    makeReport({
      location: { zone_id: "cafe_commons" },
      timestamp_start: "2026-12-09T19:00:00.000Z",
      timestamp_end: "2026-12-09T19:00:00.000Z",
    })
  );
  const farLater = computeSpatiotemporalScore(
    lost,
    makeReport({
      location: { zone_id: "rec_center" },
      timestamp_start: "2026-12-11T19:00:00.000Z",
      timestamp_end: "2026-12-11T19:00:00.000Z",
    })
  );

  assert.equal(exact, 1);
  assert.ok(exact > adjacentLater && adjacentLater > farLater);
});

test("threshold routing boundaries behave deterministically", () => {
  assert.equal(routeMatchThreshold(0.8), "verifying");
  assert.equal(routeMatchThreshold(0.7999), "borderline_review");
  assert.equal(routeMatchThreshold(0.55), "borderline_review");
  assert.equal(routeMatchThreshold(0.5499), "suppressed");
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
});

test("computeEvaluationMetrics calculates Recall@5, precision, median time, and recovery rate", () => {
  const lost1 = makeReport({
    id: "l1",
    report_type: "lost",
    status: "returned",
    ground_truth_pair_id: "pair-1",
    created_at: "2026-12-09T14:00:00.000Z",
  });
  const found1 = makeReport({
    id: "f1",
    report_type: "found",
    status: "returned",
    ground_truth_pair_id: "pair-1",
    created_at: "2026-12-09T14:05:00.000Z",
  });
  const lost2 = makeReport({
    id: "l2",
    report_type: "lost",
    status: "open",
    ground_truth_pair_id: "pair-2",
    created_at: "2026-12-09T15:00:00.000Z",
  });
  const found2 = makeReport({
    id: "f2",
    report_type: "found",
    status: "open",
    ground_truth_pair_id: "pair-2",
    created_at: "2026-12-09T15:02:00.000Z",
  });

  const matches: MatchCandidateRecord[] = [
    {
      id: "m1",
      lost_report_id: "l1",
      found_report_id: "f1",
      composite_score: 0.91,
      score_breakdown: {
        semantic: 0.9,
        visual_cross_modal: 0.9,
        spatiotemporal: 0.95,
        category: 0.9,
        mode: "cross_modal_photoless_lost",
      },
      status: "verified_match",
      created_at: "2026-12-09T14:06:00.000Z",
      updated_at: "2026-12-09T14:06:00.000Z",
    },
    {
      id: "m2",
      lost_report_id: "l2",
      found_report_id: "f2",
      composite_score: 0.67,
      score_breakdown: {
        semantic: 0.65,
        visual_cross_modal: 0.65,
        spatiotemporal: 0.7,
        category: 0.7,
        mode: "multimodal_both_photos",
      },
      status: "borderline_review",
      created_at: "2026-12-09T15:04:00.000Z",
      updated_at: "2026-12-09T15:04:00.000Z",
    },
  ];

  const metrics = computeEvaluationMetrics([lost1, found1, lost2, found2], matches);
  assert.equal(metrics.recall_at_5, 1);
  assert.equal(metrics.overall_recovery_rate, 0.5);
  assert.equal(metrics.verification_precision, 1);
  assert.equal(metrics.median_time_to_match_minutes, 5);
  assert.equal(metrics.borderline_pending_count, 1);
});
