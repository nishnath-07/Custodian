import type {
  AuditLogRecord,
  EvaluationMetrics,
  MatchCandidateRecord,
  NotificationRecord,
  PublicItemDTO,
  SecretAttributes,
  ThreadMessageRecord,
  VerificationQuestion,
  EvaluationLogEntry,
} from "./types";

const REPORTER_TOKENS_KEY = "custodian_reporter_tokens";
const CLAIMANT_TOKENS_KEY = "custodian_claimant_tokens";

function getSessionStorageSafe(): Storage | null {
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    // Ignore storage access errors in restricted frames
  }
  return null;
}

export function saveReporterToken(token: string): void {
  if (!token) return;
  const store = getSessionStorageSafe();
  if (!store) return;
  try {
    const raw = store.getItem(REPORTER_TOKENS_KEY);
    const existing: string[] = raw ? (JSON.parse(raw) as string[]) : [];
    const next = Array.from(new Set([token, ...existing])).slice(0, 20);
    store.setItem(REPORTER_TOKENS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
}

export function saveClaimantToken(matchId: string, token: string): void {
  if (!matchId || !token) return;
  const store = getSessionStorageSafe();
  if (!store) return;
  try {
    const raw = store.getItem(CLAIMANT_TOKENS_KEY);
    const existing: Record<string, string> = raw
      ? (JSON.parse(raw) as Record<string, string>)
      : {};
    existing[matchId] = token;
    store.setItem(CLAIMANT_TOKENS_KEY, JSON.stringify(existing));
  } catch {
    // Ignore storage errors
  }
}

function getParticipantHeaders(matchId?: string): Record<string, string> {
  const headers: Record<string, string> = {};
  const store = getSessionStorageSafe();
  if (!store) return headers;

  try {
    const rawReporters = store.getItem(REPORTER_TOKENS_KEY);
    if (rawReporters) {
      const parsed = JSON.parse(rawReporters) as unknown;
      if (Array.isArray(parsed)) {
        const tokens = parsed.filter((t): t is string => typeof t === "string" && t.length > 0);
        if (tokens.length > 0) {
          headers["x-reporter-token"] = tokens.join(",");
        }
      }
    }
  } catch {
    // Ignore malformed sessionStorage
  }

  try {
    const rawClaimants = store.getItem(CLAIMANT_TOKENS_KEY);
    if (rawClaimants) {
      const parsed = JSON.parse(rawClaimants) as Record<string, string>;
      if (matchId && typeof parsed[matchId] === "string") {
        headers["x-claimant-token"] = parsed[matchId];
      } else {
        const allClaimantTokens = Object.values(parsed).filter(
          (t): t is string => typeof t === "string" && t.length > 0
        );
        if (allClaimantTokens.length > 0) {
          headers["x-claimant-token"] = allClaimantTokens.join(",");
        }
      }
    }
  } catch {
    // Ignore malformed sessionStorage
  }

  return headers;
}

async function parseJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let errorMessage = `Request failed (${res.status})`;
    const rawText = await res.text().catch(() => "");
    if (rawText) {
      try {
        const parsed = JSON.parse(rawText) as { error?: string; message?: string };
        errorMessage = parsed.error || parsed.message || errorMessage;
      } catch {
        errorMessage = rawText.slice(0, 240);
      }
    }
    throw new Error(errorMessage);
  }

  const data = await res.json().catch(() => null);
  if (data === null || typeof data !== "object") {
    throw new Error("Server returned an unexpected response format.");
  }
  return data as T;
}

export interface MatchSummaryItem extends MatchCandidateRecord {
  lost_report: PublicItemDTO | null;
  found_report: PublicItemDTO | null;
  has_handoff_code: boolean;
  attempts_used: number;
  max_attempts: number;
}

export interface VerifyMatchDetail {
  match: MatchCandidateRecord;
  lost_report: PublicItemDTO;
  found_report: PublicItemDTO;
  authorized_for_handoff?: boolean;
  session: {
    id: string;
    questions: VerificationQuestion[];
    attempts_used: number;
    max_attempts: number;
    evaluation_log: EvaluationLogEntry[];
    handoff_code: string | null;
  } | null;
  thread: ThreadMessageRecord[];
}

export interface AdminReportInspect extends PublicItemDTO {
  has_raw_image: boolean;
  secret_attributes: SecretAttributes;
}

export interface AdminQueueItem extends MatchCandidateRecord {
  lost_report: AdminReportInspect | null;
  found_report: AdminReportInspect | null;
  handoff_code: string | null;
  attempts_used: number;
}

export interface AdminDashboardResponse {
  queue: AdminQueueItem[];
  metrics: EvaluationMetrics;
  audit_logs: AuditLogRecord[];
}

