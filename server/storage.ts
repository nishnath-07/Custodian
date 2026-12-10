import fs from "fs";
import path from "path";
import crypto from "crypto";
import sharp, { type OverlayOptions } from "sharp";
import type { BlurBox } from "../src/lib/types";
import { normalizedBoxesToPixels } from "../src/lib/privacy";

export const STORAGE_ROOT = path.resolve(process.cwd(), "storage");
export const PRIVATE_STORAGE_DIR = path.resolve(STORAGE_ROOT, "private");
export const PUBLIC_STORAGE_DIR = path.resolve(STORAGE_ROOT, "public");

fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true });
fs.mkdirSync(PUBLIC_STORAGE_DIR, { recursive: true });

function assertConfinedPath(baseDir: string, candidatePath: string): string {
  const resolved = path.resolve(candidatePath);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error("Path traversal blocked outside storage boundary.");
  }
  return resolved;
}

export function resolvePrivateFile(filename: string): string {
  const cleanName = path.basename(filename);
  return assertConfinedPath(
    PRIVATE_STORAGE_DIR,
    path.join(PRIVATE_STORAGE_DIR, cleanName)
  );
}

export function resolvePublicFile(filename: string): string {
  const cleanName = path.basename(filename);
  return assertConfinedPath(
    PUBLIC_STORAGE_DIR,
    path.join(PUBLIC_STORAGE_DIR, cleanName)
  );
}

export async function ensureStorageDirs(): Promise<void> {
  await fs.promises.mkdir(PRIVATE_STORAGE_DIR, { recursive: true });
  await fs.promises.mkdir(PUBLIC_STORAGE_DIR, { recursive: true });
}

/**
 * Strips all EXIF / GPS / camera metadata immediately upon ingestion by re-encoding
 * through sharp (which drops metadata by default) and saves raw pixels strictly to /storage/private.
 * Falls back to writing the raw buffer with a warning if sharp cannot decode the image.
 */
export async function ingestRawImageStripExif(
  inputBuffer: Buffer,
  reportId: string
): Promise<{ rawRelativeName: string; rawAbsPath: string; width: number; height: number }> {
  await ensureStorageDirs();

  const safeId = reportId.replace(/[^a-zA-Z0-9_-]/g, "");
  const suffix = crypto.randomBytes(4).toString("hex");
  const filename = `${safeId}_${suffix}_raw.jpg`;
  const targetPath = resolvePrivateFile(filename);

  let width = 1200;
  let height = 900;

  try {
    // .rotate() honors EXIF orientation before dropping all EXIF/GPS tags on output
    const cleanBuffer = await sharp(inputBuffer)
      .rotate()
      .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 88, mozjpeg: true })
      .toBuffer();

    const meta = await sharp(cleanBuffer).metadata();
    width = meta.width ?? 1200;
    height = meta.height ?? 900;
    await fs.promises.writeFile(targetPath, cleanBuffer);
  } catch (err) {
    console.warn(
      `[storage] sharp EXIF-strip fallback triggered for report ${reportId}:`,
      err instanceof Error ? err.message : String(err)
    );
    await fs.promises.writeFile(targetPath, inputBuffer);
  }

  return {
    rawRelativeName: filename,
    rawAbsPath: targetPath,
    width,
    height,
  };
}

/**
 * Generates a public-safe redacted JPEG in /storage/public from a private raw image.
 * Applies heavy Gaussian blur + dark slate privacy mask over each 0-1000 bounding box.
 */
export async function createRedactedPublicImage(
  rawAbsPath: string,
  reportId: string,
  blurBoxes: BlurBox[]
): Promise<{ publicFilename: string; publicUrl: string; appliedCount: number }> {
  await ensureStorageDirs();

  const safeRawPath = assertConfinedPath(PRIVATE_STORAGE_DIR, rawAbsPath);
  const baseBuffer = await fs.promises.readFile(safeRawPath);
  const meta = await sharp(baseBuffer).metadata();
  const width = meta.width ?? 1200;
  const height = meta.height ?? 900;

  const pixelRects = normalizedBoxesToPixels(blurBoxes, width, height);
  const composites: OverlayOptions[] = [];

  for (const rect of pixelRects) {
    const extracted = await sharp(baseBuffer)
      .extract({
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      })
      .blur(26)
      .modulate({ brightness: 0.65 })
      .toBuffer();

    const maskSvg = Buffer.from(
      `<svg width="${rect.width}" height="${rect.height}" xmlns="http://www.w3.org/2000/svg">
        <rect x="0" y="0" width="${rect.width}" height="${rect.height}" rx="6" fill="rgba(15, 23, 42, 0.58)" stroke="rgba(255,255,255,0.45)" stroke-width="2" />
        <text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="#F8FAFC" font-family="sans-serif" font-size="${Math.max(12, Math.min(20, Math.floor(rect.height * 0.24)))}" font-weight="600" letter-spacing="1">REDACTED</text>
      </svg>`
    );

    const maskedPatch = await sharp(extracted)
      .composite([{ input: maskSvg, top: 0, left: 0 }])
      .png()
      .toBuffer();

    composites.push({
      input: maskedPatch,
      top: rect.top,
      left: rect.left,
    });
  }

  const safeId = reportId.replace(/[^a-zA-Z0-9_-]/g, "");
  const suffix = crypto.randomBytes(4).toString("hex");
  const publicFilename = `${safeId}_${suffix}_redacted.jpg`;
  const publicAbsPath = resolvePublicFile(publicFilename);

  let pipeline = sharp(baseBuffer);
  if (composites.length > 0) {
    pipeline = pipeline.composite(composites);
  }
  await pipeline.jpeg({ quality: 86, mozjpeg: true }).toFile(publicAbsPath);

  return {
    publicFilename,
    publicUrl: `/api/public-images/${publicFilename}`,
    appliedCount: composites.length,
  };
}

export async function purgePrivateImageFile(rawPath: string | null): Promise<boolean> {
  if (!rawPath) return false;
  try {
    const abs = assertConfinedPath(PRIVATE_STORAGE_DIR, rawPath);
    if (fs.existsSync(abs)) {
      await fs.promises.unlink(abs);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
