import crypto from "crypto";
import type { NextFunction, Request, Response } from "express";
import { repo } from "./db";

const TOKEN_SECRET = crypto.randomBytes(32);
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

interface StaffTokenPayload {
  sub: string;
  role: "staff";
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
    const a = Buffer.from(input, "utf8");
    const b = Buffer.from(envPass, "utf8");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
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
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", TOKEN_SECRET)
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyStaffToken(token: string): StaffTokenPayload | null {
  if (!token || !token.includes(".")) return null;
  const [encoded, sig] = token.split(".");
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
    const payload = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as StaffTokenPayload;
    if (payload.role !== "staff" || payload.exp < Date.now()) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export interface StaffRequest extends Request {
  staffActor?: string;
}

export function requireStaffAuth(
  req: StaffRequest,
  res: Response,
  next: NextFunction
): void {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const verified = verifyStaffToken(token);
  if (!verified) {
    res.status(401).json({ error: "Staff authentication required." });
    return;
  }
  req.staffActor = verified.sub;
  next();
}
