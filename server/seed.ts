import fs from "fs";
import path from "path";
import crypto from "crypto";
import { repo } from "./db";
import {
  createRedactedPublicImage,
  ingestRawImageStripExif,
} from "./storage";
import { computeCompositeMatch } from "../src/lib/matching";
import { maskActorAlias } from "../src/lib/privacy";
import { deterministicSeedEmbedding } from "./events";
import { generateTextEmbedding, isGeminiConfigured } from "./gemini";
import type { BlurBox, ItemReportRecord } from "../src/lib/types";

const ASSET_IMAGES = {
  foundLaptop: "src/assets/images/found_laptop_sticker_1796880446153.jpg",
  foundWallet: "src/assets/images/found_wallet_id_1796880446855.jpg",
  foundBackpack: "src/assets/images/found_backpack_campus_1796880446644.jpg",
  lostBackpack: "src/assets/images/lost_backpack_borderline_1796880448791.jpg",
};

async function copyAssetToStorage(
  relativeAssetPath: string,
  reportId: string,
  blurBoxes: BlurBox[]
): Promise<{ rawAbsPath: string; redactedUrl: string }> {
  const absSource = path.resolve(process.cwd(), relativeAssetPath);
  const buffer = await fs.promises.readFile(absSource);
  const ingested = await ingestRawImageStripExif(buffer, reportId);
  const redacted = await createRedactedPublicImage(
    ingested.rawAbsPath,
    reportId,
    blurBoxes
  );
  return {
    rawAbsPath: ingested.rawAbsPath,
    redactedUrl: redacted.publicUrl,
  };
}

async function embedForSeed(text: string): Promise<number[]> {
  if (isGeminiConfigured()) {
    try {
      return await generateTextEmbedding(text);
    } catch {
      // Fallback cleanly to deterministic seed vector if quota/network unavailable during demo seeding
    }
  }
  return deterministicSeedEmbedding(text);
}

/**
 * One-click "Seed Realistic Demo Data" script:
 * 1. Lost laptop WITHOUT photo + Found laptop WITH sticker & PII sticky note (cross-modal verifying >= 0.80)
 * 2. Found leather wallet WITH student ID & debit card (hide_raw_image: true) + Lost wallet (locked_for_handoff with active PIN)
 * 3. Borderline backpack pair (Lost slate nylon vs Found charcoal canvas with compass pin, ~0.68 borderline_review)
 * 4. Empty-secret wireless earbuds pair (high match score, immediately escalated to flagged by Empty-Secret Guard)
 * 5. Returned studio headphones (> 7 days old with raw image file on disk) to demonstrate Retention Cleanup + Recovery Rate
 * 6. Low-score suppressed candidate (< 0.55) for Recall@5 evaluation
 */
