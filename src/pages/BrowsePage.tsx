import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Database, Loader2, MapPin, Search } from "lucide-react";
import { api } from "../lib/api";
import type { PublicItemDTO } from "../lib/types";
import { CAMPUS_ZONES, getCategoryLabel } from "../lib/zones";
import { formatRelativeTime, getItemStatusMeta } from "../lib/format";
import { ItemImageFrame } from "../components/ItemImageFrame";

const CATEGORY_PILLS = [
  { id: "all", label: "All Categories" },
  { id: "electronics", label: "Electronics" },
  { id: "ids_wallets", label: "IDs & Wallets" },
  { id: "bags", label: "Bags & Packs" },
];

export function BrowsePage() {
  const [items, setItems] = useState<PublicItemDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [reportType, setReportType] = useState<"all" | "found" | "lost">("all");
  const [category, setCategory] = useState<string>("all");
  const [zoneId, setZoneId] = useState<string>("all");
  const [status, setStatus] = useState<string>("all");
  const [query, setQuery] = useState<string>("");

  async function fetchItems() {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listReports({
        report_type: reportType,
        category,
        zone_id: zoneId,
        status,
        q: query,
      });
      setItems(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load catalog.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void fetchItems();
  }, [reportType, category, zoneId, status]);

  async function handleSearchSubmit(e: FormEvent) {
    e.preventDefault();
    await fetchItems();
  }

  async function handleSeed() {
    setSeeding(true);
    try {
      await api.seedDemoData();
      await fetchItems();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Seeding failed.");
    } finally {
      setSeeding(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Public Redacted Catalog
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            All photos are EXIF-stripped and PII-redacted. Private verification traits and personal contacts are never exposed.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Link
            to="/report/lost"
            className="px-4 py-2 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap"
          >
            Report Lost Item
          </Link>
        </div>
      </div>

      {/* Filter Bar: Search Input, Category Pills, Zone Select, Report Type Toggle */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-4 sm:p-5 space-y-4">
        <form
          onSubmit={handleSearchSubmit}
          className="flex flex-col md:flex-row md:items-center gap-3"
        >
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <label htmlFor="browse-search" className="sr-only">
              Search descriptions and tags
            </label>
            <input
              id="browse-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search item description, color, or tags..."
              className="w-full h-10 pl-10 pr-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label htmlFor="filter-zone" className="sr-only">
              Filter by campus zone
            </label>
            <select
              id="filter-zone"
              value={zoneId}
              onChange={(e) => setZoneId(e.target.value)}
              className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-600"
            >
              <option value="all">All Zones</option>
              {CAMPUS_ZONES.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </select>

            <label htmlFor="filter-status" className="sr-only">
              Filter by status
            </label>
            <select
              id="filter-status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-600"
            >
              <option value="all">All Statuses</option>
              <option value="open">Open</option>
              <option value="locked_for_handoff">Locked for Handoff</option>
              <option value="returned">Returned</option>
            </select>

            <button
              type="submit"
              className="h-10 px-4 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap"
            >
              Search
            </button>
          </div>
        </form>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100">
          {/* Category Pills */}
          <div
            role="group"
            aria-label="Filter by category"
            className="flex flex-wrap items-center gap-2"
          >
            {CATEGORY_PILLS.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategory(cat.id)}
                aria-pressed={category === cat.id}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-full border transition-colors whitespace-nowrap ${
                  category === cat.id
                    ? "bg-indigo-600 text-white border-indigo-600 shadow-xs"
                    : "bg-white text-slate-600 border-slate-200 hover:border-slate-300 hover:text-slate-900"
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          {/* Report Type Segmented Control */}
          <div
            role="group"
            aria-label="Filter by report type"
            className="inline-flex items-center p-1 bg-slate-100 rounded-lg self-start"
          >
            {(["all", "found", "lost"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setReportType(tab)}
                aria-pressed={reportType === tab}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  reportType === tab
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {tab === "all" ? "All" : tab === "found" ? "Found" : "Lost"}
              </button>
            ))}
          </div>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-4 py-3 text-sm font-medium"
        >
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div
              key={n}
              className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden"
            >
              <div className="aspect-[4/3] bg-slate-100 animate-pulse" />
              <div className="p-5 space-y-3">
                <div className="h-4 w-1/3 bg-slate-100 rounded animate-pulse" />
                <div className="h-4 w-full bg-slate-100 rounded animate-pulse" />
                <div className="h-4 w-2/3 bg-slate-100 rounded animate-pulse" />
              </div>
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-12 text-center space-y-3">
          <p className="text-base font-semibold text-slate-900">
            No matching public reports found
          </p>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            Try clearing your filters, submit a new report, or seed the realistic demo dataset to inspect redacted listings.
          </p>
          <div className="pt-2 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={handleSeed}
              disabled={seeding}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors"
            >
              {seeding ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Database className="w-4 h-4" />
              )}
              <span>{seeding ? "Seeding..." : "Seed Demo Data"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setReportType("all");
                setCategory("all");
                setZoneId("all");
                setStatus("all");
                setQuery("");
              }}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
            >
              Reset Filters
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {items.map((item) => {
            const statusMeta = getItemStatusMeta(item.status);
            return (
              <article
                key={item.id}
                className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden flex flex-col hover:border-slate-300 transition-colors"
              >
                <ItemImageFrame
                  imageUrl={item.redacted_image_url}
                  hideRawImage={item.hide_raw_image}
                  piiDetected={item.pii_detected}
                  blurBoxCount={item.blur_box_count}
                  category={item.category}
                  alt={`${item.report_type === "found" ? "Found" : "Lost"} ${getCategoryLabel(
                    item.category
                  )} in ${item.location.zone_label}`}
                />

                <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-600">
                        <span className="font-semibold text-slate-900">
                          {item.report_type === "found" ? "Found" : "Lost"}
                        </span>
                        {" · "}
                        {getCategoryLabel(item.category)}
                      </span>
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-[11px] font-medium shrink-0 ${statusMeta.badgeClass}`}
                      >
                        {statusMeta.label}
                      </span>
                    </div>

                    <h2 className="text-sm font-medium text-slate-900 leading-snug line-clamp-3">
                      {item.description}
                    </h2>

                    {item.public_tags.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {item.public_tags.slice(0, 3).map((tag) => (
                          <span
                            key={tag}
                            className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[11px] font-medium"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span className="inline-flex items-center gap-1 truncate font-medium text-slate-700">
                      <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">{item.location.zone_label}</span>
                    </span>
                    <span className="font-mono tabular-nums shrink-0">
                      {formatRelativeTime(item.timestamp_start)}
                    </span>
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
