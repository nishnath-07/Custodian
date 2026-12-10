import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Bell, Check, KeyRound, Loader2 } from "lucide-react";
import { api } from "../lib/api";
import type { NotificationRecord } from "../lib/types";
import { formatRelativeTime } from "../lib/format";

export function NotificationsPage() {
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [roleFilter, setRoleFilter] = useState<"all" | "owner" | "finder" | "staff">("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [pinCode, setPinCode] = useState("");
  const [confirmedBy, setConfirmedBy] = useState("Desk Staff");
  const [pinSubmitting, setPinSubmitting] = useState(false);
  const [pinResult, setPinResult] = useState<string | null>(null);
  const [pinError, setPinError] = useState<string | null>(null);

  async function loadAlerts() {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listNotifications();
      setNotifications(res.notifications);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load alerts.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAlerts();
  }, []);

  async function handleMarkRead(id: string) {
    await api.markNotificationRead(id);
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, read: true } : n))
    );
  }

  async function handleQuickHandoff(e: FormEvent) {
    e.preventDefault();
    setPinError(null);
    setPinResult(null);
    setPinSubmitting(true);
    try {
      const res = await api.confirmHandoff(
        pinCode.trim().toUpperCase(),
        confirmedBy.trim()
      );
      setPinResult(`Confirmed return for match ${res.match_id}. Both reports are now closed.`);
      setPinCode("");
      await loadAlerts();
    } catch (err) {
      setPinError(err instanceof Error ? err.message : "PIN verification failed.");
    } finally {
      setPinSubmitting(false);
    }
  }

  const visible =
    roleFilter === "all"
      ? notifications
      : notifications.filter((n) => n.recipient_role === roleFilter);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
          Alerts &amp; Handoff Center
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          In-app notifications for owners, finders, and staff—plus quick 6-character Handoff PIN redemption.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Notifications Feed */}
        <section className="lg:col-span-8 bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div
              role="group"
              aria-label="Filter notifications by role"
              className="inline-flex p-1 bg-slate-100 rounded-lg"
            >
              {(["all", "owner", "finder", "staff"] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRoleFilter(r)}
                  aria-pressed={roleFilter === r}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    roleFilter === r
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {r === "all"
                    ? "All"
                    : r === "owner"
                    ? "Owner"
                    : r === "finder"
                    ? "Finder"
                    : "Staff"}
                </button>
              ))}
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {visible.length} alert{visible.length === 1 ? "" : "s"}
            </span>
          </div>

          {error && (
            <div className="p-4 text-sm text-rose-700 font-medium" role="alert">
              {error}
            </div>
          )}

          {loading ? (
            <div className="p-6 space-y-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-16 bg-slate-100 rounded-lg animate-pulse" />
              ))}
            </div>
          ) : visible.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Bell className="w-6 h-6 text-slate-400 mx-auto" />
              <p className="text-sm font-medium text-slate-900">No alerts yet</p>
              <p className="text-xs text-slate-500">
                Verification challenges, handoff PINs, and staff escalations will appear here automatically.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {visible.map((n) => (
                <li
                  key={n.id}
                  className={`px-6 py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-4 ${
                    n.read ? "bg-white" : "bg-indigo-50/40"
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span className="font-semibold text-slate-800 capitalize">
                        {n.recipient_role}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {formatRelativeTime(n.created_at)}
                      </span>
                      {n.handoff_code && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                            PIN {n.handoff_code}
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-sm font-semibold text-slate-900">
                      {n.title}
                    </p>
                    <p className="text-sm text-slate-600">{n.message}</p>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    {n.match_candidate_id && (
                      <Link
                        to={
                          n.recipient_role === "staff"
                            ? "/admin"
                            : `/verify/${n.match_candidate_id}`
                        }
                        className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-800 whitespace-nowrap"
                      >
                        <span>
                          {n.recipient_role === "staff" ? "Review" : "Open Match"}
                        </span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </Link>
                    )}
                    {!n.read && (
                      <button
                        type="button"
                        onClick={() => handleMarkRead(n.id)}
                        aria-label={`Mark "${n.title}" as read`}
                        className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900 whitespace-nowrap"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Read</span>
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Quick Desk / Finder Handoff Confirmation */}
        <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-xl shadow-sm p-6 space-y-4">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-indigo-600" />
            <h2 className="font-display text-base font-semibold text-slate-900">
              Redeem Handoff PIN
            </h2>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Staff or finders can enter a verified owner&rsquo;s 6-character PIN here to confirm physical return and immediately remove both reports from matching pools.
          </p>

          <form onSubmit={handleQuickHandoff} className="space-y-3">
            <div>
              <label
                htmlFor="quick-pin"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                6-Character Handoff PIN
              </label>
              <input
                id="quick-pin"
                type="text"
                required
                maxLength={8}
                value={pinCode}
                onChange={(e) => setPinCode(e.target.value.toUpperCase())}
                placeholder="K7M9P2"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono uppercase tracking-widest text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-600"
              />
            </div>

            <div>
              <label
                htmlFor="quick-confirmed-by"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Confirmed By
              </label>
              <input
                id="quick-confirmed-by"
                type="text"
                required
                value={confirmedBy}
                onChange={(e) => setConfirmedBy(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-600"
              />
            </div>

            <button
              type="submit"
              disabled={pinSubmitting}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-60 transition-colors"
            >
              {pinSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{pinSubmitting ? "Confirming..." : "Confirm Physical Return"}</span>
            </button>
          </form>

          {pinResult && (
            <p
              role="status"
              aria-live="polite"
              className="text-xs font-medium text-emerald-700"
            >
              {pinResult}
            </p>
          )}
          {pinError && (
            <p role="alert" className="text-xs font-medium text-rose-700">
              {pinError}
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}
