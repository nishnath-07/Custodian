import type {
  BlurBox,
  ItemReportRecord,
  PublicItemDTO,
  SecretAttributes,
} from "./types";
import { getZoneLabel } from "./zones";

/**
 * STRICT PRIVACY BOUNDARY SERIALIZER
 * Strips secret_attributes, raw_image_path, reporter_contact, reporter_id,
 * ground_truth_pair_id, and embedding vectors.
 * Never returns raw image URLs; only returns redacted_image_url when hide_raw_image is false.
 */
export function toPublicItemDTO(report: ItemReportRecord): PublicItemDTO {
  const hideRaw = Boolean(report.redaction_policy?.hide_raw_image);
  const safeImageUrl = hideRaw ? null : report.redacted_image_url;

  return {
    id: report.id,
    report_type: report.report_type,
    category: report.category,
    description: report.description,
    public_tags: Array.isArray(report.public_tags) ? [...report.public_tags] : [],
    redacted_image_url: safeImageUrl,
    hide_raw_image: hideRaw,
    pii_detected: Boolean(report.redaction_policy?.pii_detected),
    blur_box_count: Array.isArray(report.redaction_policy?.blur_boxes)
      ? report.redaction_policy.blur_boxes.length
      : 0,
    visual_caption: report.visual_caption ?? null,
    location: {
      zone_id: report.location.zone_id,
      zone_label: getZoneLabel(report.location.zone_id),
      spot_details: report.location.spot_details,
      lat: report.location.lat,
      lng: report.location.lng,
    },
    timestamp_start: report.timestamp_start,
    timestamp_end: report.timestamp_end,
    status: report.status,
    created_at: report.created_at,
    updated_at: report.updated_at,
  };
}

/**
 * Empty-Secret Guard:
 * Checks whether secret_attributes contains at least one concrete, verifiable fact
 * so the Verification Agent never hallucinates questions from empty ground truth.
 */
export function hasUsableSecretAttributes(
  secrets: SecretAttributes | null | undefined
): boolean {
  if (!secrets || typeof secrets !== "object") return false;

  const listFacts = [
    ...(Array.isArray(secrets.distinguishing_marks)
      ? secrets.distinguishing_marks
      : []),
    ...(Array.isArray(secrets.interior_contents) ? secrets.interior_contents : []),
  ]
    .map((s) => (typeof s === "string" ? s.trim() : ""))
    .filter((s) => s.length >= 3);

  const scalarFacts = [
    secrets.sticker_or_charm,
    secrets.lock_screen_or_wallpaper,
    secrets.id_or_serial_hint,
    secrets.visible_pii_summary,
    secrets.owner_notes,
  ]
    .map((s) => (typeof s === "string" ? s.trim() : ""))
    .filter((s) => s.length >= 3);

  return listFacts.length + scalarFacts.length > 0;
}

export interface PixelRect {
  left: number;
  top: number;
  width: number;
  height: number;
  reason: string;
}

/**
 * Converts Gemini normalized 0-1000 bounding boxes into clamped pixel rectangles.
 */
export function normalizedBoxesToPixels(
  boxes: BlurBox[],
  imageWidth: number,
  imageHeight: number
): PixelRect[] {
  if (imageWidth <= 0 || imageHeight <= 0 || !Array.isArray(boxes)) return [];

  const rects: PixelRect[] = [];
  for (const box of boxes) {
    const ymin = Math.max(0, Math.min(1000, Number(box.ymin) || 0));
    const xmin = Math.max(0, Math.min(1000, Number(box.xmin) || 0));
    const ymax = Math.max(0, Math.min(1000, Number(box.ymax) || 0));
    const xmax = Math.max(0, Math.min(1000, Number(box.xmax) || 0));

    if (ymax <= ymin || xmax <= xmin) continue;

    const left = Math.max(0, Math.floor((xmin / 1000) * imageWidth));
    const top = Math.max(0, Math.floor((ymin / 1000) * imageHeight));
    const right = Math.min(imageWidth, Math.ceil((xmax / 1000) * imageWidth));
    const bottom = Math.min(imageHeight, Math.ceil((ymax / 1000) * imageHeight));
    const width = right - left;
    const height = bottom - top;

    if (width >= 4 && height >= 4) {
      rects.push({
        left,
        top,
        width,
        height,
        reason: box.reason || "pii",
      });
    }
  }
  return rects;
}

export function maskActorAlias(role: "owner" | "finder" | "staff", id: string): string {
  const shortCode = id.replace(/[^a-zA-Z0-9]/g, "").slice(-4).toUpperCase() || "0000";
  if (role === "staff") return `Desk Staff #${shortCode}`;
  if (role === "finder") return `Finder #${shortCode}`;
  return `Verified Owner #${shortCode}`;
}
