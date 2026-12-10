import type {
  ItemReportRecord,
  MatchStatus,
  ScoreBreakdown,
} from "./types";
import { ZONE_MAP } from "./zones";

/**
 * Computes cosine similarity between two equal-length vectors,
 * clamped to [0, 1] for non-negative composite scoring.
 */
export function cosineSimilarity(
  a: number[] | null | undefined,
  b: number[] | null | undefined
): number {
  if (!a || !b || a.length === 0 || a.length !== b.length) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i++) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }

  if (normA === 0 || normB === 0) return 0;
  const raw = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  return Math.max(0, Math.min(1, raw));
}

function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Spatiotemporal compatibility score in [0, 1].
 * - Spatial: 1.0 exact zone, 0.78 adjacent zone, smooth exponential distance decay otherwise.
 * - Temporal: 1.0 when Found timestamp falls inside or within 2h of Lost window;
 *   penalizes Found strictly before Lost window starts, decays smoothly by hours elapsed after.
 */
export function computeSpatiotemporalScore(
  lost: Pick<ItemReportRecord, "location" | "timestamp_start" | "timestamp_end">,
  found: Pick<ItemReportRecord, "location" | "timestamp_start" | "timestamp_end">
): number {
  let spatial = 0.25;
  const lostZone = ZONE_MAP[lost.location.zone_id];
  const foundZone = ZONE_MAP[found.location.zone_id];

  if (lost.location.zone_id === found.location.zone_id) {
    spatial = 1.0;
  } else if (
    lostZone &&
    foundZone &&
    (lostZone.adjacent.includes(foundZone.id) ||
      foundZone.adjacent.includes(lostZone.id))
  ) {
    spatial = 0.76;
  } else {
    const lat1 = lost.location.lat ?? lostZone?.lat;
    const lng1 = lost.location.lng ?? lostZone?.lng;
    const lat2 = found.location.lat ?? foundZone?.lat;
    const lng2 = found.location.lng ?? foundZone?.lng;
    if (
      lat1 !== undefined &&
      lng1 !== undefined &&
      lat2 !== undefined &&
      lng2 !== undefined
    ) {
      const meters = haversineMeters(lat1, lng1, lat2, lng2);
      spatial = Math.max(0.1, Math.exp(-meters / 450));
    }
  }

  const lostStartMs = Date.parse(lost.timestamp_start);
  const lostEndMs = Date.parse(lost.timestamp_end || lost.timestamp_start);
  const foundMs = Date.parse(found.timestamp_start);

  let temporal = 0.5;
  if (!Number.isNaN(lostStartMs) && !Number.isNaN(lostEndMs) && !Number.isNaN(foundMs)) {
    const windowStart = Math.min(lostStartMs, lostEndMs);
    const windowEnd = Math.max(lostStartMs, lostEndMs);

    if (foundMs >= windowStart && foundMs <= windowEnd) {
      temporal = 1.0;
    } else if (foundMs > windowEnd) {
      const hoursAfter = (foundMs - windowEnd) / (1000 * 60 * 60);
      if (hoursAfter <= 2) {
        temporal = 1.0 - hoursAfter * 0.03;
      } else {
        temporal = Math.max(0.15, Math.exp(-(hoursAfter - 2) / 36));
      }
    } else {
      // Found recorded earlier than Lost window start — allow small clock/memory skew (<= 3h), decay faster beyond
      const hoursBefore = (windowStart - foundMs) / (1000 * 60 * 60);
      if (hoursBefore <= 1.5) {
        temporal = 0.92;
      } else {
        temporal = Math.max(0.05, Math.exp(-hoursBefore / 6));
      }
    }
  }

  return round4(0.55 * spatial + 0.45 * temporal);
}

/**
 * Category + public tag overlap score in [0, 1].
 */
