import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { NextFunction, Request, Response } from "express";
import { repo } from "./db";

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const PARTICIPANT_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function loadOrCreateTokenSecret(): Buffer {
  const envSecret = (process.env.SESSION_SECRET || "").trim();
  if (envSecret.length > 0) {
    return crypto.createHash("sha256").update(envSecret, "utf8").digest();
  }

  const secretPath = process.env.VERCEL
    ? "/tmp/.session_secret"
    : path.resolve(process.cwd(), "data", ".session_secret");

  try {
    if (fs.existsSync(secretPath)) {
      const stored = fs.readFileSync(secretPath, "utf8").trim();
      if (stored.length >= 32) {
        return Buffer.from(stored, "hex").length === 32
          ? Buffer.from(stored, "hex")
          : crypto.createHash("sha256").update(stored, "utf8").digest();
      }
    }
  } catch {
    // Fall through to generate a fresh secret file
  }

  const generated = crypto.randomBytes(32);
  try {
    fs.mkdirSync(path.dirname(secretPath), { recursive: true });
    fs.writeFileSync(secretPath, generated.toString("hex"), { mode: 0o600 });
  } catch (err) {
    console.warn(
      "[auth] Could not persist session secret to disk; using in-memory secret:",
      err instanceof Error ? err.message : String(err)
    );
  }
  return generated;
}

const TOKEN_SECRET = loadOrCreateTokenSecret();

function sha256Digest(value: string): Buffer {
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

function signPayload(payload: object): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", TOKEN_SECRET)
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

function verifySignedPayload<T>(token: string): T | null {
  if (!token || !token.includes(".")) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac("sha256", TOKEN_SECRET)
    .update(encoded)
    .digest("base64url");

  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    return JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}

export interface StaffTokenPayload {
  sub: string;
  role: "staff";
  exp: number;
}

export interface ClaimantTokenPayload {
  role: "claimant";
  match_id: string;
  claimant_id: string;
  exp: number;
}

export interface ReporterTokenPayload {
  role: "reporter";
  report_id: string;
  reporter_id: string;
  report_type: "lost" | "found";
  exp: number;
}

export function getStaffAuthStatus(): {
  configured: boolean;
  source: "env" | "claimed" | "unclaimed";
} {
  const envPass = (process.env.ADMIN_PASSCODE || "").trim();
  if (envPass.length > 0) {
    return { configured: true, source: "env" };
  }
  const claimed = repo.getStaffCredential();
  if (claimed) {
    return { configured: true, source: "claimed" };
  }
  return { configured: false, source: "unclaimed" };
}

function hashPasscode(passcode: string, saltHex: string): Buffer {
  return crypto.scryptSync(passcode, saltHex, 64);
}

export function claimFirstRunPasscode(passcode: string): {
  ok: boolean;
  error?: string;
} {
  const status = getStaffAuthStatus();
  if (status.configured) {
    return { ok: false, error: "Staff passcode is already configured." };
  }
  if (!passcode || passcode.trim().length < 6) {
    return { ok: false, error: "Passcode must be at least 6 characters." };
  }
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = hashPasscode(passcode.trim(), salt).toString("hex");
  const saved = repo.claimStaffCredential(derived, salt);
  if (!saved) {
    return { ok: false, error: "Staff passcode was already claimed." };
  }
  return { ok: true };
}

export function verifyStaffPasscode(passcode: string): boolean {
  const input = (passcode || "").trim();
  if (!input) return false;

  const envPass = (process.env.ADMIN_PASSCODE || "").trim();
  if (envPass.length > 0) {
    // Compare SHA-256 digests so passcode length never leaks via timing
    return crypto.timingSafeEqual(sha256Digest(input), sha256Digest(envPass));
  }

  const cred = repo.getStaffCredential();
  if (!cred) return false;

  const derived = hashPasscode(input, cred.salt);
  const stored = Buffer.from(cred.passcode_hash, "hex");
  return derived.length === stored.length && crypto.timingSafeEqual(derived, stored);
}

export function issueStaffToken(staffId = "desk-staff"): string {
  const payload: StaffTokenPayload = {
    sub: staffId,
    role: "staff",
    exp: Date.now() + SESSION_TTL_MS,
  };
  return signPayload(payload);
}

export function verifyStaffToken(token: string): StaffTokenPayload | null {
  const payload = verifySignedPayload<StaffTokenPayload>(token);
  if (!payload || payload.role !== "staff" || payload.exp < Date.now()) {
    return null;
  }
  return payload;
}

export function issueClaimantToken(matchId: string, claimantId: string): string {
  const payload: ClaimantTokenPayload = {
    role: "claimant",
    match_id: matchId,
    claimant_id: claimantId,
    exp: Date.now() + PARTICIPANT_TOKEN_TTL_MS,
  };
  return signPayload(payload);
}

export function verifyClaimantToken(
  token: string,
  expectedMatchId?: string
): ClaimantTokenPayload | null {
  const payload = verifySignedPayload<ClaimantTokenPayload>(token);
  if (!payload || payload.role !== "claimant" || payload.exp < Date.now()) {
    return null;
  }
  if (expectedMatchId && payload.match_id !== expectedMatchId) {
    return null;
  }
  return payload;
}

export function issueReporterToken(
  reportId: string,
  reporterId: string,
  reportType: "lost" | "found"
): string {
  const payload: ReporterTokenPayload = {
    role: "reporter",
    report_id: reportId,
    reporter_id: reporterId,
    report_type: reportType,
    exp: Date.now() + PARTICIPANT_TOKEN_TTL_MS,
  };
  return signPayload(payload);
}

export function verifyReporterToken(token: string): ReporterTokenPayload | null {
  const payload = verifySignedPayload<ReporterTokenPayload>(token);
  if (!payload || payload.role !== "reporter" || payload.exp < Date.now()) {
    return null;
  }
  return payload;
}

export function extractHeaderTokenList(
  headerValue: string | string[] | undefined
): string[] {
  if (!headerValue) return [];
  const raw = Array.isArray(headerValue) ? headerValue.join(",") : headerValue;
  return raw
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
}

export function extractStaffActor(req: Request): string | null {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const verified = verifyStaffToken(token);
  return verified ? verified.sub : null;
}

export function extractValidClaimantTokens(req: Request): ClaimantTokenPayload[] {
  const tokens = extractHeaderTokenList(req.headers["x-claimant-token"]);
  const verified: ClaimantTokenPayload[] = [];
  for (const t of tokens) {
    const payload = verifyClaimantToken(t);
    if (payload) verified.push(payload);
  }
  return verified;
}

export function extractValidReporterTokens(req: Request): ReporterTokenPayload[] {
  const tokens = extractHeaderTokenList(req.headers["x-reporter-token"]);
  const verified: ReporterTokenPayload[] = [];
  for (const t of tokens) {
    const payload = verifyReporterToken(t);
    if (payload) verified.push(payload);
  }
  return verified;
}

export interface StaffRequest extends Request {
  staffActor?: string;
}

export function requireStaffAuth(
  req: StaffRequest,
  res: Response,
  next: NextFunction
): void {
  const actor = extractStaffActor(req);
  if (!actor) {
    res.status(401).json({ error: "Staff authentication required." });
    return;
  }
  req.staffActor = actor;
  next();
}
