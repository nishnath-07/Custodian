import { useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Loader2,
  Lock,
  ShieldCheck,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import type { PublicItemDTO } from "../lib/types";
import { CAMPUS_ZONES } from "../lib/zones";
import {
  toLocalDateTimeInputValue,
  formatPercent,
  getMatchStatusMeta,
} from "../lib/format";
import { ZoneMapPicker } from "../components/ZoneMapPicker";
import { ItemImageFrame } from "../components/ItemImageFrame";

export function ReportFoundPage() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [category, setCategory] = useState<"electronics" | "ids_wallets" | "bags">(
    "electronics"
  );
  const [description, setDescription] = useState("");
  const [zoneId, setZoneId] = useState(CAMPUS_ZONES[0].id);
  const [lat, setLat] = useState(CAMPUS_ZONES[0].lat);
  const [lng, setLng] = useState(CAMPUS_ZONES[0].lng);
  const [spotDetails, setSpotDetails] = useState("");
  const [foundAt, setFoundAt] = useState(toLocalDateTimeInputValue(new Date()));
  const [reporterContact, setReporterContact] = useState("");
  const [secretSticker, setSecretSticker] = useState("");
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    id: string;
    report: PublicItemDTO | null;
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
      setError("Please add a brief description (at least 10 characters).");
      return;
    }
    if (reporterContact.trim().length < 3) {
      setError("Please enter a contact email or desk ID for handoff updates.");
      return;
    }

    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append("report_type", "found");
      fd.append("category", category);
      fd.append("description", description.trim());
      fd.append("zone_id", zoneId);
      fd.append("lat", String(lat));
      fd.append("lng", String(lng));
      if (spotDetails.trim()) fd.append("spot_details", spotDetails.trim());
      const iso = new Date(foundAt).toISOString();
      fd.append("timestamp_start", iso);
      fd.append("timestamp_end", iso);
      fd.append("reporter_contact", reporterContact.trim());
      if (secretSticker.trim()) fd.append("secret_sticker", secretSticker.trim());
      if (photoFile) fd.append("photo", photoFile);

      const data = await api.createReport(fd);
      const createdId = data?.id ?? data?.report?.id;
      if (!createdId) {
        throw new Error("Report submission did not return a valid report ID.");
      }
      setResult({
        id: createdId,
        report: data?.report ?? null,
        matches: Array.isArray(data?.matches) ? data.matches : [],
        warning: data?.warning,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit found report.");
    } finally {
      setSubmitting(false);
    }
  }

  if (result) {
    return (
      <div className="max-w-2xl mx-auto bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
        {result.report && (
          <ItemImageFrame
            imageUrl={result.report.redacted_image_url}
            hideRawImage={result.report.hide_raw_image}
            piiDetected={result.report.pii_detected}
            blurBoxCount={result.report.blur_box_count}
            category={result.report.category}
            alt="Public redacted preview of submitted found item"
          />
        )}

        <div className="p-8 space-y-5">
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
            <div>
              <h1 className="font-display text-xl font-bold text-slate-900">
                Found item cataloged &amp; redacted
              </h1>
              <p className="text-sm text-slate-600 mt-1">
                EXIF/GPS tags were stripped on upload. Sensitive regions and private verification traits are isolated from public feeds.
              </p>
              {result.warning && (
                <p className="text-xs text-amber-800 mt-2 font-medium">{result.warning}</p>
              )}
            </div>
          </div>

          {result.report?.visual_caption && (
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-4 text-sm">
              <p className="text-xs font-medium text-slate-500">
                Public-safe Visual Caption (used for cross-modal matching)
              </p>
              <p className="text-slate-800 mt-1">{result.report.visual_caption}</p>
            </div>
          )}

          {result.matches.length > 0 && (
            <div className="space-y-2.5">
              <p className="text-sm font-semibold text-slate-900">
                Triggered match candidates ({result.matches.length})
              </p>
              <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden text-sm">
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
                      className="px-4 py-3 flex items-center justify-between gap-3 bg-white"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="font-mono tabular-nums font-semibold text-slate-900">
                          {formatPercent(m.composite_score)}
                        </span>
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-xs font-medium ${statusMeta.badgeClass}`}
                        >
                          {statusMeta.label}
                        </span>
                      </div>
                      <Link
                        to={`/verify/${m.id}`}
                        className="text-xs font-medium text-indigo-600 hover:text-indigo-800 whitespace-nowrap"
                      >
                        Inspect Match &rarr;
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Link
              to="/browse"
              className="px-4 py-2.5 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors"
            >
              View in Public Catalog
            </Link>
            <button
              type="button"
              onClick={() => {
                setResult(null);
                setDescription("");
                setSecretSticker("");
                setSelectedPhoto(null);
              }}
              className="px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
            >
              Log Another Found Item
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
          Report a Found Item
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Upload a clear photo so Gemini Vision can auto-redact PII, generate a cross-modal visual caption, and notify the rightful owner if a match exists.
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
              Describe the found item without including personal names or card numbers.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="found-category"
                className="block text-sm font-medium text-slate-900 mb-1.5"
              >
                Category
              </label>
              <select
                id="found-category"
                name="category"
                value={category}
                onChange={(e) =>
                  setCategory(e.target.value as "electronics" | "ids_wallets" | "bags")
                }
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600"
              >
                <option value="electronics">Electronics</option>
                <option value="ids_wallets">IDs &amp; Wallets</option>
                <option value="bags">Bags &amp; Backpacks</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="found-contact"
                className="block text-sm font-medium text-slate-900 mb-1.5"
              >
                Finder / Desk Contact (Private)
              </label>
              <input
                id="found-contact"
                name="reporter_contact"
                type="text"
                required
                value={reporterContact}
                onChange={(e) => setReporterContact(e.target.value)}
                placeholder="desk-staff@campus.edu"
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="found-description"
              className="block text-sm font-medium text-slate-900 mb-1.5"
            >
              Brief Public Description
            </label>
            <textarea
              id="found-description"
              name="description"
              required
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="General description only (e.g. 'Silver laptop found on library desk'). Omit names, card numbers, or unique interior details..."
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600"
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
              Select where and when the item was found.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="found-time"
                className="block text-sm font-medium text-slate-900 mb-1.5"
              >
                Time Found
              </label>
              <input
                id="found-time"
                name="timestamp_start"
                type="datetime-local"
                required
                value={foundAt}
                onChange={(e) => setFoundAt(e.target.value)}
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600"
              />
            </div>

            <div>
              <label
                htmlFor="found-spot"
                className="block text-sm font-medium text-slate-900 mb-1.5"
              >
                Exact Spot Details (Optional)
              </label>
              <input
                id="found-spot"
                name="spot_details"
                type="text"
                value={spotDetails}
                onChange={(e) => setSpotDetails(e.target.value)}
                placeholder="e.g. Row 3 desk aisle, Room 110"
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600"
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
            label="Campus Zone Found"
          />
        </section>

        {/* Section 3: Photo */}
        <section className="p-6 sm:p-8 space-y-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Photo
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Strongly recommended. Raw photo stays in private storage with EXIF removed; PII regions are blurred before public display.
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
              id="found-photo"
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
                  alt="Found item upload preview"
                  className="h-32 w-44 rounded-lg border border-slate-200 object-cover shrink-0 bg-white"
                />
                <div className="flex-1 min-w-0 space-y-1.5">
                  <p className="text-sm font-medium text-slate-900 truncate">
                    {photoFile?.name}
                  </p>
                  <p className="inline-flex items-center gap-1.5 text-xs text-emerald-700">
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span>Will be EXIF-stripped and scanned for PII upon submission</span>
                  </p>
                  <div className="pt-1 flex items-center gap-2">
                    <label
                      htmlFor="found-photo"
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
                htmlFor="found-photo"
                className="flex flex-col items-center justify-center gap-2 cursor-pointer py-2"
              >
                <div className="w-10 h-10 rounded-full bg-white border border-slate-200 flex items-center justify-center text-indigo-600 shadow-xs">
                  <Camera className="w-5 h-5" />
                </div>
                <p className="text-sm font-medium text-slate-900">
                  Drag and drop an item photo here, or{" "}
                  <span className="text-indigo-600 underline">choose photo</span>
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
                Optional unique detail only the true owner would know. Never exposed publicly.
              </p>
            </div>
          </div>

          <div>
            <label htmlFor="found-secret" className="sr-only">
              Private Verification Hints
            </label>
            <input
              id="found-secret"
              name="secret_sticker"
              type="text"
              value={secretSticker}
              onChange={(e) => setSecretSticker(e.target.value)}
              placeholder="e.g. Keychain charm, inside pocket contents, sticker text (useful if no photo)"
              className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-slate-50/50 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600"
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
              <span>
                {submitting
                  ? "Running Vision Redaction & Matching..."
                  : "Submit Found Report"}
              </span>
            </button>
          </div>
        </section>
      </form>
    </div>
  );
}