export function computeCategoryTagOverlap(
  lost: Pick<ItemReportRecord, "category" | "public_tags">,
  found: Pick<ItemReportRecord, "category" | "public_tags">
): number {
  const categoryScore = lost.category === found.category ? 0.65 : 0.0;

  const tokenize = (tags: string[]): Set<string> => {
    const set = new Set<string>();
    for (const raw of tags || []) {
      for (const part of raw
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)) {
        if (part.length >= 2) set.add(part);
      }
    }
    return set;
  };

  const lostTokens = tokenize(lost.public_tags);
  const foundTokens = tokenize(found.public_tags);

  let tagOverlap = 0;
  if (lostTokens.size > 0 && foundTokens.size > 0) {
    let intersection = 0;
    for (const t of lostTokens) {
      if (foundTokens.has(t)) intersection++;
    }
    const union = new Set([...lostTokens, ...foundTokens]).size;
    tagOverlap = union > 0 ? intersection / union : 0;
  } else if (lost.category === found.category) {
    tagOverlap = 0.5;
  }

  return round4(Math.min(1, categoryScore + 0.35 * tagOverlap));
}

/**
 * Dynamic-weight composite matcher:
 * - Both have photos (both have visual_caption_embedding):
 *   0.35 * visual_cross_modal + 0.30 * semantic_text + 0.25 * spatiotemporal + 0.10 * category_tag_overlap
 * - Lost has NO photo:
 *   Compare Lost text_embedding against Found visual_caption_embedding AND text_embedding,
 *   renormalizing weights to:
 *   0.55 * semantic_and_visual_caption + 0.35 * spatiotemporal + 0.10 * category_tag_overlap
 */
export function computeCompositeMatch(
  lost: ItemReportRecord,
  found: ItemReportRecord
): { composite_score: number; score_breakdown: ScoreBreakdown; status: MatchStatus } {
  const semanticText = cosineSimilarity(lost.text_embedding, found.text_embedding);
  const spatiotemporal = computeSpatiotemporalScore(lost, found);
  const category = computeCategoryTagOverlap(lost, found);

  const lostHasPhoto =
    Boolean(lost.visual_caption_embedding && lost.visual_caption_embedding.length > 0);
  const foundHasPhoto =
    Boolean(found.visual_caption_embedding && found.visual_caption_embedding.length > 0);

  let composite = 0;
  let visualCrossModal = 0;
  let mode: ScoreBreakdown["mode"] = "cross_modal_photoless_lost";

  if (lostHasPhoto && foundHasPhoto) {
    mode = "multimodal_both_photos";
    visualCrossModal = cosineSimilarity(
      lost.visual_caption_embedding,
      found.visual_caption_embedding
    );
    composite =
      0.35 * visualCrossModal +
      0.30 * semanticText +
      0.25 * spatiotemporal +
      0.10 * category;
  } else {
    mode = "cross_modal_photoless_lost";
    const textToVisual = foundHasPhoto
      ? cosineSimilarity(lost.text_embedding, found.visual_caption_embedding)
      : semanticText;
    visualCrossModal = textToVisual;
    const semanticAndVisual = foundHasPhoto
      ? 0.55 * textToVisual + 0.45 * semanticText
      : semanticText;

    composite =
      0.55 * semanticAndVisual +
      0.35 * spatiotemporal +
      0.10 * category;
  }

  const clamped = round4(Math.max(0, Math.min(1, composite)));
  const status = routeMatchThreshold(clamped);

  return {
    composite_score: clamped,
    score_breakdown: {
      semantic: round4(semanticText),
      visual_cross_modal: round4(visualCrossModal),
      spatiotemporal: round4(spatiotemporal),
      category: round4(category),
      mode,
    },
    status,
  };
}

/**
 * Deterministic threshold routing:
 * >= 0.80 -> verifying
 * 0.55 - 0.79 -> borderline_review
 * < 0.55 -> suppressed
 */
export function routeMatchThreshold(score: number): MatchStatus {
  if (score >= 0.8) return "verifying";
  if (score >= 0.55) return "borderline_review";
  return "suppressed";
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