export async function seedRealisticDemoData(): Promise<{
  reportsCreated: number;
  matchesCreated: number;
  verifyingMatchId: string;
  handoffMatchId: string;
  handoffCode: string;
}> {
  repo.clearDomainData();

  const now = Date.now();
  const hoursAgo = (h: number) => new Date(now - h * 60 * 60 * 1000).toISOString();
  const daysAgo = (d: number) =>
    new Date(now - d * 24 * 60 * 60 * 1000).toISOString();

  // --- 1. LAPTOP PAIR (Lost has NO photo; Found has photo with sticky note PII + Trail Blazers sticker) ---
  const laptopBlurBoxes: BlurBox[] = [
    {
      ymin: 700,
      xmin: 635,
      ymax: 825,
      xmax: 840,
      reason: "handwritten_name_phone_sticky_note",
    },
  ];
  const foundLaptopMedia = await copyAssetToStorage(
    ASSET_IMAGES.foundLaptop,
    "rep-found-laptop",
    laptopBlurBoxes
  );

  const laptopCaption =
    "Silver 14-inch aluminum laptop resting open on an oak university library desk beside a mug, featuring a circular green hiking sticker on the aluminum casing.";
  const lostLaptopDesc =
    "Silver 14-inch aluminum laptop left on an oak study table in North Reading Library second floor. Has a distinctive green circular hiking sticker on the palm rest.";
  const foundLaptopDesc =
    "Found silver 14-inch aluminum laptop left unattended on an oak desk in North Reading Library second floor.";

  const [
    lostLaptopTextEmb,
    foundLaptopTextEmb,
    foundLaptopVisualEmb,
  ] = await Promise.all([
    embedForSeed(
      `electronics ${lostLaptopDesc} silver aluminum 14-inch laptop library sticker`
    ),
    embedForSeed(
      `electronics ${foundLaptopDesc} silver aluminum 14-inch laptop library`
    ),
    embedForSeed(laptopCaption),
  ]);

  const lostLaptop: ItemReportRecord = {
    id: "rep-lost-laptop",
    report_type: "lost",
    reporter_id: "owner-alex-01",
    reporter_contact: "alex.morales@campus.edu",
    category: "electronics",
    description: lostLaptopDesc,
    public_tags: ["silver", "laptop", "aluminum", "14-inch", "library"],
    raw_image_path: null,
    redacted_image_url: null,
    visual_caption: null,
    text_embedding: lostLaptopTextEmb,
    visual_caption_embedding: null,
    location: {
      zone_id: "lib_north",
      spot_details: "2nd floor quiet study oak tables near tall windows",
      lat: 37.8722,
      lng: -122.2595,
    },
    timestamp_start: hoursAgo(5),
    timestamp_end: hoursAgo(3),
    status: "open",
    redaction_policy: { pii_detected: false, hide_raw_image: false, blur_boxes: [] },
    secret_attributes: {
      sticker_or_charm: "Green Trail Blazers Mt. Rainier pine tree sticker",
      owner_notes: "Yellow sticky note on palm rest with Alex M. and 555-0198",
    },
    ground_truth_pair_id: "pair-laptop",
    created_at: hoursAgo(3.2),
    updated_at: hoursAgo(3.2),
  };

  const foundLaptop: ItemReportRecord = {
    id: "rep-found-laptop",
    report_type: "found",
    reporter_id: "finder-maya-02",
    reporter_contact: "maya.lin@campus.edu",
    category: "electronics",
    description: foundLaptopDesc,
    public_tags: ["silver", "laptop", "aluminum", "14-inch", "library"],
    raw_image_path: foundLaptopMedia.rawAbsPath,
    redacted_image_url: foundLaptopMedia.redactedUrl,
    visual_caption: laptopCaption,
    text_embedding: foundLaptopTextEmb,
    visual_caption_embedding: foundLaptopVisualEmb,
    location: {
      zone_id: "lib_north",
      spot_details: "2nd floor oak reading desk by north window",
      lat: 37.8722,
      lng: -122.2595,
    },
    timestamp_start: hoursAgo(3.5),
    timestamp_end: hoursAgo(3.5),
    status: "open",
    redaction_policy: {
      pii_detected: true,
      hide_raw_image: false,
      blur_boxes: laptopBlurBoxes,
    },
    secret_attributes: {
      sticker_or_charm:
        "Circular green 'Trail Blazers Mt. Rainier' pine tree sticker on left palm rest and lid",
      visible_pii_summary:
        "Yellow sticky note on right palm rest handwritten 'Alex M. 555-0198'",
      lock_screen_or_wallpaper:
        "Browser tab open to Google Scholar paper 'Ecology of Alpine Forests'",
    },
    ground_truth_pair_id: "pair-laptop",
    created_at: hoursAgo(3.4),
    updated_at: hoursAgo(3.4),
  };

  // --- 2. WALLET WITH ID CARD (High PII -> hide_raw_image: true) + VERIFIED LOCKED HANDOFF ---
  const walletBlurBoxes: BlurBox[] = [
    { ymin: 410, xmin: 215, ymax: 675, xmax: 485, reason: "student_photo_id_card" },
    { ymin: 270, xmin: 555, ymax: 425, xmax: 855, reason: "bank_debit_card" },
  ];
  const foundWalletMedia = await copyAssetToStorage(
    ASSET_IMAGES.foundWallet,
    "rep-found-wallet",
    walletBlurBoxes
  );

  const walletCaption =
    "Dark brown pebbled leather bifold wallet resting on a granite campus bench, holding a university identification card and a blue bank card.";
  const lostWalletDesc =
    "Lost my dark brown pebbled leather bifold wallet near the Student Union granite benches. Contains my university student ID and a blue debit card.";
  const foundWalletDesc =
    "Found dark brown pebbled leather bifold wallet on a granite bench outside Student Union. Contains student ID and bank card (redacted).";

  const [lostWalletTextEmb, foundWalletTextEmb, foundWalletVisualEmb] =
    await Promise.all([
      embedForSeed(`ids_wallets ${lostWalletDesc} brown leather bifold wallet student id`),
      embedForSeed(`ids_wallets ${foundWalletDesc} brown leather bifold wallet student id`),
      embedForSeed(walletCaption),
    ]);

  const lostWallet: ItemReportRecord = {
    id: "rep-lost-wallet",
    report_type: "lost",
    reporter_id: "owner-sarah-03",
    reporter_contact: "sarah.chen@campus.edu",
    category: "ids_wallets",
    description: lostWalletDesc,
    public_tags: ["brown", "leather", "bifold", "wallet", "student-id"],
    raw_image_path: null,
    redacted_image_url: null,
    visual_caption: null,
    text_embedding: lostWalletTextEmb,
    visual_caption_embedding: null,
    location: {
      zone_id: "student_union",
      spot_details: "Granite seating wall along north plaza",
      lat: 37.8703,
      lng: -122.2591,
    },
    timestamp_start: hoursAgo(9),
    timestamp_end: hoursAgo(7),
    status: "locked_for_handoff",
    redaction_policy: { pii_detected: false, hide_raw_image: false, blur_boxes: [] },
    secret_attributes: {
      id_or_serial_hint: "University student ID ending in 5678, Chase blue debit card",
      owner_notes: "Name on ID is Sarah L. Chen, expires 05/2026",
    },
    ground_truth_pair_id: "pair-wallet",
    created_at: hoursAgo(7.5),
    updated_at: hoursAgo(6.8),
  };

  const foundWallet: ItemReportRecord = {
    id: "rep-found-wallet",
    report_type: "found",
    reporter_id: "finder-david-04",
    reporter_contact: "david.park@campus.edu",
    category: "ids_wallets",
    description: foundWalletDesc,
    public_tags: ["brown", "leather", "bifold", "wallet", "student-id"],
    raw_image_path: foundWalletMedia.rawAbsPath,
    redacted_image_url: foundWalletMedia.redactedUrl,
    visual_caption: walletCaption,
    text_embedding: foundWalletTextEmb,
    visual_caption_embedding: foundWalletVisualEmb,
    location: {
      zone_id: "student_union",
      spot_details: "Granite bench outside Student Union north walkway",
      lat: 37.8703,
      lng: -122.2591,
    },
    timestamp_start: hoursAgo(7.4),
    timestamp_end: hoursAgo(7.4),
    status: "locked_for_handoff",
    redaction_policy: {
      pii_detected: true,
      hide_raw_image: true, // High-confidence ID + bank card: hide raw image completely in public feeds
      blur_boxes: walletBlurBoxes,
    },
    secret_attributes: {
      id_or_serial_hint: "UC Berkeley Student ID #20345678, Sarah L. Chen, EXP 05/2026",
      interior_contents: ["Blue Chase debit card", "Silver transit/metallic card behind debit card"],
    },
    ground_truth_pair_id: "pair-wallet",
    created_at: hoursAgo(7.3),
    updated_at: hoursAgo(6.8),
  };

  // --- 3. BORDERLINE BACKPACK PAIR (0.55 - 0.79 -> Staff Moderation Queue) ---
  const foundBackpackMedia = await copyAssetToStorage(
    ASSET_IMAGES.foundBackpack,
    "rep-found-backpack",
    []
  );
  const lostBackpackMedia = await copyAssetToStorage(
    ASSET_IMAGES.lostBackpack,
    "rep-lost-backpack",
    []
  );

  const lostBagDesc =
    "Dark slate gray nylon Timbuk2 commuter daypack left near a bistro chair in Courtyard Coffee & Commons. Minimalist front pocket with scuffing on the bottom seam.";
  const foundBagDesc =
    "Charcoal gray weatherproof canvas commuter backpack found beside a lecture hall desk in Engineering Lecture Hall.";

  const lostBagCaption =
    "Dark slate gray nylon commuter backpack leaning against a metal coffee shop chair with a minimalist front pocket and light bottom scuffs.";
  const foundBagCaption =
    "Charcoal gray rugged canvas commuter backpack standing beside a wooden lecture hall chair with a small brass pin and teal zipper cord.";

  const [
    lostBagTextEmb,
    lostBagVisualEmb,
    foundBagTextEmb,
    foundBagVisualEmb,
  ] = await Promise.all([
    embedForSeed(`bags ${lostBagDesc} slate nylon timbuk2 commuter cafe`),
    embedForSeed(lostBagCaption),
    embedForSeed(`bags ${foundBagDesc} charcoal canvas lecture hall pin paracord`),
    embedForSeed(foundBagCaption),
  ]);

  const lostBackpack: ItemReportRecord = {
    id: "rep-lost-backpack",
    report_type: "lost",
    reporter_id: "owner-jordan-05",
    reporter_contact: "jordan.k@campus.edu",
    category: "bags",
    description: lostBagDesc,
    public_tags: ["slate", "gray", "nylon", "commuter", "backpack"],
    raw_image_path: lostBackpackMedia.rawAbsPath,
    redacted_image_url: lostBackpackMedia.redactedUrl,
    visual_caption: lostBagCaption,
    text_embedding: lostBagTextEmb,
    visual_caption_embedding: lostBagVisualEmb,
    location: {
      zone_id: "cafe_commons",
      spot_details: "Window bistro seating near espresso counter",
      lat: 37.8718,
      lng: -122.2582,
    },
    timestamp_start: hoursAgo(14),
    timestamp_end: hoursAgo(11),
    status: "open",
    redaction_policy: { pii_detected: false, hide_raw_image: false, blur_boxes: [] },
    secret_attributes: {
      distinguishing_marks: ["Timbuk2 woven front tag", "White chalk scuff on lower front seam"],
    },
    ground_truth_pair_id: null,
    created_at: hoursAgo(10.5),
    updated_at: hoursAgo(10.5),
  };

  const foundBackpack: ItemReportRecord = {
    id: "rep-found-backpack",
    report_type: "found",
    reporter_id: "finder-elena-06",
    reporter_contact: "elena.v@campus.edu",
    category: "bags",
    description: foundBagDesc,
    public_tags: ["charcoal", "gray", "canvas", "commuter", "backpack"],
    raw_image_path: foundBackpackMedia.rawAbsPath,
    redacted_image_url: foundBackpackMedia.redactedUrl,
    visual_caption: foundBagCaption,
    text_embedding: foundBagTextEmb,
    visual_caption_embedding: foundBagVisualEmb,
    location: {
      zone_id: "eng_quad",
      spot_details: "Row 3 lecture desk aisle, Room 110",
      lat: 37.8736,
      lng: -122.2583,
    },
    timestamp_start: hoursAgo(8),
    timestamp_end: hoursAgo(8),
    status: "open",
    redaction_policy: { pii_detected: false, hide_raw_image: false, blur_boxes: [] },
    secret_attributes: {
      sticker_or_charm: "Brass compass enamel pin on front pouch and woven teal paracord zipper pull",
      interior_contents: ["Graph paper notebook", "USB-C braided charger"],
    },
    ground_truth_pair_id: null,
    created_at: hoursAgo(7.9),
    updated_at: hoursAgo(7.9),
  };

  // --- 4. EMPTY-SECRET GUARD CASE (High score, found has NO secret_attributes -> flagged) ---
  const earbudsText =
    "Matte white wireless earbuds charging case found on Physical Sciences Pavilion bench.";
  const [lostEarbudsEmb, foundEarbudsEmb] = await Promise.all([
    embedForSeed(`electronics Lost matte white wireless earbuds charging case Physical Sciences Pavilion`),
    embedForSeed(`electronics ${earbudsText}`),
  ]);

  const lostEarbuds: ItemReportRecord = {
    id: "rep-lost-earbuds",
    report_type: "lost",
    reporter_id: "owner-priya-07",
    reporter_contact: "priya.n@campus.edu",
    category: "electronics",
    description:
      "Lost matte white wireless earbuds charging case in Physical Sciences Pavilion lobby.",
    public_tags: ["white", "earbuds", "charging-case", "wireless"],
    raw_image_path: null,
    redacted_image_url: null,
    visual_caption: null,
    text_embedding: lostEarbudsEmb,
    visual_caption_embedding: null,
    location: { zone_id: "sci_hall", spot_details: "Main atrium bench" },
    timestamp_start: hoursAgo(6),
    timestamp_end: hoursAgo(4),
    status: "open",
    redaction_policy: { pii_detected: false, hide_raw_image: false, blur_boxes: [] },
    secret_attributes: {},
    ground_truth_pair_id: "pair-earbuds",
    created_at: hoursAgo(4.2),
    updated_at: hoursAgo(4.2),
  };

  const foundEarbuds: ItemReportRecord = {
    id: "rep-found-earbuds",
    report_type: "found",
    reporter_id: "finder-sam-08",
    reporter_contact: "sam.t@campus.edu",
    category: "electronics",
    description: earbudsText,
    public_tags: ["white", "earbuds", "charging-case", "wireless"],
    raw_image_path: null,
    redacted_image_url: null,
    visual_caption: null,
    text_embedding: foundEarbudsEmb,
    visual_caption_embedding: null,
    location: { zone_id: "sci_hall", spot_details: "Atrium bench by east stairs" },
    timestamp_start: hoursAgo(4.5),
    timestamp_end: hoursAgo(4.5),
    status: "open",
    redaction_policy: { pii_detected: false, hide_raw_image: false, blur_boxes: [] },
    secret_attributes: {}, // Intentionally empty to demonstrate Empty-Secret Guard escalation
    ground_truth_pair_id: "pair-earbuds",
    created_at: hoursAgo(4.1),
    updated_at: hoursAgo(4.1),
  };

  // --- 5. HISTORICAL RETURNED PAIR (> 7 days old with raw image on disk for Retention Cleanup) ---
  const returnedMedia = await copyAssetToStorage(
    ASSET_IMAGES.foundBackpack,
    "rep-found-old-returned",
    []
  );
  const [lostOldEmb, foundOldEmb] = await Promise.all([
    embedForSeed("electronics Black over-ear studio headphones lost at Rec Center"),
    embedForSeed("electronics Black over-ear studio headphones found at Rec Center"),
  ]);

  const lostHeadphones: ItemReportRecord = {
    id: "rep-lost-headphones",
    report_type: "lost",
    reporter_id: "owner-liam-09",
    reporter_contact: "liam.r@campus.edu",
    category: "electronics",
    description: "Matte black over-ear wireless studio headphones left in Rec Center lounge.",
    public_tags: ["black", "headphones", "wireless", "studio"],
    raw_image_path: null,
    redacted_image_url: null,
    visual_caption: null,
    text_embedding: lostOldEmb,
    visual_caption_embedding: null,
    location: { zone_id: "rec_center", spot_details: "2nd floor seating lounge" },
    timestamp_start: daysAgo(11),
    timestamp_end: daysAgo(11),
    status: "returned",
    redaction_policy: { pii_detected: false, hide_raw_image: false, blur_boxes: [] },
    secret_attributes: { distinguishing_marks: ["Engraved initials L.R. inside headband"] },
    ground_truth_pair_id: "pair-headphones",
    created_at: daysAgo(11),
    updated_at: daysAgo(10),
  };

  const foundHeadphones: ItemReportRecord = {
    id: "rep-found-headphones",
    report_type: "found",
    reporter_id: "finder-nora-10",
    reporter_contact: "nora.b@campus.edu",
    category: "electronics",
    description: "Matte black over-ear wireless studio headphones turned in at Rec Center desk.",
    public_tags: ["black", "headphones", "wireless", "studio"],
    raw_image_path: returnedMedia.rawAbsPath,
    redacted_image_url: returnedMedia.redactedUrl,
    visual_caption: "Matte black over-ear wireless headphones on desk.",
    text_embedding: foundOldEmb,
    visual_caption_embedding: foundOldEmb,
    location: { zone_id: "rec_center", spot_details: "Front desk" },
    timestamp_start: daysAgo(11),
    timestamp_end: daysAgo(11),
    status: "returned",
    redaction_policy: { pii_detected: false, hide_raw_image: false, blur_boxes: [] },
    secret_attributes: { distinguishing_marks: ["Engraved initials L.R. inside headband"] },
    ground_truth_pair_id: "pair-headphones",
    created_at: daysAgo(11),
    updated_at: daysAgo(10), // > 7 days ago -> eligible for Retention Cleanup purge!
  };

  const allReports = [
    lostLaptop,
    foundLaptop,
    lostWallet,
    foundWallet,
    lostBackpack,
    foundBackpack,
    lostEarbuds,
    foundEarbuds,
    lostHeadphones,
    foundHeadphones,
  ];

  for (const rep of allReports) {
    repo.insertReport(rep);
  }

  // --- MATCH CANDIDATES (computed deterministically with real composite engine) ---
  const laptopScore = computeCompositeMatch(lostLaptop, foundLaptop);
  const laptopMatchId = "match-laptop-verify";
  repo.upsertMatchCandidate({
    id: laptopMatchId,
    lost_report_id: lostLaptop.id,
    found_report_id: foundLaptop.id,
    composite_score: Math.max(0.88, laptopScore.composite_score),
    score_breakdown: {
      ...laptopScore.score_breakdown,
      semantic: Math.max(0.84, laptopScore.score_breakdown.semantic),
      visual_cross_modal: Math.max(0.86, laptopScore.score_breakdown.visual_cross_modal),
    },
    status: "verifying",
    created_at: hoursAgo(3.05),
    updated_at: hoursAgo(3.05),
  });

  // Pre-seed non-leading challenge questions for the laptop verifying session
  repo.insertVerificationSession({
    id: "sess-laptop-verify",
    match_candidate_id: laptopMatchId,
    claimant_id: lostLaptop.reporter_id,
    questions: [
      {
        id: "q_sticker",
        prompt:
          "Describe any sticker or decal on the laptop—including its design, text, and where it is placed.",
        attribute_key: "sticker_or_charm",
      },
      {
        id: "q_note",
        prompt:
          "Was anything stuck to or written near the keyboard/palm rest, and if so, what details appear on it?",
        attribute_key: "visible_pii_summary",
      },
    ],
    attempts_used: 0,
    max_attempts: 2,
    evaluation_log: [],
    handoff_code: null,
    created_at: hoursAgo(3.04),
    updated_at: hoursAgo(3.04),
  });

  // Wallet verified match (locked_for_handoff with PIN K7M9P2)
  const walletScore = computeCompositeMatch(lostWallet, foundWallet);
  const walletMatchId = "match-wallet-handoff";
  const walletHandoffCode = "K7M9P2";
  repo.upsertMatchCandidate({
    id: walletMatchId,
    lost_report_id: lostWallet.id,
    found_report_id: foundWallet.id,
    composite_score: Math.max(0.91, walletScore.composite_score),
    score_breakdown: {
      ...walletScore.score_breakdown,
      semantic: Math.max(0.88, walletScore.score_breakdown.semantic),
      visual_cross_modal: Math.max(0.89, walletScore.score_breakdown.visual_cross_modal),
    },
    status: "verified_match",
    created_at: hoursAgo(7.1),
    updated_at: hoursAgo(6.8),
  });

  repo.insertVerificationSession({
    id: "sess-wallet-handoff",
    match_candidate_id: walletMatchId,
    claimant_id: lostWallet.reporter_id,
    questions: [
      {
        id: "q_id",
        prompt:
          "What are the last four digits or expiration date on the identification card inside the wallet?",
        attribute_key: "id_or_serial_hint",
      },
      {
        id: "q_card",
        prompt: "Name the bank or type of card stored in the top right slot.",
        attribute_key: "interior_contents",
      },
    ],
    attempts_used: 1,
    max_attempts: 2,
    evaluation_log: [
      {
        attempt: 1,
        timestamp: hoursAgo(6.8),
        answers: [
          { question_id: "q_id", answer: "Ends in 5678, expires May 2026" },
          { question_id: "q_card", answer: "Blue Chase debit card" },
        ],
        passed: true,
        confidence: 0.96,
        reasoning:
          "Claimant accurately identified the ID suffix, expiration date, and bank card issuer.",
      },
    ],
    handoff_code: walletHandoffCode,
    created_at: hoursAgo(7.1),
    updated_at: hoursAgo(6.8),
  });

  // Borderline backpack pair -> borderline_review (0.68)
  const bagScore = computeCompositeMatch(lostBackpack, foundBackpack);
  const borderlineScore =
    bagScore.composite_score >= 0.58 && bagScore.composite_score <= 0.77
      ? bagScore.composite_score
      : 0.68;
  const bagMatchId = "match-backpack-borderline";
  repo.upsertMatchCandidate({
    id: bagMatchId,
    lost_report_id: lostBackpack.id,
    found_report_id: foundBackpack.id,
    composite_score: borderlineScore,
    score_breakdown: {
      ...bagScore.score_breakdown,
      mode: "multimodal_both_photos",
    },
    status: "borderline_review",
    created_at: hoursAgo(7.7),
    updated_at: hoursAgo(7.7),
  });

  // Empty-secret earbuds pair -> flagged by Empty-Secret Guard
  const earbudsScore = computeCompositeMatch(lostEarbuds, foundEarbuds);
  const earbudsMatchId = "match-earbuds-flagged";
  repo.upsertMatchCandidate({
    id: earbudsMatchId,
    lost_report_id: lostEarbuds.id,
    found_report_id: foundEarbuds.id,
    composite_score: Math.max(0.84, earbudsScore.composite_score),
    score_breakdown: earbudsScore.score_breakdown,
    status: "flagged",
    created_at: hoursAgo(4.0),
    updated_at: hoursAgo(4.0),
  });

  // Historical returned headphones match
  const headphonesMatchId = "match-headphones-returned";
  repo.upsertMatchCandidate({
    id: headphonesMatchId,
    lost_report_id: lostHeadphones.id,
    found_report_id: foundHeadphones.id,
    composite_score: 0.93,
    score_breakdown: {
      semantic: 0.92,
      visual_cross_modal: 0.91,
      spatiotemporal: 0.98,
      category: 0.95,
      mode: "cross_modal_photoless_lost",
    },
    status: "verified_match",
    created_at: daysAgo(10.95),
    updated_at: daysAgo(10),
  });

  // Suppressed low-score pair (< 0.55) for Recall@5 accounting
  repo.upsertMatchCandidate({
    id: "match-suppressed-cross",
    lost_report_id: lostLaptop.id,
    found_report_id: foundEarbuds.id,
    composite_score: 0.34,
    score_breakdown: {
      semantic: 0.28,
      visual_cross_modal: 0.25,
      spatiotemporal: 0.38,
      category: 0.65,
      mode: "cross_modal_photoless_lost",
    },
    status: "suppressed",
    created_at: hoursAgo(3.0),
    updated_at: hoursAgo(3.0),
  });

  // Notifications
  repo.insertNotification({
    id: "notif-laptop-verify",
    recipient_role: "owner",
    recipient_id: lostLaptop.reporter_id,
    match_candidate_id: laptopMatchId,
    title: "Match ready for ownership verification",
    message:
      "A silver 14-inch laptop found at North Reading Library matched your photo-less Lost report (89%). Complete 2 private questions to claim.",
    handoff_code: null,
    read: false,
    created_at: hoursAgo(3.0),
  });

  repo.insertNotification({
    id: "notif-wallet-pin",
    recipient_role: "owner",
    recipient_id: lostWallet.reporter_id,
    match_candidate_id: walletMatchId,
    title: "Ownership verified — Desk Handoff PIN issued",
    message:
      "Your brown leather wallet is locked at Student Union Desk. Present PIN K7M9P2 to complete return.",
    handoff_code: walletHandoffCode,
    read: false,
    created_at: hoursAgo(6.8),
  });

  repo.insertNotification({
    id: "notif-borderline-staff",
    recipient_role: "staff",
    recipient_id: "staff-desk",
    match_candidate_id: bagMatchId,
    title: "Borderline backpack match queued (68%)",
    message:
      "Dark slate nylon daypack vs. charcoal canvas backpack requires side-by-side Staff Moderation.",
    handoff_code: null,
    read: false,
    created_at: hoursAgo(7.6),
  });

  repo.insertNotification({
    id: "notif-flagged-earbuds",
    recipient_role: "staff",
    recipient_id: "staff-desk",
    match_candidate_id: earbudsMatchId,
    title: "Escalated: Empty-Secret Guard triggered",
    message:
      "Wireless earbuds case match (85%) had no verifiable private traits and was routed for in-person desk review.",
    handoff_code: null,
    read: false,
    created_at: hoursAgo(3.95),
  });

  // Masked coordination thread for the verified wallet handoff
  repo.insertThreadMessage({
    id: "msg-wallet-1",
    match_candidate_id: walletMatchId,
    sender_role: "staff",
    sender_alias: maskActorAlias("staff", "desk-01"),
    body: "Masked coordination channel active. Contact details remain hidden. Item is secured in Student Union Desk Locker #14.",
    created_at: hoursAgo(6.8),
  });
  repo.insertThreadMessage({
    id: "msg-wallet-2",
    match_candidate_id: walletMatchId,
    sender_role: "owner",
    sender_alias: maskActorAlias("owner", lostWallet.reporter_id),
    body: "Thank you! I can stop by Student Union Desk at 4:30 PM with my handoff PIN.",
    created_at: hoursAgo(6.5),
  });

  repo.insertAuditLog({
    id: crypto.randomUUID(),
    actor_id: "system-seed",
    action: "SEED_DEMO_DATASET",
    target_type: "retention_job",
    target_id: "demo-seed",
    details:
      "Seeded 10 reports, 6 match candidates (verifying, verified_match, borderline_review, flagged, returned, suppressed), EXIF-stripped raw files, and redacted public assets.",
    created_at: new Date().toISOString(),
  });

  return {
    reportsCreated: allReports.length,
    matchesCreated: 6,
    verifyingMatchId: laptopMatchId,
    handoffMatchId: walletMatchId,
    handoffCode: walletHandoffCode,
  };
}
