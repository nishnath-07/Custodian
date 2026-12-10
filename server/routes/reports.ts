import express from "express";
import multer from "multer";
import fs from "fs";
import crypto from "crypto";
import { z } from "zod";
import { repo, type ReportSummaryFilters } from "../db";
import {
  ingestRawImageStripExif,
  InvalidImageError,
  resolvePublicFile,
} from "../storage";
import { dispatchDomainEvent } from "../events";
import { issueReporterToken } from "../auth";
import { toPublicItemDTO } from "../../src/lib/privacy";
import { ZONE_MAP } from "../../src/lib/zones";
import type {
  ItemCategory,
  ItemReportRecord,
  ItemStatus,
  ReportType,
  SecretAttributes,
} from "../../src/lib/types";

export const reportsRouter = express.Router();

// Multer in-memory upload (max 20MB, strictly validated image MIME types)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/^image\//i.test(file.mimetype)) {
      cb(null, true);
    } else {
      cb(
        new InvalidImageError(
          "Only image files (JPEG, PNG, WebP, HEIC) are supported."
        )
      );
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
  description: z
    .string()
    .trim()
    .min(10, "Please provide at least 10 characters describing the item.")
    .max(1200),
  zone_id: z.string().refine((zoneId) => Boolean(ZONE_MAP[zoneId]), "Select a valid campus zone."),
  spot_details: z.string().trim().max(240).optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  timestamp_start: z.string().min(4),
  timestamp_end: z.string().min(4).optional(),
  reporter_contact: z
    .string()
    .trim()
    .min(3, "Contact reference is required for recovery notifications.")
    .max(160),
  public_tags: z.string().optional(),
  secret_notes: z.string().trim().max(800).optional(),
  secret_sticker: z.string().trim().max(300).optional(),
  secret_interior: z.string().trim().max(400).optional(),
});

const VALID_STATUSES: ReadonlySet<string> = new Set([
  "open",
  "locked_for_handoff",
  "returned",
  "archived",
]);

// --- PUBLIC REDACTED IMAGE ROUTE ONLY (/storage/private is NEVER publicly mounted) ---
reportsRouter.get("/api/public-images/:filename", (req, res) => {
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

// --- PUBLIC BROWSE & REPORTS (STRICTLY toPublicItemDTO, NO EMBEDDING COLUMNS) ---
reportsRouter.get("/api/reports", (req, res) => {
  const reportType = req.query.report_type as string | undefined;
  const category = req.query.category as string | undefined;
  const zoneId = req.query.zone_id as string | undefined;
  const status = req.query.status as string | undefined;
  const q = ((req.query.q as string) || "").trim();
  const limitParam = Number(req.query.limit);
  const offsetParam = Number(req.query.offset);

  const filters: ReportSummaryFilters = {};
  if (reportType === "lost" || reportType === "found") {
    filters.report_type = reportType;
  }
  if (
    category === "electronics" ||
    category === "ids_wallets" ||
    category === "bags"
  ) {
    filters.category = category;
  }
  if (zoneId && ZONE_MAP[zoneId]) {
    filters.zone_id = zoneId;
  }
  if (status && status !== "all" && VALID_STATUSES.has(status)) {
    filters.status = status as ItemStatus;
  }
  if (q.length > 0) {
    filters.q = q;
  }
  if (Number.isInteger(limitParam) && limitParam > 0) {
    filters.limit = limitParam;
  }
  if (Number.isInteger(offsetParam) && offsetParam >= 0) {
    filters.offset = offsetParam;
  }

  const items = repo.listReportsSummary(filters);

  // STRICT PRIVACY BOUNDARY: always serialize through toPublicItemDTO
  res.json({ items: items.map(toPublicItemDTO) });
});

reportsRouter.post("/api/reports", async (req, res) => {
  try {
    // Parse multipart FormData safely inside try/catch so upload errors always return valid JSON
    const contentType = req.headers["content-type"] || "";
    if (contentType.includes("multipart/form-data")) {
      try {
        await parseSinglePhotoUpload(req, res);
      } catch (uploadErr) {
        if (uploadErr instanceof InvalidImageError) {
          res.status(400).json({ error: uploadErr.message });
          return;
        }
        if (uploadErr instanceof multer.MulterError) {
          res.status(400).json({
            error:
              uploadErr.code === "LIMIT_FILE_SIZE"
                ? "Uploaded photo exceeds the 20MB size limit."
                : "Failed to parse uploaded photo.",
          });
          return;
        }
        res.status(400).json({ error: "Failed to parse uploaded photo." });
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
      try {
        const ingested = await ingestRawImageStripExif(req.file.buffer, reportId);
        rawImagePath = ingested.rawAbsPath;
      } catch (imgErr) {
        if (imgErr instanceof InvalidImageError) {
          res.status(400).json({ error: imgErr.message });
          return;
        }
        throw imgErr;
      }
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
    const safeStartIso = Number.isNaN(startDate.getTime())
      ? now
      : startDate.toISOString();
    const safeEndIso = Number.isNaN(endDate.getTime())
      ? safeStartIso
      : endDate.toISOString();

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
      const pipelinePromise = dispatchDomainEvent("report.created", {
        reportId,
      }).catch((pipelineErr) => {
        console.error(
          `[POST /api/reports] background pipeline error for ${reportId}:`,
          pipelineErr instanceof Error ? pipelineErr.message : String(pipelineErr)
        );
        processingWarning =
          "Report saved, but AI redaction or matching encountered an issue and will be retried.";
      });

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
      .listMatchesForReport(reportId)
      .filter((m) => m.status !== "suppressed")
      .map((m) => ({
        id: m.id,
        status: m.status,
        composite_score: m.composite_score,
        score_breakdown: m.score_breakdown,
      }));

    const reporterToken = issueReporterToken(
      report.id,
      report.reporter_id,
      report.report_type
    );

    res.status(201).json({
      id: publicReport.id,
      report: publicReport,
      reporter_token: reporterToken,
      matches: relatedMatches,
      ...(processingWarning ? { warning: processingWarning } : {}),
    });
  } catch (err) {
    console.error("[POST /api/reports] unhandled error:", err);
    if (!res.headersSent) {
      res.status(500).json({ error: "Failed to submit item report." });
    }
  }
});
