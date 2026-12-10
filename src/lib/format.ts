import type { ItemStatus, MatchStatus } from "./types";

export function formatRelativeTime(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "—";
  const diffMin = Math.round((Date.now() - ms) / 60000);
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.round(diffHours / 24);
  return `${diffDays}d ago`;
}

export function formatDateTimeShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return `${Math.round(value * 100)}%`;
}

export function getItemStatusMeta(status: ItemStatus): {
  label: string;
  textClass: string;
  badgeClass: string;
} {
  switch (status) {
    case "open":
      return {
        label: "Open",
        textClass: "text-slate-700",
        badgeClass: "bg-slate-100 text-slate-700 border-slate-200",
      };
    case "locked_for_handoff":
      return {
        label: "Locked for Handoff",
        textClass: "text-emerald-700",
        badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
      };
    case "returned":
      return {
        label: "Returned",
        textClass: "text-emerald-700",
        badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
      };
    case "archived":
      return {
        label: "Archived",
        textClass: "text-slate-500",
        badgeClass: "bg-slate-100 text-slate-600 border-slate-200",
      };
  }
}

export function getMatchStatusMeta(status: MatchStatus): {
  label: string;
  textClass: string;
  badgeClass: string;
} {
  switch (status) {
    case "verifying":
      return {
        label: "Verifying",
        textClass: "text-amber-700",
        badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
      };
    case "verified_match":
      return {
        label: "Verified Match",
        textClass: "text-emerald-700",
        badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
      };
    case "borderline_review":
      return {
        label: "Borderline Review",
        textClass: "text-amber-700",
        badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
      };
    case "flagged":
      return {
        label: "Flagged",
        textClass: "text-rose-700",
        badgeClass: "bg-rose-50 text-rose-800 border-rose-200",
      };
    case "rejected":
      return {
        label: "Rejected",
        textClass: "text-slate-500",
        badgeClass: "bg-slate-100 text-slate-600 border-slate-200",
      };
    case "suppressed":
      return {
        label: "Suppressed",
        textClass: "text-slate-400",
        badgeClass: "bg-slate-100 text-slate-500 border-slate-200",
      };
  }
}

export function toLocalDateTimeInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
