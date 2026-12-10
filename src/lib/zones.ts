export interface CampusZone {
  id: string;
  name: string;
  buildingCode: string;
  lat: number;
  lng: number;
  mapX: number; // 0-100 SVG coordinate
  mapY: number; // 0-100 SVG coordinate
  adjacent: string[];
}

export const CAMPUS_ZONES: CampusZone[] = [
  {
    id: "lib_north",
    name: "North Reading Library",
    buildingCode: "LIB-N",
    lat: 37.8722,
    lng: -122.2595,
    mapX: 28,
    mapY: 26,
    adjacent: ["lib_south", "eng_quad", "cafe_commons"],
  },
  {
    id: "lib_south",
    name: "South Stacks & Archive",
    buildingCode: "LIB-S",
    lat: 37.8715,
    lng: -122.2594,
    mapX: 30,
    mapY: 46,
    adjacent: ["lib_north", "student_union", "cafe_commons"],
  },
  {
    id: "eng_quad",
    name: "Engineering Lecture Hall",
    buildingCode: "ENG-Q",
    lat: 37.8736,
    lng: -122.2583,
    mapX: 60,
    mapY: 22,
    adjacent: ["lib_north", "sci_hall", "cafe_commons"],
  },
  {
    id: "sci_hall",
    name: "Physical Sciences Pavilion",
    buildingCode: "SCI-P",
    lat: 37.8729,
    lng: -122.2568,
    mapX: 78,
    mapY: 40,
    adjacent: ["eng_quad", "student_union", "rec_center"],
  },
  {
    id: "cafe_commons",
    name: "Courtyard Coffee & Commons",
    buildingCode: "COM-C",
    lat: 37.8718,
    lng: -122.2582,
    mapX: 52,
    mapY: 48,
    adjacent: ["lib_north", "lib_south", "eng_quad", "student_union"],
  },
  {
    id: "student_union",
    name: "Student Union & Desk",
    buildingCode: "UNI-D",
    lat: 37.8703,
    lng: -122.2591,
    mapX: 44,
    mapY: 70,
    adjacent: ["lib_south", "cafe_commons", "sci_hall", "transit_hub"],
  },
  {
    id: "rec_center",
    name: "Athletics & Rec Center",
    buildingCode: "REC-A",
    lat: 37.8707,
    lng: -122.2564,
    mapX: 78,
    mapY: 72,
    adjacent: ["sci_hall", "transit_hub"],
  },
  {
    id: "transit_hub",
    name: "West Plaza Transit Hub",
    buildingCode: "TRN-W",
    lat: 37.8694,
    lng: -122.2608,
    mapX: 20,
    mapY: 78,
    adjacent: ["student_union", "lib_south", "rec_center"],
  },
];

export const ZONE_MAP: Record<string, CampusZone> = Object.fromEntries(
  CAMPUS_ZONES.map((z) => [z.id, z])
);

export function getZoneLabel(zoneId: string): string {
  return ZONE_MAP[zoneId]?.name ?? zoneId;
}

export function getCategoryLabel(category: string): string {
  switch (category) {
    case "electronics":
      return "Electronics";
    case "ids_wallets":
      return "IDs & Wallets";
    case "bags":
      return "Bags & Packs";
    default:
      return category;
  }
}
