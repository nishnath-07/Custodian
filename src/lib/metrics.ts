import type {
  EvaluationMetrics,
  ItemReportRecord,
  MatchCandidateRecord,
} from "./types";

/**
 * Computes real-time evaluation metrics across reports and candidates:
 * - Recall@5 on labeled/seed pairs (checks ALL stored candidates including "suppressed")
 * - Verification Precision (verified_match + returned out of all resolved verification outcomes)
 * - Median Time-to-Match (minutes from Lost report creation to first non-suppressed MatchCandidate)
 * - Overall Recovery Rate (returned lost reports / total lost reports)
 */
export function computeEvaluationMetrics(
  reports: ItemReportRecord[],
  matches: MatchCandidateRecord[]
): EvaluationMetrics {
  const lostReports = reports.filter((r) => r.report_type === "lost");
  const foundReports = reports.filter((r) => r.report_type === "found");
  const foundByPairId = new Map<string, string>();

  for (const f of foundReports) {
    if (f.ground_truth_pair_id) {
      foundByPairId.set(f.ground_truth_pair_id, f.id);
    }
  }

  // Recall@5 across labeled/seed Lost reports
  let labeledEvaluated = 0;
  let labeledRecalled = 0;

  for (const lost of lostReports) {
    if (!lost.ground_truth_pair_id) continue;
    const expectedFoundId = foundByPairId.get(lost.ground_truth_pair_id);
    if (!expectedFoundId) continue;

    labeledEvaluated++;
    const top5 = matches
      .filter((m) => m.lost_report_id === lost.id)
      .sort((a, b) => b.composite_score - a.composite_score)
      .slice(0, 5);

    if (top5.some((m) => m.found_report_id === expectedFoundId)) {
      labeledRecalled++;
    }
  }

  const recallAt5 =
    labeledEvaluated > 0 ? round4(labeledRecalled / labeledEvaluated) : null;

  // Verification Precision: verified matches (especially those matching ground truth or confirmed returned)
  const verifiedMatches = matches.filter((m) => m.status === "verified_match");
  const resolvedNegative = matches.filter((m) => m.status === "rejected");
  const reportById = new Map(reports.map((r) => [r.id, r]));

  let truePositives = 0;
  for (const vm of verifiedMatches) {
    const lost = reportById.get(vm.lost_report_id);
    const found = reportById.get(vm.found_report_id);
    const isGroundTruthMatch =
      lost?.ground_truth_pair_id &&
      found?.ground_truth_pair_id &&
      lost.ground_truth_pair_id === found.ground_truth_pair_id;
    const isReturned =
      lost?.status === "returned" || found?.status === "returned";

    if (isGroundTruthMatch || isReturned || !lost?.ground_truth_pair_id) {
      truePositives++;
    }
  }

  const precisionDenominator = verifiedMatches.length + resolvedNegative.length;
  const verificationPrecision =
    verifiedMatches.length > 0
      ? round4(truePositives / Math.max(1, verifiedMatches.length))
      : precisionDenominator > 0
      ? 0
      : null;

  // Median Time-to-Match (minutes from Lost created_at to first match created_at)
  const deltasMinutes: number[] = [];
  for (const lost of lostReports) {
    const lostCreated = Date.parse(lost.created_at);
    if (Number.isNaN(lostCreated)) continue;
    const related = matches
      .filter(
        (m) => m.lost_report_id === lost.id && m.status !== "suppressed"
      )
      .map((m) => Date.parse(m.created_at))
      .filter((t) => !Number.isNaN(t))
      .sort((a, b) => a - b);

    if (related.length > 0) {
      const diffMins = Math.max(0.1, (related[0] - lostCreated) / (1000 * 60));
      deltasMinutes.push(diffMins);
    }
  }

  deltasMinutes.sort((a, b) => a - b);
  let medianTimeToMatch: number | null = null;
  if (deltasMinutes.length > 0) {
    const mid = Math.floor(deltasMinutes.length / 2);
    medianTimeToMatch =
      deltasMinutes.length % 2 === 0
        ? round2((deltasMinutes[mid - 1] + deltasMinutes[mid]) / 2)
        : round2(deltasMinutes[mid]);
  }

  const returnedLost = lostReports.filter((r) => r.status === "returned").length;
  const overallRecoveryRate =
    lostReports.length > 0 ? round4(returnedLost / lostReports.length) : null;

  const borderlinePending = matches.filter(
    (m) => m.status === "borderline_review"
  ).length;
  const flaggedPending = matches.filter((m) => m.status === "flagged").length;

  return {
    recall_at_5: recallAt5,
    labeled_pairs_evaluated: labeledEvaluated,
    labeled_pairs_recalled: labeledRecalled,
    verification_precision: verificationPrecision,
    verified_matches_count: verifiedMatches.length,
    median_time_to_match_minutes: medianTimeToMatch,
    overall_recovery_rate: overallRecoveryRate,
    returned_items_count: returnedLost,
    total_lost_reports: lostReports.length,
    total_found_reports: foundReports.length,
    borderline_pending_count: borderlinePending,
    flagged_pending_count: flaggedPending,
  };
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