export const api = {
  async health() {
    const res = await fetch("/api/health");
    return parseJson<{
      ok: boolean;
      gemini_configured: boolean;
      staff_auth: { configured: boolean; source: "env" | "claimed" | "unclaimed" };
    }>(res);
  },

  async seedDemoData() {
    const res = await fetch("/api/seed", { method: "POST" });
    return parseJson<{
      ok: boolean;
      reportsCreated: number;
      matchesCreated: number;
      verifyingMatchId: string;
      handoffMatchId: string;
      handoffCode: string;
    }>(res);
  },

  async listReports(params?: {
    report_type?: string;
    category?: string;
    zone_id?: string;
    status?: string;
    q?: string;
  }) {
    const qs = new URLSearchParams();
    if (params?.report_type && params.report_type !== "all") {
      qs.set("report_type", params.report_type);
    }
    if (params?.category && params.category !== "all") {
      qs.set("category", params.category);
    }
    if (params?.zone_id && params.zone_id !== "all") {
      qs.set("zone_id", params.zone_id);
    }
    if (params?.status && params.status !== "all") {
      qs.set("status", params.status);
    }
    if (params?.q) qs.set("q", params.q);

    const query = qs.toString();
    const res = await fetch(`/api/reports${query ? `?${query}` : ""}`);
    return parseJson<{ items: PublicItemDTO[] }>(res);
  },

  async createReport(formData: FormData) {
    // Never set Content-Type manually for FormData; browser attaches multipart boundary automatically
    const res = await fetch("/api/reports", {
      method: "POST",
      body: formData,
    });
    const data = await parseJson<{
      id?: string;
      report?: PublicItemDTO;
      reporter_token?: string;
      matches?: Array<{
        id: string;
        status: string;
        composite_score: number;
      }>;
      warning?: string;
    }>(res);
    if (data.reporter_token) {
      saveReporterToken(data.reporter_token);
    }
    return data;
  },

  async listMatches() {
    const res = await fetch("/api/matches");
    return parseJson<{ matches: MatchSummaryItem[] }>(res);
  },

  async getVerifyMatch(matchId: string) {
    const res = await fetch(`/api/verify/${encodeURIComponent(matchId)}`, {
      headers: getParticipantHeaders(matchId),
    });
    return parseJson<VerifyMatchDetail>(res);
  },

  async submitVerificationAnswers(
    matchId: string,
    answers: Array<{ question_id: string; answer: string }>
  ) {
    const res = await fetch(`/api/verify/${encodeURIComponent(matchId)}/submit`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...getParticipantHeaders(matchId),
      },
      body: JSON.stringify({ answers }),
    });
    const data = await parseJson<{
      grade: { passed: boolean; confidence: number; reasoning: string };
      match: MatchCandidateRecord;
      claimant_token?: string;
      session: VerifyMatchDetail["session"];
      rate_limit_remaining: number;
    }>(res);
    if (data.claimant_token) {
      saveClaimantToken(matchId, data.claimant_token);
    }
    return data;
  },

  async postThreadMessage(
    matchId: string,
    sender_role: "owner" | "finder" | "staff",
    body: string
  ) {
    const res = await fetch(`/api/verify/${encodeURIComponent(matchId)}/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...getParticipantHeaders(matchId),
      },
      body: JSON.stringify({ sender_role, body }),
    });
    return parseJson<{ message: ThreadMessageRecord }>(res);
  },

  async confirmHandoff(handoff_code: string, confirmed_by: string) {
    const res = await fetch("/api/handoff/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handoff_code, confirmed_by }),
    });
    return parseJson<{ ok: boolean; match_id: string; status: string }>(res);
  },

  async listNotifications() {
    const res = await fetch("/api/notifications", {
      headers: getParticipantHeaders(),
    });
    return parseJson<{ notifications: NotificationRecord[] }>(res);
  },

  async markNotificationRead(id: string) {
    const res = await fetch(`/api/notifications/${encodeURIComponent(id)}/read`, {
      method: "POST",
    });
    return parseJson<{ ok: boolean }>(res);
  },

  // Staff Auth
  async getStaffAuthStatus() {
    const res = await fetch("/api/admin/auth/status");
    return parseJson<{
      configured: boolean;
      source: "env" | "claimed" | "unclaimed";
    }>(res);
  },

  async claimStaffPasscode(passcode: string) {
    const res = await fetch("/api/admin/auth/claim", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode }),
    });
    return parseJson<{ ok: boolean; token: string }>(res);
  },

  async loginStaff(passcode: string) {
    const res = await fetch("/api/admin/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode }),
    });
    return parseJson<{ ok: boolean; token: string }>(res);
  },

  async getAdminDashboard(token: string) {
    const res = await fetch("/api/admin/dashboard", {
      headers: { Authorization: `Bearer ${token}` },
    });
    return parseJson<AdminDashboardResponse>(res);
  },

  async fetchRawImageBlobUrl(reportId: string, token: string): Promise<string> {
    const res = await fetch(`/api/admin/raw-image/${encodeURIComponent(reportId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error((err as { error?: string }).error || "Unable to load raw image.");
    }
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },

  async moderateMatch(
    matchId: string,
    action: "approve" | "reject" | "mark_returned",
    token: string,
    notes?: string
  ) {
    const res = await fetch(
      `/api/admin/matches/${encodeURIComponent(matchId)}/action`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action, notes }),
      }
    );
    return parseJson<{ ok: boolean; match: MatchCandidateRecord }>(res);
  },

  async runRetentionCleanup(token: string) {
    const res = await fetch("/api/admin/retention-cleanup", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    return parseJson<{ ok: boolean; purged_count: number; purged_ids: string[] }>(res);
  },
};
