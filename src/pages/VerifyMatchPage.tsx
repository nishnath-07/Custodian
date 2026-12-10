import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  MessageSquare,
  Send,
  ShieldCheck,
} from "lucide-react";
import { api, type VerifyMatchDetail } from "../lib/api";
import {
  formatDateTimeShort,
  formatPercent,
  getMatchStatusMeta,
} from "../lib/format";
import { getCategoryLabel } from "../lib/zones";
import { ItemImageFrame } from "../components/ItemImageFrame";

export function VerifyMatchPage() {
  const { matchId } = useParams<{ matchId: string }>();
  const [data, setData] = useState<VerifyMatchDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [gradeFeedback, setGradeFeedback] = useState<{
    passed: boolean;
    confidence: number;
    reasoning: string;
  } | null>(null);

  // One-click copy state for 6-character handoff_code
  const [copiedCode, setCopiedCode] = useState(false);

  // Masked coordination thread state
  const [threadRole, setThreadRole] = useState<"owner" | "finder">("owner");
  const [threadBody, setThreadBody] = useState("");
  const [sendingMsg, setSendingMsg] = useState(false);

  // Handoff PIN confirmation state
  const [pinInput, setPinInput] = useState("");
  const [confirmedBy, setConfirmedBy] = useState("Student Union Desk Staff");
  const [confirmingPin, setConfirmingPin] = useState(false);
  const [handoffSuccess, setHandoffSuccess] = useState<string | null>(null);

  async function loadMatch() {
    if (!matchId) return;
    setLoading(true);
    setError(null);
    try {
      const detail = await api.getVerifyMatch(matchId);
      setData(detail);
      if (detail.session?.handoff_code && !pinInput) {
        setPinInput(detail.session.handoff_code);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load match.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadMatch();
  }, [matchId]);

  async function handleCopyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // Fallback for non-HTTPS clipboard environments
      setCopiedCode(false);
    }
  }

  async function handleSubmitAnswers(e: FormEvent) {
    e.preventDefault();
    if (!matchId || !data?.session) return;
    setError(null);
    setGradeFeedback(null);

    const payload = data.session.questions.map((q) => ({
      question_id: q.id,
      answer: (answers[q.id] || "").trim(),
    }));

    if (payload.some((p) => !p.answer)) {
      setError("Please answer every verification question before submitting.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.submitVerificationAnswers(matchId, payload);
      setGradeFeedback(res.grade);
      await loadMatch();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Verification submission failed."
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSendThreadMessage(e: FormEvent) {
    e.preventDefault();
    if (!matchId || !threadBody.trim()) return;
    setSendingMsg(true);
    setError(null);
    try {
      await api.postThreadMessage(matchId, threadRole, threadBody.trim());
      setThreadBody("");
      await loadMatch();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to send message.");
    } finally {
      setSendingMsg(false);
    }
  }

  async function handleConfirmHandoff(e: FormEvent) {
    e.preventDefault();
    if (!pinInput.trim()) return;
    setConfirmingPin(true);
    setError(null);
    setHandoffSuccess(null);
    try {
      await api.confirmHandoff(pinInput.trim().toUpperCase(), confirmedBy.trim());
      setHandoffSuccess(
        "Physical return confirmed. Both reports have been marked Returned and removed from active matching pools."
      );
      await loadMatch();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to confirm handoff PIN."
      );
    } finally {
      setConfirmingPin(false);
    }
  }

  if (loading) {
    return (
      <div className="max-w-xl mx-auto space-y-4">
        <div className="h-7 w-48 bg-slate-200 rounded animate-pulse" />
        <div className="h-80 bg-white border border-slate-200 rounded-xl shadow-sm animate-pulse" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="max-w-xl mx-auto bg-white border border-slate-200 rounded-xl shadow-sm p-8 space-y-3">
        <p className="text-base font-semibold text-slate-900">Match not found</p>
        <p className="text-sm text-slate-600">
          {error || "This match record does not exist."}
        </p>
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-indigo-600 hover:text-indigo-700"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Return to Home</span>
        </Link>
      </div>
    );
  }

  const { match, lost_report, found_report, session, thread } = data;
  const statusMeta = getMatchStatusMeta(match.status);
  const isReturned = found_report.status === "returned";
  const badgeClass = isReturned
    ? "bg-emerald-50 text-emerald-800 border-emerald-200"
    : statusMeta.badgeClass;
  const attemptsRemaining = session
    ? Math.max(0, session.max_attempts - session.attempts_used)
    : 0;

  return (
    <div className="max-w-xl mx-auto space-y-6">
      {/* Header */}
      <div>
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 mb-3"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Home</span>
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Ownership Verification
          </h1>
          <span
            className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-xs font-medium ${badgeClass}`}
          >
            {isReturned ? "Returned" : statusMeta.label}
          </span>
        </div>
        <p className="text-sm text-slate-600 mt-1">
          {getCategoryLabel(found_report.category)} · {found_report.location.zone_label} · Match Score{" "}
          <span className="font-mono tabular-nums font-semibold text-slate-900">
            {formatPercent(match.composite_score)}
          </span>
        </p>
      </div>

      {/* Compact Public Redacted Item Summary Card */}
      <section className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
        <ItemImageFrame
          imageUrl={found_report.redacted_image_url}
          hideRawImage={found_report.hide_raw_image}
          piiDetected={found_report.pii_detected}
          blurBoxCount={found_report.blur_box_count}
          category={found_report.category}
          alt="Redacted found item preview"
          aspectClass="aspect-[16/9]"
        />
        <div className="p-5 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div>
              <p className="text-xs font-medium text-slate-500">Found Report</p>
              <p className="text-slate-900 font-medium mt-0.5 line-clamp-2">
                {found_report.description}
              </p>
              <p className="text-xs font-mono tabular-nums text-slate-500 mt-1">
                {formatDateTimeShort(found_report.timestamp_start)}
              </p>
            </div>
            <div>
              <p className="text-xs font-medium text-slate-500">Lost Report</p>
              <p className="text-slate-900 font-medium mt-0.5 line-clamp-2">
                {lost_report.description}
              </p>
              <p className="text-xs font-mono tabular-nums text-slate-500 mt-1">
                {lost_report.location.zone_label}
              </p>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            {[
              { label: "Semantic", val: match.score_breakdown.semantic },
              { label: "Visual", val: match.score_breakdown.visual_cross_modal },
              { label: "Zone/Time", val: match.score_breakdown.spatiotemporal },
              { label: "Category", val: match.score_breakdown.category },
            ].map((s) => (
              <div key={s.label} className="bg-slate-50 rounded-lg px-2.5 py-1.5">
                <p className="text-[11px] text-slate-500">{s.label}</p>
                <p className="font-mono tabular-nums font-semibold text-slate-900">
                  {formatPercent(s.val)}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 flex items-start gap-2.5"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
          <span className="font-medium">{error}</span>
        </div>
      )}

      {gradeFeedback && (
        <div
          role="status"
          aria-live="polite"
          className={`rounded-xl border px-4 py-3.5 text-sm space-y-1 ${
            gradeFeedback.passed
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-amber-200 bg-amber-50 text-amber-900"
          }`}
        >
          <p className="font-semibold">
            {gradeFeedback.passed
              ? `Verification passed (${formatPercent(gradeFeedback.confidence)} confidence)`
              : `Attempt did not pass (${formatPercent(gradeFeedback.confidence)} confidence)`}
          </p>
          <p className="text-slate-700 text-xs leading-relaxed">{gradeFeedback.reasoning}</p>
        </div>
      )}

      {/* STATE 1: Focused Challenge-Response Verification Card */}
      {match.status === "verifying" && session && (
        <section className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-100">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900">
                Answer Ownership Questions
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Describe private details from memory. Answers are graded semantically.
              </p>
            </div>
            <span className="inline-flex items-center px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-mono tabular-nums font-medium">
              Attempt {session.attempts_used} / {session.max_attempts} · {attemptsRemaining} left
            </span>
          </div>

          <form onSubmit={handleSubmitAnswers} className="space-y-4">
            {session.questions.map((q, idx) => (
              <div
                key={q.id}
                className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2.5"
              >
                <div className="flex items-start gap-2.5">
                  <span className="w-6 h-6 rounded-full bg-indigo-600 text-white text-xs font-mono font-semibold inline-flex items-center justify-center shrink-0 mt-0.5">
                    {idx + 1}
                  </span>
                  <label
                    htmlFor={`q-${q.id}`}
                    className="block text-sm font-medium text-slate-900 leading-snug"
                  >
                    {q.prompt}
                  </label>
                </div>
                <textarea
                  id={`q-${q.id}`}
                  rows={2}
                  required
                  value={answers[q.id] || ""}
                  onChange={(e) =>
                    setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                  }
                  placeholder="Enter specific details only the owner would know..."
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600"
                />
              </div>
            ))}

            <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-slate-500">
                Rate limited to 5 verification attempts per hour.
              </p>
              <button
                type="submit"
                disabled={submitting || attemptsRemaining === 0}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-60 transition-colors"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{submitting ? "Grading Answers..." : "Submit Verification Answers"}</span>
              </button>
            </div>
          </form>
        </section>
      )}

      {/* STATE 2: Flagged / Borderline Escalation */}
      {(match.status === "flagged" || match.status === "borderline_review") && (
        <section className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 space-y-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h2 className="font-display text-lg font-semibold text-slate-900">
                {match.status === "flagged"
                  ? "Escalated to Admin Review"
                  : "Pending Borderline Moderation"}
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                {match.status === "flagged"
                  ? "No verifiable private traits were present (Empty-Secret Guard) or automated attempts were exhausted. Staff will review this claim in person while keeping the item open for valid owners."
                  : "This match scored in the borderline band (55%–79%) and awaits side-by-side moderation by staff."}
              </p>
            </div>
          </div>
          <Link
            to="/admin"
            className="inline-flex items-center justify-center px-4 py-2 text-sm font-medium text-slate-900 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
          >
            Open Admin Dashboard
          </Link>
        </section>
      )}

      {/* STATE 3: Verified Match -> Emerald Confirmation Card + 6-Char Monospace PIN + Copy Button */}
      {match.status === "verified_match" && (
        <div className="space-y-6">
          <section className="bg-white border border-emerald-200 rounded-xl shadow-sm p-6 space-y-5">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  {isReturned
                    ? "Item Return Completed"
                    : "Ownership Verified — Ready for Handoff"}
                </h2>
                <p className="text-sm text-slate-600 mt-0.5">
                  Present your 6-character handoff code at{" "}
                  <span className="font-medium text-slate-900">
                    {found_report.location.zone_label}
                  </span>
                  . Personal contact info remains masked.
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-slate-900 text-white p-5 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="text-center sm:text-left">
                <p className="text-xs text-slate-400">6-Character Handoff Code</p>
                <p
                  data-testid="handoff-pin"
                  className="font-mono tabular-nums text-3xl font-bold tracking-[0.22em] mt-1"
                >
                  {session?.handoff_code || "REDACTED"}
                </p>
                {!session?.handoff_code && (
                  <p className="text-xs text-slate-400 mt-1">
                    Visible only to the verified owner, finder, or signed-in staff desk.
                  </p>
                )}
              </div>
              {session?.handoff_code && (() => {
                const codeToCopy = session.handoff_code;
                return (
                  <button
                    type="button"
                    onClick={() => handleCopyCode(codeToCopy)}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-white/10 hover:bg-white/20 text-white border border-white/15 transition-colors whitespace-nowrap"
                  >
                    {copiedCode ? (
                      <>
                        <Check className="w-4 h-4 text-emerald-400" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4" />
                        <span>Copy Code</span>
                      </>
                    )}
                  </button>
                );
              })()}
            </div>

            {!isReturned ? (
              <form
                onSubmit={handleConfirmHandoff}
                className="pt-4 border-t border-slate-100 space-y-3"
              >
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-slate-700" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    Confirm Physical Handoff (Staff / Finder)
                  </h3>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="confirm-pin"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Handoff Code
                    </label>
                    <input
                      id="confirm-pin"
                      type="text"
                      required
                      maxLength={8}
                      value={pinInput}
                      onChange={(e) => setPinInput(e.target.value.toUpperCase())}
                      placeholder="K7M9P2"
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono uppercase tracking-widest text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="confirm-by"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Confirmed By
                    </label>
                    <input
                      id="confirm-by"
                      type="text"
                      required
                      value={confirmedBy}
                      onChange={(e) => setConfirmedBy(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={confirmingPin}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-sm font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-60 transition-colors"
                >
                  {confirmingPin && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {confirmingPin ? "Confirming Return..." : "Confirm Item Returned"}
                  </span>
                </button>
              </form>
            ) : (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 flex items-start gap-2.5 text-sm">
                <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-emerald-900">Item marked Returned</p>
                  <p className="text-emerald-800 text-xs mt-0.5">
                    Both reports have been closed and removed from active matching pools.
                  </p>
                </div>
              </div>
            )}

            {handoffSuccess && (
              <p
                role="status"
                aria-live="polite"
                className="text-sm font-medium text-emerald-700"
              >
                {handoffSuccess}
              </p>
            )}
          </section>

          {/* Masked Coordination Thread */}
          <section className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-indigo-600" />
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Masked Coordination Thread
                </h2>
              </div>
              <span className="text-xs text-slate-500">Contacts hidden</span>
            </div>

            <div className="p-5 space-y-3 max-h-80 overflow-y-auto">
              {thread.length === 0 ? (
                <p className="text-sm text-slate-500">
                  No messages yet. Coordinate pickup time and desk location here.
                </p>
              ) : (
                thread.map((msg) => (
                  <div
                    key={msg.id}
                    className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900">
                        {msg.sender_alias}
                      </span>
                      <span className="font-mono tabular-nums text-slate-500">
                        {formatDateTimeShort(msg.created_at)}
                      </span>
                    </div>
                    <p className="text-sm text-slate-700">{msg.body}</p>
                  </div>
                ))
              )}
            </div>

            <form
              onSubmit={handleSendThreadMessage}
              className="p-4 border-t border-slate-200 space-y-3 bg-slate-50/40"
            >
              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-500">Post as:</span>
                <div className="inline-flex p-0.5 bg-slate-100 rounded-md">
                  {(["owner", "finder"] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setThreadRole(r)}
                      className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                        threadRole === r
                          ? "bg-white text-slate-900 shadow-xs"
                          : "text-slate-600"
                      }`}
                    >
                      {r === "owner" ? "Verified Owner" : "Finder"}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor="thread-message" className="sr-only">
                  Coordination message
                </label>
                <input
                  id="thread-message"
                  type="text"
                  value={threadBody}
                  onChange={(e) => setThreadBody(e.target.value)}
                  placeholder="Coordinate desk pickup window..."
                  className="flex-1 h-10 px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                />
                <button
                  type="submit"
                  disabled={sendingMsg || !threadBody.trim()}
                  className="inline-flex items-center gap-1.5 h-10 px-4 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-50 transition-colors"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send</span>
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
