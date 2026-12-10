import { useEffect, useState, type FormEvent } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  LogOut,
  ShieldAlert,
  Trash2,
  XCircle,
} from "lucide-react";
import { api, type AdminDashboardResponse } from "../lib/api";
import {
  formatDateTimeShort,
  formatPercent,
  getMatchStatusMeta,
} from "../lib/format";
import { getCategoryLabel } from "../lib/zones";
import { ItemImageFrame } from "../components/ItemImageFrame";

type AdminTab = "borderline" | "flagged" | "verified" | "audit";

export function AdminDashboardPage() {
  // Bearer token held strictly in React memory (never localStorage)
  const [token, setToken] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<{
    configured: boolean;
    source: "env" | "claimed" | "unclaimed";
  } | null>(null);

  const [passcode, setPasscode] = useState("");
  const [authLoading, setAuthLoading] = useState(true);
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [dashboard, setDashboard] = useState<AdminDashboardResponse | null>(null);
  const [loadingDash, setLoadingDash] = useState(false);
  const [activeTab, setActiveTab] = useState<AdminTab>("borderline");
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [dashError, setDashError] = useState<string | null>(null);

  // Map reportId -> Blob URL for audit-logged raw images currently inspected
  const [rawImageUrls, setRawImageUrls] = useState<Record<string, string>>({});
  const [inspectingId, setInspectingId] = useState<string | null>(null);
  const [purging, setPurging] = useState(false);

  useEffect(() => {
    api
      .getStaffAuthStatus()
      .then((s) => setAuthStatus(s))
      .catch(() => setAuthError("Unable to reach staff authentication service."))
      .finally(() => setAuthLoading(false));
  }, []);

  useEffect(() => {
    return () => {
      Object.values(rawImageUrls).forEach((url) => URL.revokeObjectURL(url));
    };
  }, [rawImageUrls]);

  async function loadDashboard(activeToken: string) {
    setLoadingDash(true);
    setDashError(null);
    try {
      const res = await api.getAdminDashboard(activeToken);
      setDashboard(res);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to load staff dashboard.";
      if (msg.toLowerCase().includes("auth")) {
        setToken(null);
      }
      setDashError(msg);
    } finally {
      setLoadingDash(false);
    }
  }

  async function handleAuthSubmit(e: FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthSubmitting(true);
    try {
      const res =
        authStatus?.source === "unclaimed"
          ? await api.claimStaffPasscode(passcode)
          : await api.loginStaff(passcode);
      setToken(res.token);
      setPasscode("");
      setAuthStatus({
        configured: true,
        source: authStatus?.source === "env" ? "env" : "claimed",
      });
      await loadDashboard(res.token);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setAuthSubmitting(false);
    }
  }

  async function handleToggleRawImage(reportId: string) {
    if (!token) return;
    if (rawImageUrls[reportId]) {
      URL.revokeObjectURL(rawImageUrls[reportId]);
      setRawImageUrls((prev) => {
        const next = { ...prev };
        delete next[reportId];
        return next;
      });
      return;
    }

    setInspectingId(reportId);
    setDashError(null);
    try {
      const blobUrl = await api.fetchRawImageBlobUrl(reportId, token);
      setRawImageUrls((prev) => ({ ...prev, [reportId]: blobUrl }));
      await loadDashboard(token);
    } catch (err) {
      setDashError(
        err instanceof Error ? err.message : "Could not load raw image."
      );
    } finally {
      setInspectingId(null);
    }
  }

  async function handleModerate(
    matchId: string,
    action: "approve" | "reject" | "mark_returned"
  ) {
    if (!token) return;
    setActionMsg(null);
    setDashError(null);
    try {
      await api.moderateMatch(matchId, action, token);
      setActionMsg(`Applied '${action.replace("_", " ")}' to match ${matchId}.`);
      await loadDashboard(token);
    } catch (err) {
      setDashError(err instanceof Error ? err.message : "Moderation failed.");
    }
  }

  async function handleRetentionCleanup() {
    if (!token) return;
    setPurging(true);
    setActionMsg(null);
    setDashError(null);
    try {
      const res = await api.runRetentionCleanup(token);
      setActionMsg(
        res.purged_count > 0
          ? `Retention cleanup purged ${res.purged_count} expired raw private image file(s).`
          : "Retention cleanup completed: no raw images exceeded 7d returned / 30d archived policy."
      );
      await loadDashboard(token);
    } catch (err) {
      setDashError(
        err instanceof Error ? err.message : "Retention cleanup failed."
      );
    } finally {
      setPurging(false);
    }
  }

  // Staff Auth Guard Screen
  if (!token) {
    const isUnclaimed = authStatus?.source === "unclaimed";
    return (
      <div className="max-w-md mx-auto py-8">
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-8 space-y-6">
          <div className="space-y-2">
            <div className="w-10 h-10 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Lock className="w-5 h-5" />
            </div>
            <h1 className="font-display text-2xl font-bold text-slate-900">
              {isUnclaimed ? "Set Up Admin Passcode" : "Admin Moderation Sign-In"}
            </h1>
            <p className="text-sm text-slate-600">
              {isUnclaimed
                ? "Create a server-hashed passcode (minimum 6 characters) to unlock moderation, audit-logged raw image review, and metrics."
                : "Enter your staff passcode to review borderline matches, flagged disputes, raw images, and retention cleanup."}
            </p>
          </div>

          {authLoading ? (
            <div className="h-24 bg-slate-100 rounded-lg animate-pulse" />
          ) : (
            <form onSubmit={handleAuthSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="staff-passcode"
                  className="block text-sm font-medium text-slate-900 mb-1.5"
                >
                  {isUnclaimed ? "Choose Staff Passcode" : "Staff Passcode"}
                </label>
                <input
                  id="staff-passcode"
                  type="password"
                  required
                  minLength={6}
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Enter at least 6 characters"
                  className="w-full h-11 px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600"
                />
              </div>

              {authError && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <span className="font-medium">{authError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={authSubmitting}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-60 transition-colors"
              >
                {authSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>
                  {authSubmitting
                    ? "Verifying..."
                    : isUnclaimed
                    ? "Claim Admin Access"
                    : "Unlock Admin Desk"}
                </span>
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  const metrics = dashboard?.metrics;
  const allQueue = dashboard?.queue || [];
  const borderlineItems = allQueue.filter((i) => i.status === "borderline_review");
  const flaggedItems = allQueue.filter((i) => i.status === "flagged");
  const verifiedItems = allQueue.filter(
    (i) => i.status === "verified_match" || i.status === "verifying"
  );

  const visibleQueue =
    activeTab === "borderline"
      ? borderlineItems
      : activeTab === "flagged"
      ? flaggedItems
      : activeTab === "verified"
      ? verifiedItems
      : [];

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Admin Moderation &amp; Analytics
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Compare borderline and flagged matches side-by-side. Every unredacted photo view is recorded in the Audit Log.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleRetentionCleanup}
            disabled={purging}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap transition-colors"
          >
            {purging ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Trash2 className="w-3.5 h-3.5" />
            )}
            <span>{purging ? "Purging..." : "Run Retention Cleanup"}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setToken(null);
              setDashboard(null);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Lock Desk</span>
          </button>
        </div>
      </div>

      {actionMsg && (
        <div
          role="status"
          aria-live="polite"
          className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-4 py-3 text-sm font-medium"
        >
          {actionMsg}
        </div>
      )}
      {dashError && (
        <div
          role="alert"
          className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-4 py-3 text-sm font-medium"
        >
          {dashError}
        </div>
      )}

      {/* Top 4 KPI Stat Cards */}
      <section
        aria-label="Evaluation metrics"
        className="grid grid-cols-2 lg:grid-cols-4 gap-4"
      >
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-5">
          <p className="text-xs font-medium text-slate-500">Recall@5</p>
          <p className="mt-1.5 font-mono tabular-nums text-2xl font-bold text-slate-900">
            {loadingDash ? "—" : formatPercent(metrics?.recall_at_5)}
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {metrics
              ? `${metrics.labeled_pairs_recalled} / ${metrics.labeled_pairs_evaluated} labeled pairs`
              : "—"}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-5">
          <p className="text-xs font-medium text-slate-500">Verification Precision</p>
          <p className="mt-1.5 font-mono tabular-nums text-2xl font-bold text-emerald-700">
            {loadingDash ? "—" : formatPercent(metrics?.verification_precision)}
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {metrics ? `${metrics.verified_matches_count} verified matches` : "—"}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-5">
          <p className="text-xs font-medium text-slate-500">Median Time-to-Match</p>
          <p className="mt-1.5 font-mono tabular-nums text-2xl font-bold text-slate-900">
            {loadingDash
              ? "—"
              : metrics?.median_time_to_match_minutes !== null &&
                metrics?.median_time_to_match_minutes !== undefined
              ? `${metrics.median_time_to_match_minutes}m`
              : "—"}
          </p>
          <p className="mt-1 text-xs text-slate-500">Lost report to match</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-5">
          <p className="text-xs font-medium text-slate-500">Recovery Rate</p>
          <p className="mt-1.5 font-mono tabular-nums text-2xl font-bold text-indigo-600">
            {loadingDash ? "—" : formatPercent(metrics?.overall_recovery_rate)}
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {metrics
              ? `${metrics.returned_items_count} / ${metrics.total_lost_reports} lost returned`
              : "—"}
          </p>
        </div>
      </section>

      {/* Clean Tab Switcher: Borderline Matches, Flagged Disputes, Verified & Handoff, Audit Log */}
      <div className="border-b border-slate-200 overflow-x-auto">
        <div role="tablist" aria-label="Admin views" className="flex items-center gap-6">
          {(
            [
              {
                id: "borderline" as const,
                label: "Borderline Matches",
                count: borderlineItems.length,
              },
              {
                id: "flagged" as const,
                label: "Flagged Disputes",
                count: flaggedItems.length,
              },
              {
                id: "verified" as const,
                label: "Verified & Handoff",
                count: verifiedItems.length,
              },
              {
                id: "audit" as const,
                label: "Audit Log",
                count: dashboard?.audit_logs.length ?? 0,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`pb-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap inline-flex items-center gap-2 ${
                activeTab === tab.id
                  ? "border-indigo-600 text-indigo-700"
                  : "border-transparent text-slate-600 hover:text-slate-900"
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`font-mono tabular-nums text-xs px-2 py-0.5 rounded-full ${
                  activeTab === tab.id
                    ? "bg-indigo-50 text-indigo-700"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                {tab.count}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Tab Content */}
      {activeTab === "audit" ? (
        <section className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-indigo-600" />
              <h2 className="font-display text-base font-semibold text-slate-900">
                Security &amp; Raw-Image Audit Log
              </h2>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {dashboard?.audit_logs.length ?? 0} entries
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Timestamp</th>
                  <th className="py-3 px-4">Actor</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-6">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {(dashboard?.audit_logs || []).length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-8 px-6 text-center text-slate-500">
                      No audit events recorded yet.
                    </td>
                  </tr>
                ) : (
                  (dashboard?.audit_logs || []).map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-6 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        {formatDateTimeShort(log.created_at)}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-700 whitespace-nowrap">
                        {log.actor_id}
                      </td>
                      <td className="py-3 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {log.action}
                      </td>
                      <td className="py-3 px-6 text-slate-600">{log.details}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : loadingDash && !dashboard ? (
        <div className="h-48 bg-white border border-slate-200 rounded-xl shadow-sm animate-pulse" />
      ) : visibleQueue.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-10 text-center text-sm text-slate-500">
          No items currently in this queue.
        </div>
      ) : (
        <div className="space-y-6">
          {visibleQueue.map((item) => {
            const statusMeta = getMatchStatusMeta(item.status);
            const isReturned = item.found_report?.status === "returned";
            const badgeClass = isReturned
              ? "bg-emerald-50 text-emerald-800 border-emerald-200"
              : statusMeta.badgeClass;
            const foundRawUrl = item.found_report
              ? rawImageUrls[item.found_report.id]
              : undefined;
            const lostRawUrl = item.lost_report
              ? rawImageUrls[item.lost_report.id]
              : undefined;

            const scoreBars = [
              { label: "Semantic", val: item.score_breakdown.semantic },
              { label: "Visual Cross-Modal", val: item.score_breakdown.visual_cross_modal },
              { label: "Spatiotemporal", val: item.score_breakdown.spatiotemporal },
              { label: "Category & Tags", val: item.score_breakdown.category },
            ];

            return (
              <article
                key={item.id}
                className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden"
              >
                {/* Card Header with Status Badge & Moderation Actions */}
                <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4 bg-slate-50/70">
                  <div className="flex items-center flex-wrap gap-2.5 text-xs">
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full border font-medium ${badgeClass}`}
                    >
                      {isReturned ? "Returned" : statusMeta.label}
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900">
                      Composite {formatPercent(item.composite_score)}
                    </span>
                    <span aria-hidden="true" className="text-slate-300">
                      ·
                    </span>
                    <span className="text-slate-600 font-medium">
                      {getCategoryLabel(item.found_report?.category || "electronics")}
                    </span>
                    {item.handoff_code && (
                      <>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="font-mono font-semibold text-slate-900 bg-slate-200/70 px-2 py-0.5 rounded">
                          PIN {item.handoff_code}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center flex-wrap gap-2">
                    {!isReturned && item.status !== "verified_match" && (
                      <button
                        type="button"
                        onClick={() => handleModerate(item.id, "approve")}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg whitespace-nowrap transition-colors"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Approve Match</span>
                      </button>
                    )}
                    {!isReturned && item.status !== "rejected" && (
                      <button
                        type="button"
                        onClick={() => handleModerate(item.id, "reject")}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-700 bg-white border border-rose-200 rounded-lg hover:bg-rose-50 whitespace-nowrap transition-colors"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Reject</span>
                      </button>
                    )}
                    {!isReturned && (
                      <button
                        type="button"
                        onClick={() => handleModerate(item.id, "mark_returned")}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 whitespace-nowrap transition-colors"
                      >
                        <span>Mark Returned</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Score Progress Bars Strip */}
                <div className="px-6 py-4 border-b border-slate-100 grid grid-cols-2 lg:grid-cols-4 gap-4 bg-white">
                  {scoreBars.map((bar) => (
                    <div key={bar.label} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-600">{bar.label}</span>
                        <span className="font-mono tabular-nums font-semibold text-slate-900">
                          {formatPercent(bar.val)}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className="h-full bg-indigo-600 rounded-full"
                          style={{ width: `${Math.min(100, Math.round(bar.val * 100))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                {/* Side-by-side Lost vs Found Comparison */}
                <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-200">
                  {/* Lost Side */}
                  <div className="p-6 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-slate-600">
                        Lost Report · {item.lost_report?.location.zone_label}
                      </p>
                      {item.lost_report?.has_raw_image && (
                        <button
                          type="button"
                          onClick={() => {
                            if (item.lost_report) {
                              void handleToggleRawImage(item.lost_report.id);
                            }
                          }}
                          disabled={inspectingId === item.lost_report.id}
                          className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-800"
                        >
                          {lostRawUrl ? (
                            <>
                              <EyeOff className="w-3.5 h-3.5" />
                              <span>Hide Raw Photo</span>
                            </>
                          ) : (
                            <>
                              <Eye className="w-3.5 h-3.5" />
                              <span>Inspect Raw Photo</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>

                    {lostRawUrl ? (
                      <div className="rounded-lg overflow-hidden border border-amber-300">
                        <img
                          src={lostRawUrl}
                          alt="Unredacted lost item raw photo (audit logged)"
                          className="w-full aspect-[4/3] object-cover"
                        />
                        <p className="bg-amber-50 text-amber-800 text-xs px-3 py-1.5 font-medium">
                          Unredacted Raw Photo · View recorded in AuditLog
                        </p>
                      </div>
                    ) : (
                      item.lost_report && (
                        <div className="rounded-lg overflow-hidden border border-slate-200">
                          <ItemImageFrame
                            imageUrl={item.lost_report.redacted_image_url}
                            hideRawImage={item.lost_report.hide_raw_image}
                            piiDetected={item.lost_report.pii_detected}
                            blurBoxCount={item.lost_report.blur_box_count}
                            category={item.lost_report.category}
                            alt="Lost item preview"
                          />
                        </div>
                      )
                    )}

                    <p className="text-sm text-slate-900">
                      {item.lost_report?.description}
                    </p>
                    <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3">
                      <p className="font-semibold text-slate-800 mb-1">
                        Private Secret Attributes (Lost)
                      </p>
                      <pre className="whitespace-pre-wrap font-mono text-[11px] text-slate-600">
                        {Object.keys(item.lost_report?.secret_attributes || {})
                          .length > 0
                          ? JSON.stringify(
                              item.lost_report?.secret_attributes,
                              null,
                              2
                            )
                          : "None provided"}
                      </pre>
                    </div>
                  </div>

                  {/* Found Side */}
                  <div className="p-6 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-slate-600">
                        Found Report · {item.found_report?.location.zone_label}
                      </p>
                      {item.found_report?.has_raw_image && (
                        <button
                          type="button"
                          onClick={() => {
                            if (item.found_report) {
                              void handleToggleRawImage(item.found_report.id);
                            }
                          }}
                          disabled={inspectingId === item.found_report.id}
                          className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-800"
                        >
                          {foundRawUrl ? (
                            <>
                              <EyeOff className="w-3.5 h-3.5" />
                              <span>Hide Raw Photo</span>
                            </>
                          ) : (
                            <>
                              <Eye className="w-3.5 h-3.5" />
                              <span>Inspect Raw Photo</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>

                    {foundRawUrl ? (
                      <div className="rounded-lg overflow-hidden border border-amber-300">
                        <img
                          src={foundRawUrl}
                          alt="Unredacted found item raw photo (audit logged)"
                          className="w-full aspect-[4/3] object-cover"
                        />
                        <p className="bg-amber-50 text-amber-800 text-xs px-3 py-1.5 font-medium">
                          Unredacted Raw Photo · View recorded in AuditLog
                        </p>
                      </div>
                    ) : (
                      item.found_report && (
                        <div className="rounded-lg overflow-hidden border border-slate-200">
                          <ItemImageFrame
                            imageUrl={item.found_report.redacted_image_url}
                            hideRawImage={item.found_report.hide_raw_image}
                            piiDetected={item.found_report.pii_detected}
                            blurBoxCount={item.found_report.blur_box_count}
                            category={item.found_report.category}
                            alt="Found item redacted preview"
                          />
                        </div>
                      )
                    )}

                    <p className="text-sm text-slate-900">
                      {item.found_report?.description}
                    </p>
                    <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3">
                      <p className="font-semibold text-slate-800 mb-1">
                        Private Secret Attributes (Found)
                      </p>
                      <pre className="whitespace-pre-wrap font-mono text-[11px] text-slate-600">
                        {Object.keys(item.found_report?.secret_attributes || {})
                          .length > 0
                          ? JSON.stringify(
                              item.found_report?.secret_attributes,
                              null,
                              2
                            )
                          : "Empty (Triggered Empty-Secret Guard)"}
                      </pre>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
