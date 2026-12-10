import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  Database,
  KeyRound,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import { api, type MatchSummaryItem } from "../lib/api";
import type { PublicItemDTO } from "../lib/types";
import {
  formatPercent,
  formatRelativeTime,
  getMatchStatusMeta,
} from "../lib/format";
import { getCategoryLabel } from "../lib/zones";

const HOW_IT_WORKS = [
  {
    step: "01",
    title: "Report",
    description:
      "Log a lost or found item in seconds. Camera EXIF/GPS tags are stripped immediately on upload and sensitive IDs are blurred automatically.",
    icon: ClipboardList,
  },
  {
    step: "02",
    title: "Privacy-Safe AI Match",
    description:
      "Cross-modal embeddings rank text descriptions, visual captions, campus zones, and time windows—even when the lost report has no photo.",
    icon: ShieldCheck,
  },
  {
    step: "03",
    title: "Verify & Recover",
    description:
      "Owners receive a private alert, answer non-leading verification questions from memory, and unlock a 6-character handoff PIN.",
    icon: KeyRound,
  },
];

export function HomePage() {
  const [reports, setReports] = useState<PublicItemDTO[]>([]);
  const [matches, setMatches] = useState<MatchSummaryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [seedMessage, setSeedMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function loadOverview() {
    setLoading(true);
    setError(null);
    try {
      const [repRes, matchRes] = await Promise.all([
        api.listReports(),
        api.listMatches(),
      ]);
      setReports(repRes.items);
      setMatches(matchRes.matches);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load overview.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadOverview();
  }, []);

  async function handleSeedDemo() {
    setSeeding(true);
    setSeedMessage(null);
    setError(null);
    try {
      const res = await api.seedDemoData();
      setSeedMessage(
        `Seeded ${res.reportsCreated} reports and ${res.matchesCreated} match candidates. Active Handoff PIN: ${res.handoffCode}.`
      );
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Seeding failed.");
    } finally {
      setSeeding(false);
    }
  }

  const openReportsCount = reports.filter((r) => r.status === "open").length;
  const verifyingCount = matches.filter((m) => m.status === "verifying").length;
  const handoffCount = matches.filter(
    (m) =>
      m.status === "verified_match" &&
      m.found_report?.status === "locked_for_handoff"
  ).length;
  const returnedCount = reports.filter(
    (r) => r.report_type === "lost" && r.status === "returned"
  ).length;

  const activeMatches = matches.filter((m) =>
    ["verifying", "verified_match", "borderline_review", "flagged"].includes(
      m.status
    )
  );

  return (
    <div className="space-y-8">
      {/* Clean Hero Card with Two Clear Primary CTAs */}
      <section className="bg-white border border-slate-200 rounded-xl shadow-sm p-8 sm:p-10">
        <div className="max-w-3xl space-y-4">
          <p className="text-xs font-medium text-indigo-600">
            Privacy-first Lost &amp; Found Matching
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-tight">
            Reunite lost items quickly without exposing personal details.
          </h1>
          <p className="text-base text-slate-600 leading-relaxed">
            Custodian strips photo metadata, redacts visible IDs and sticky notes, matches reports across text and visual embeddings, and verifies ownership before releasing a desk handoff PIN.
          </p>
        </div>

        <div className="mt-7 pt-6 border-t border-slate-100 flex flex-wrap items-center gap-3">
          <Link
            to="/report/lost"
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg shadow-xs transition-colors whitespace-nowrap"
          >
            <span>I Lost Something</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
          <Link
            to="/report/found"
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-slate-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
          >
            <span>I Found Something</span>
          </Link>
          <button
            type="button"
            onClick={handleSeedDemo}
            disabled={seeding}
            className="sm:ml-auto inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200/80 rounded-lg disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            {seeding ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Database className="w-4 h-4" />
            )}
            <span>{seeding ? "Seeding Demo Data..." : "Seed Demo Data"}</span>
          </button>
        </div>

        {seedMessage && (
          <div
            role="status"
            aria-live="polite"
            className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800 font-medium"
          >
            {seedMessage}
          </div>
        )}
        {error && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-800 font-medium"
          >
            {error}
          </div>
        )}
      </section>

      {/* 3-Step Visual Strip: Report -> Privacy-Safe AI Match -> Verify & Recover */}
      <section aria-label="How Custodian works" className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {HOW_IT_WORKS.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.step}
              className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 flex flex-col gap-3"
            >
              <div className="flex items-center justify-between">
                <div className="w-10 h-10 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
                  <Icon className="w-5 h-5" />
                </div>
                <span className="font-mono text-xs font-semibold text-slate-400">
                  Step {item.step}
                </span>
              </div>
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  {item.title}
                </h2>
                <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                  {item.description}
                </p>
              </div>
            </div>
          );
        })}
      </section>

      {/* Compact 4-Column Summary Strip */}
      <section
        aria-label="Recovery summary counts"
        className="grid grid-cols-2 lg:grid-cols-4 gap-4"
      >
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-5">
          <p className="text-xs font-medium text-slate-500">Open Reports</p>
          <p className="mt-1.5 font-mono tabular-nums text-2xl font-semibold text-slate-900">
            {loading ? "—" : openReportsCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">Active in matching pool</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-5">
          <p className="text-xs font-medium text-slate-500">Pending Verification</p>
          <p className="mt-1.5 font-mono tabular-nums text-2xl font-semibold text-amber-700">
            {loading ? "—" : verifyingCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">Challenge active (&ge; 80%)</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-5">
          <p className="text-xs font-medium text-slate-500">Locked for Handoff</p>
          <p className="mt-1.5 font-mono tabular-nums text-2xl font-semibold text-indigo-600">
            {loading ? "—" : handoffCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">PIN awaiting pickup</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-5">
          <p className="text-xs font-medium text-slate-500">Items Returned</p>
          <p className="mt-1.5 font-mono tabular-nums text-2xl font-semibold text-emerald-700">
            {loading ? "—" : returnedCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">Confirmed recoveries</p>
        </div>
      </section>

      {/* Active Match Pipeline Table */}
      <section className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
        <div className="px-6 py-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Active Matching &amp; Recovery Queue
            </h2>
            <p className="text-sm text-slate-600 mt-0.5">
              Public-safe match candidates awaiting ownership verification, staff review, or pickup confirmation.
            </p>
          </div>
          <Link
            to="/browse"
            className="text-sm font-medium text-indigo-600 hover:text-indigo-700 whitespace-nowrap"
          >
            Browse public catalog &rarr;
          </Link>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-12 bg-slate-100 rounded-lg animate-pulse"
              />
            ))}
          </div>
        ) : activeMatches.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm font-medium text-slate-900">
              No active match candidates yet
            </p>
            <p className="text-sm text-slate-600 max-w-md mx-auto">
              Submit a lost or found report, or load the demo dataset to test cross-modal matching and verification.
            </p>
            <div className="pt-2 flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={handleSeedDemo}
                disabled={seeding}
                className="px-4 py-2 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors"
              >
                {seeding ? "Seeding..." : "Seed Demo Data"}
              </button>
              <Link
                to="/report/lost"
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
              >
                I Lost Something
              </Link>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6 whitespace-nowrap">Item Pair</th>
                  <th className="py-3 px-4 whitespace-nowrap">Zone</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Score</th>
                  <th className="py-3 px-4 whitespace-nowrap">Status</th>
                  <th className="py-3 px-6 text-right whitespace-nowrap">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {activeMatches.map((m) => {
                  const statusMeta = getMatchStatusMeta(m.status);
                  const isReturned = m.found_report?.status === "returned";
                  const badgeClass = isReturned
                    ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                    : statusMeta.badgeClass;
                  return (
                    <tr key={m.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3.5 px-6">
                        <p className="font-medium text-slate-900 line-clamp-1">
                          {m.found_report?.description || "Matched item"}
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {getCategoryLabel(m.found_report?.category || "electronics")}
                          {" · "}
                          {m.score_breakdown.mode === "cross_modal_photoless_lost"
                            ? "Cross-modal match"
                            : "Multimodal match"}
                          {" · "}
                          {formatRelativeTime(m.created_at)}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-slate-600 whitespace-nowrap">
                        {m.found_report?.location.zone_label || "—"}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                        {formatPercent(m.composite_score)}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-xs font-medium ${badgeClass}`}
                        >
                          {isReturned ? "Returned" : statusMeta.label}
                        </span>
                      </td>
                      <td className="py-3.5 px-6 text-right whitespace-nowrap">
                        {m.status === "verifying" ? (
                          <Link
                            to={`/verify/${m.id}`}
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600 hover:text-indigo-800"
                          >
                            <span>Verify Ownership</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </Link>
                        ) : m.status === "verified_match" ? (
                          <Link
                            to={`/verify/${m.id}`}
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 hover:text-emerald-800"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>{isReturned ? "View Receipt" : "Open Handoff PIN"}</span>
                          </Link>
                        ) : (
                          <Link
                            to="/admin"
                            className="text-xs font-medium text-slate-600 hover:text-slate-900"
                          >
                            Staff Review &rarr;
                          </Link>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
