import { useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import { CAMPUS_ZONES } from "../lib/zones";
import {
  toLocalDateTimeInputValue,
  formatPercent,
  getMatchStatusMeta,
} from "../lib/format";
import { ZoneMapPicker } from "../components/ZoneMapPicker";

const CLIENT_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function ReportLostPage() {
  const now = new Date();
  const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [category, setCategory] = useState<"electronics" | "ids_wallets" | "bags">(
    "electronics"
  );
  const [description, setDescription] = useState("");
  const [zoneId, setZoneId] = useState(CAMPUS_ZONES[0].id);
  const [lat, setLat] = useState(CAMPUS_ZONES[0].lat);
  const [lng, setLng] = useState(CAMPUS_ZONES[0].lng);
  const [spotDetails, setSpotDetails] = useState("");
  const [timeStart, setTimeStart] = useState(toLocalDateTimeInputValue(twoHoursAgo));
  const [timeEnd, setTimeEnd] = useState(toLocalDateTimeInputValue(now));
  const [publicTags, setPublicTags] = useState("");
  const [secretNotes, setSecretNotes] = useState("");
  const [reporterContact, setReporterContact] = useState("");
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    reportId: string;
    matches: Array<{ id: string; status: string; composite_score: number }>;
    warning?: string;
  } | null>(null);

  function setSelectedPhoto(file: File | null) {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    if (!file) {
      setPhotoFile(null);
      setPreviewUrl(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    if (!file.type.startsWith("image/")) {
      setError("Please select an image file (JPEG, PNG, WebP, or HEIC).");
      return;
    }
    setError(null);
    setPhotoFile(file);
    setPreviewUrl(URL.createObjectURL(file));
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    setSelectedPhoto(e.target.files?.[0] ?? null);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0] ?? null;
    if (file) setSelectedPhoto(file);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (description.trim().length < 10) {
      setError("Please describe your lost item in at least 10 characters.");
      return;
    }
    if (!CLIENT_EMAIL_REGEX.test(reporterContact.trim())) {
      setError("Please enter a valid owner email address so we can notify you on a match.");
      return;
    }

    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append("report_type", "lost");
      fd.append("category", category);
      fd.append("description", description.trim());
      fd.append("zone_id", zoneId);
      fd.append("lat", String(lat));
      fd.append("lng", String(lng));
      if (spotDetails.trim()) fd.append("spot_details", spotDetails.trim());
      fd.append("timestamp_start", new Date(timeStart).toISOString());
      fd.append("timestamp_end", new Date(timeEnd).toISOString());
      fd.append("reporter_contact", reporterContact.trim());
      if (publicTags.trim()) fd.append("public_tags", publicTags.trim());
      if (secretNotes.trim()) fd.append("secret_notes", secretNotes.trim());
      if (photoFile) fd.append("photo", photoFile);

      const data = await api.createReport(fd);
      const createdId = data?.id ?? data?.report?.id;
      if (!createdId) {
        throw new Error("Report submission did not return a valid report ID.");
      }
      setResult({
        reportId: createdId,
        matches: Array.isArray(data?.matches) ? data.matches : [],
        warning: data?.warning,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit lost report.");
    } finally {
      setSubmitting(false);
    }
  }

  if (result) {
    const verifyingMatch = result.matches.find((m) => m.status === "verifying");
    return (
      <div className="max-w-2xl mx-auto bg-white border border-slate-200 rounded-xl shadow-sm p-8 space-y-6">
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 flex items-start gap-3">
          <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
          <div>
            <h1 className="font-display text-xl font-bold text-slate-900">
              Lost report logged &amp; indexed
            </h1>
            <p className="text-sm text-slate-600 mt-1">
              Your description is live in our cross-modal index. Private hints and your owner email stay hidden from public feeds—we will email you automatically if a match enters verification.
            </p>
            {result.warning && (
              <p className="text-xs text-amber-800 mt-2 font-medium">{result.warning}</p>
            )}
          </div>
        </div>

        {result.matches.length > 0 ? (
          <div className="space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Immediate match candidates found ({result.matches.length})
            </h2>
            <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
              {result.matches.map((m) => {
                const statusMeta = getMatchStatusMeta(
                  m.status as
                    | "verifying"
                    | "verified_match"
                    | "borderline_review"
                    | "flagged"
                    | "rejected"
                    | "suppressed"
                );
                return (
                  <li
                    key={m.id}
                    className="px-4 py-3.5 flex items-center justify-between gap-4 text-sm bg-white"
                  >
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <span className="font-mono tabular-nums font-semibold text-slate-900">
                        {formatPercent(m.composite_score)}
                      </span>
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-xs font-medium ${statusMeta.badgeClass}`}
                      >
                        {statusMeta.label}
                      </span>
                    </div>
                    {m.status === "verifying" ? (
                      <Link
                        to={`/verify/${m.id}`}
                        className="inline-flex items-center gap-1.5 font-medium text-indigo-600 hover:text-indigo-800 whitespace-nowrap"
                      >
                        <span>Verify Ownership</span>
                        <ArrowRight className="w-4 h-4" />
                      </Link>
                    ) : (
                      <span className="text-xs text-slate-500">Queued for Admin Desk</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
            No open found items crossed the matching threshold yet. As soon as a matching found report is submitted, you will receive an email alert with a private verification link.
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 pt-2">
          {verifyingMatch && (
            <Link
              to={`/verify/${verifyingMatch.id}`}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors"
            >
              <span>Start Ownership Verification</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          )}
          <Link
            to="/browse"
            className="px-4 py-2.5 text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
          >
            Browse Public Catalog
          </Link>
          <button
            type="button"
            onClick={() => {
              setResult(null);
              setDescription("");
              setSecretNotes("");
              setSelectedPhoto(null);
            }}
            className="px-4 py-2.5 text-sm font-medium text-slate-600 hover:text-slate-900"
          >
            Submit Another Report
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
          Report a Lost Item
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Photos are optional. Custodian matches your description directly against found item visual captions and emails you privately when a match is ready to verify.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        noValidate
        className="bg-white border border-slate-200 rounded-xl shadow-sm divide-y divide-slate-200"
      >
        {/* Section 1: Item Details */}
        <section className="p-6 sm:p-8 space-y-5">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Item Details
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Share general visible details and your email for private match alerts.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="lost-category"
                className="block text-sm font-medium text-slate-900 mb-1.5"
              >
                Category
              </label>
              <select
                id="lost-category"
                name="category"
                value={category}
                onChange={(e) =>
                  setCategory(e.target.value as "electronics" | "ids_wallets" | "bags")
                }
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600"
              >
                <option value="electronics">Electronics (Laptops, Phones, Audio)</option>
                <option value="ids_wallets">IDs &amp; Wallets</option>
                <option value="bags">Bags &amp; Backpacks</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="lost-contact"
                className="block text-sm font-medium text-slate-900 mb-1.5"
              >
                Owner Email (Private Match Alerts)
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="lost-contact"
                  name="reporter_contact"
                  type="email"
                  required
                  value={reporterContact}
                  onChange={(e) => setReporterContact(e.target.value)}
                  placeholder="alex.morales@campus.edu"
                  className="w-full h-11 pl-10 pr-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600"
                />
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Used strictly to send your private verification link when a match is found.
              </p>
            </div>
          </div>

          <div>
            <label
              htmlFor="lost-description"
              className="block text-sm font-medium text-slate-900 mb-1.5"
            >
              Public Item Description
            </label>
            <textarea
              id="lost-description"
              name="description"
              required
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe color, size, material, and model without revealing private serial numbers or sensitive IDs..."
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600"
            />
          </div>

          <div>
            <label
              htmlFor="lost-tags"
              className="block text-sm font-medium text-slate-900 mb-1.5"
            >
              Public Tags (Comma-separated, Optional)
            </label>
            <input
              id="lost-tags"
              name="public_tags"
              type="text"
              value={publicTags}
              onChange={(e) => setPublicTags(e.target.value)}
              placeholder="silver, 14-inch, aluminum, laptop"
              className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600"
            />
          </div>
        </section>

        {/* Section 2: Location & Time */}
        <section className="p-6 sm:p-8 space-y-5">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Location &amp; Time
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Narrowing the campus zone and time window improves matching precision.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="lost-time-start"
                className="block text-sm font-medium text-slate-900 mb-1.5"
              >
                Last Seen (Window Start)
              </label>
              <input
                id="lost-time-start"
                name="timestamp_start"
                type="datetime-local"
                required
                value={timeStart}
                onChange={(e) => setTimeStart(e.target.value)}
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600"
              />
            </div>
            <div>
              <label
                htmlFor="lost-time-end"
                className="block text-sm font-medium text-slate-900 mb-1.5"
              >
                Noticed Missing (Window End)
              </label>
              <input
                id="lost-time-end"
                name="timestamp_end"
                type="datetime-local"
                required
                value={timeEnd}
                onChange={(e) => setTimeEnd(e.target.value)}
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600"
              />
            </div>
          </div>

          <ZoneMapPicker
            selectedZoneId={zoneId}
            onSelectZone={(id, zLat, zLng) => {
              setZoneId(id);
              setLat(zLat);
              setLng(zLng);
            }}
            label="Approximate Campus Zone"
          />

          <div>
            <label
              htmlFor="lost-spot"
              className="block text-sm font-medium text-slate-900 mb-1.5"
            >
              Spot Details (Optional)
            </label>
            <input
              id="lost-spot"
              name="spot_details"
              type="text"
              value={spotDetails}
              onChange={(e) => setSpotDetails(e.target.value)}
              placeholder="e.g. 2nd floor quiet oak tables by north windows"
              className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600"
            />
          </div>
        </section>

        {/* Section 3: Photo */}
        <section className="p-6 sm:p-8 space-y-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Photo
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Optional reference image. EXIF/GPS metadata is stripped immediately on upload.
            </p>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            className={`rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
              dragActive
                ? "border-indigo-500 bg-indigo-50/60"
                : "border-slate-300 bg-slate-50/70 hover:border-slate-400"
            }`}
          >
            <input
              ref={fileInputRef}
              id="lost-photo"
              name="photo"
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              className="sr-only"
            />

            {previewUrl ? (
              <div className="flex flex-col sm:flex-row items-center gap-4 text-left">
                <img
                  src={previewUrl}
                  alt="Selected lost item preview"
                  className="h-32 w-44 rounded-lg border border-slate-200 object-cover shrink-0 bg-white"
                />
                <div className="flex-1 min-w-0 space-y-1.5">
                  <p className="text-sm font-medium text-slate-900 truncate">
                    {photoFile?.name}
                  </p>
                  <p className="inline-flex items-center gap-1.5 text-xs text-emerald-700">
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span>EXIF metadata will be removed automatically</span>
                  </p>
                  <div className="pt-1 flex items-center gap-2">
                    <label
                      htmlFor="lost-photo"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                    >
                      Replace
                    </label>
                    <button
                      type="button"
                      onClick={() => setSelectedPhoto(null)}
                      aria-label="Remove selected photo"
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-rose-700 bg-white border border-rose-200 rounded-lg hover:bg-rose-50"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Remove</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <label
                htmlFor="lost-photo"
                className="flex flex-col items-center justify-center gap-2 cursor-pointer py-2"
              >
                <div className="w-10 h-10 rounded-full bg-white border border-slate-200 flex items-center justify-center text-indigo-600 shadow-xs">
                  <Upload className="w-5 h-5" />
                </div>
                <p className="text-sm font-medium text-slate-900">
                  Drag and drop a photo here, or{" "}
                  <span className="text-indigo-600 underline">browse</span>
                </p>
                <p className="text-xs text-slate-500">
                  JPEG, PNG, WebP, or HEIC up to 20MB
                </p>
              </label>
            )}
          </div>
        </section>

        {/* Section 4: Private Verification Hints */}
        <section className="p-6 sm:p-8 space-y-4">
          <div className="flex items-start gap-2.5">
            <Lock className="w-4 h-4 text-indigo-600 shrink-0 mt-1" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Private Verification Hints
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Stored strictly in private verification storage for staff comparison if escalated. Never shown publicly.
              </p>
            </div>
          </div>

          <div>
            <label htmlFor="lost-secret-notes" className="sr-only">
              Private Verification Hints
            </label>
            <textarea
              id="lost-secret-notes"
              name="secret_notes"
              rows={2}
              value={secretNotes}
              onChange={(e) => setSecretNotes(e.target.value)}
              placeholder="e.g. Lock-screen wallpaper, specific stickers, interior pocket contents, or serial suffix..."
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 bg-slate-50/50 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span className="font-medium">{error}</span>
            </div>
          )}

          <div className="pt-3 flex items-center justify-end gap-3">
            <Link
              to="/browse"
              className="px-4 py-2.5 text-sm font-medium text-slate-600 hover:text-slate-900"
            >
              Cancel
            </Link>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-60 transition-colors"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{submitting ? "Embedding & Matching..." : "Submit Lost Report"}</span>
            </button>
          </div>
        </section>
      </form>
    </div>
  );
}
