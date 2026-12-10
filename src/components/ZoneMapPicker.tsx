import React from "react";
import { MapPin } from "lucide-react";
import { CAMPUS_ZONES, ZONE_MAP } from "../lib/zones";

interface ZoneMapPickerProps {
  selectedZoneId: string;
  onSelectZone: (zoneId: string, lat: number, lng: number) => void;
  label?: string;
}

export function ZoneMapPicker({
  selectedZoneId,
  onSelectZone,
  label = "Campus Zone & Pin",
}: ZoneMapPickerProps) {
  const activeZone = ZONE_MAP[selectedZoneId] ?? CAMPUS_ZONES[0];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <label
          htmlFor="zone-selector"
          className="block text-sm font-medium text-slate-900"
        >
          {label}
        </label>
        <span className="text-xs font-mono tabular-nums text-slate-500">
          {activeZone.buildingCode} · {activeZone.lat.toFixed(4)}, {activeZone.lng.toFixed(4)}
        </span>
      </div>

      <select
        id="zone-selector"
        value={selectedZoneId}
        onChange={(e) => {
          const z = ZONE_MAP[e.target.value];
          if (z) onSelectZone(z.id, z.lat, z.lng);
        }}
        className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600"
      >
        {CAMPUS_ZONES.map((z) => (
          <option key={z.id} value={z.id}>
            {z.name} ({z.buildingCode})
          </option>
        ))}
      </select>

      {/* Interactive campus zone pin grid */}
      <div className="relative rounded-lg border border-slate-200 bg-[#F1F5F9] overflow-hidden h-56">
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
          className="absolute inset-0 w-full h-full"
        >
          {/* Subtle campus quadrangle grid */}
          <defs>
            <pattern id="campusGrid" width="10" height="10" patternUnits="userSpaceOnUse">
              <path
                d="M 10 0 L 0 0 0 10"
                fill="none"
                stroke="#CBD5E1"
                strokeWidth="0.35"
              />
            </pattern>
          </defs>
          <rect width="100" height="100" fill="url(#campusGrid)" />

          {/* Adjacency walkways */}
          {CAMPUS_ZONES.map((z) =>
            z.adjacent.map((adjId) => {
              const target = ZONE_MAP[adjId];
              if (!target || z.id > adjId) return null;
              const isHighlighted =
                z.id === selectedZoneId || target.id === selectedZoneId;
              return (
                <line
                  key={`${z.id}-${adjId}`}
                  x1={z.mapX}
                  y1={z.mapY}
                  x2={target.mapX}
                  y2={target.mapY}
                  stroke={isHighlighted ? "#4F46E5" : "#94A3B8"}
                  strokeOpacity={isHighlighted ? 0.55 : 0.35}
                  strokeWidth={isHighlighted ? "0.7" : "0.45"}
                  strokeDasharray={isHighlighted ? undefined : "1.5 1.5"}
                />
              );
            })
          )}
        </svg>

        {CAMPUS_ZONES.map((z) => {
          const isSelected = z.id === selectedZoneId;
          return (
            <button
              key={z.id}
              type="button"
              onClick={() => onSelectZone(z.id, z.lat, z.lng)}
              aria-label={`Select zone ${z.name}`}
              aria-pressed={isSelected}
              style={{
                left: `${z.mapX}%`,
                top: `${z.mapY}%`,
              }}
              className={`absolute -translate-x-1/2 -translate-y-1/2 flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 ${
                isSelected
                  ? "bg-indigo-600 text-white shadow-sm z-20"
                  : "bg-white/95 text-slate-700 border border-slate-300 hover:border-slate-500 hover:text-slate-900 z-10"
              }`}
            >
              <MapPin className="w-3.5 h-3.5 shrink-0" />
              <span>{z.buildingCode}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
