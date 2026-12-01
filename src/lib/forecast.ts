/**
 * Finance forecast — the only projection in the money path.
 *
 * Pure and deterministic: every figure below is derived from the recorded `revenue_entries`
 * and `finance_entries` ledger rows. Nothing here reads the clock on its own — the caller
 * passes `today` — so the same records and the same day always produce the same forecast,
 * and the guide can spell out the arithmetic exactly.
 *
 * The method, in one paragraph. For a monthly series of recorded totals (integer minor
 * units, zero-filled between the first recorded month and the last *complete* month — the
 * calendar month of `today` is still in progress, so it is never part of the regression
 * basis), an ordinary least-squares trend line is fitted. Each forecast month is the line
 * extended, and the band around it is ±1 sample standard deviation of the residuals
 * (sample, i.e. divided by n−1) — a conservative end and an optimistic end, never a single
 * figure. Months with no rows are real zeros (the stream existed and recognised nothing);
 * months before the first record are excluded entirely. A series with fewer than
 * MIN_HISTORY_MONTHS recorded months reports “insufficient record” and projects nothing.
 * Confidence starts from data depth (2 points per recorded month, capped at 50) plus
 * stability (50 − 100 × σ/|mean|, floored at 0); a series with fewer than 6 recorded months
 * or a regression window shorter than 6 months is capped at 45 either way. "thin" < 45,
 * "fair" < 70, "good" ≥ 70 — the same honesty rule as the delivery projection.
 *
 * Year-on-year compares calendar years by calendar month: a month that is already recorded
 * compares actual vs actual; a month the current year has not reached yet compares the
 * forecast (with its range, expressed as a range of percentage-point deltas) vs last
 * year's actual. The current in-progress month is shown as month-to-date and is never
 * folded into the regression.
 *
 * Money is an integer number of minor units end to end. The regression uses floating point
 * arithmetic internally (as does any least-squares fit); every number that leaves this
 * module is rounded — money to whole minor units, percentages to one decimal — so no float
 * artefact reaches a row, a DTO or a comparison.
 *
 * This module knows nothing about sprints, tasks or SDLC phases, and `src/lib/risk.ts`
 * knows nothing about money; the two projections never feed each other.
 */
import { formatMoney } from "./finance";
import { REVENUE_STREAM_LABEL, type RevenueStream } from "./types";

export const FORECAST_HORIZON_MONTHS = 6;
/** Months before anything is projected at all. */
export const MIN_HISTORY_MONTHS = 3;
/** Cap on the regression window so a decades-long ledger cannot dilute recent signal. */
export const MAX_WINDOW_MONTHS = 36;

const MONTH_KEY = /^(\d{4})-(\d{2})$/;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const round1 = (value: number) => Math.round(value * 10) / 10;

export const isMonthKey = (value: string): boolean => {
  const match = MONTH_KEY.exec(value);
  if (!match) return false;
  const month = Number(match[2]);
  return month >= 1 && month <= 12;
};

export const monthKeyOf = (isoDay: string): string => isoDay.slice(0, 7);

export function addMonths(month: string, delta: number): string {
  const match = MONTH_KEY.exec(month);
  if (!match) throw new Error(`Not a month: ${month}`);
  const total = Number(match[1]) * 12 + (Number(match[2]) - 1) + delta;
  const year = Math.floor(total / 12);
  const monthIndex = ((total % 12) + 12) % 12;
  return `${String(year).padStart(4, "0")}-${String(monthIndex + 1).padStart(2, "0")}`;
}

/** Inclusive, ascending, continuous list of months from `from` to `to`. */
export function monthsBetween(from: string, to: string): string[] {
  const months: string[] = [];
  for (let cursor = from; cursor <= to; cursor = addMonths(cursor, 1)) months.push(cursor);
  return months;
}

/** `2026-11-14` → the month before, `2026-10`. Complete months only, ever. */
export const lastCompleteMonth = (today: string): string => addMonths(monthKeyOf(today), -1);

export interface MonthBucket {
  /** YYYY-MM. */
  month: string;
  /** Signed sum of the recorded amounts in that month, integer minor units. */
  totalMinor: number;
  /** How many rows landed in that month — an adjustment row counts as a record. */
  count: number;
}

/**
 * Buckets a ledger into continuous months from its first record to the last *complete*
 * month, zero-filled between recorded months and capped at MAX_WINDOW_MONTHS. The month of
 * `today` is excluded (in progress). Returns null when the ledger has no parseable row at
 * all, or a series that exists only in the current month.
 */
export function monthlyBuckets(entries: { date: string; amountMinor: number }[], today: string): MonthBucket[] | null {
  const completeEnd = lastCompleteMonth(today);
  let min: string | null = null;
  for (const entry of entries) {
    const month = monthKeyOf(entry.date);
    if (!isMonthKey(month)) continue;
    if (min === null || month < min) min = month;
  }
  if (min === null) return null;
  if (min > completeEnd) return [];
  const months = monthsBetween(min, completeEnd).slice(-MAX_WINDOW_MONTHS);
  const totals = new Map<string, { total: number; count: number }>();
  for (const entry of entries) {
    const month = monthKeyOf(entry.date);
    if (!totals.has(month)) totals.set(month, { total: 0, count: 0 });
    const bucket = totals.get(month)!;
    bucket.total += entry.amountMinor;
    bucket.count += 1;
  }
  return months.map((month) => ({
    month,
    totalMinor: totals.get(month)?.total ?? 0,
    count: totals.get(month)?.count ?? 0,
  }));
}

/** Sum of the rows in one calendar month — the current month, for the month-to-date line. */
export function monthToDate(entries: { date: string; amountMinor: number }[], today: string): { totalMinor: number; count: number } {
  const current = monthKeyOf(today);
  let total = 0;
  let count = 0;
  for (const entry of entries) {
    if (monthKeyOf(entry.date) !== current) continue;
    total += entry.amountMinor;
    count += 1;
  }
  return { totalMinor: total, count };
}

export interface ForecastPoint {
  /** YYYY-MM — the first point is the calendar month of `today`. */
  month: string;
  /** Least-squares trend value, rounded to whole minor units. Shown only inside a range. */
  pointMinor: number;
  lowMinor: number;
  highMinor: number;
}

export type ConfidenceLabel = "thin" | "fair" | "good";

export interface TrendForecast {
  /** `insufficient` projects nothing; `points` is empty in that case. */
  kind: "projected" | "insufficient";
  /** Why a projection is impossible, in words. Empty when projected. */
  reason: string;
  /** Months with at least one recorded row, inside the regression window. */
  recordedMonths: number;
  /** Complete months the regression ran over. */
  windowMonths: number;
  /** Rounded mean of the window totals — an input, never a projection. */
  meanMinor: number;
  /** Least-squares slope, whole minor units per month. */
  slopePerMonthMinor: number;
  /** Sample standard deviation of the residuals, whole minor units. */
  residualStdDevMinor: number;
  direction: "rising" | "flat" | "falling";
  /** 0–100. Drops with thin or volatile history; see the module header. */
  confidence: number;
  confidenceLabel: ConfidenceLabel;
  points: ForecastPoint[];
  /** One-line arithmetic summary, repeated verbatim by the UI and the guide. */
  method: string;
  /** The inputs behind every figure above, in words. */
  inputs: string;
}

const INSUFFICIENT = (reason: string, recordedMonths: number, windowMonths: number): TrendForecast => ({
  kind: "insufficient",
  reason,
  recordedMonths,
  windowMonths,
  meanMinor: 0,
  slopePerMonthMinor: 0,
  residualStdDevMinor: 0,
  direction: "flat",
  confidence: 0,
  confidenceLabel: "thin",
  points: [],
  method: "",
  inputs: "",
});

export const FORECAST_METHOD =
  "trend = least-squares over the complete recorded months (the in-progress month is excluded); " +
  "each forecast month is the line extended; range = trend ± 1σ (sample std-dev of the residuals); " +
  `fewer than ${MIN_HISTORY_MONTHS} recorded months in a series reports insufficient record and projects nothing.`;

/**
 * Projects a monthly series forward from `today`. `buckets` must come from
 * `monthlyBuckets(...)` (or be null when there is no record at all).
 */
export function trendForecast(buckets: MonthBucket[] | null, today: string): TrendForecast {
  if (buckets === null) return INSUFFICIENT("No recorded entry for this series yet.", 0, 0);
  const n = buckets.length;
  const recorded = buckets.filter((bucket) => bucket.count > 0).length;
  if (n === 0) {
    return INSUFFICIENT("Only in-progress months carry records so far — there is no complete month to fit a trend against.", recorded, 0);
  }
  if (recorded < MIN_HISTORY_MONTHS) {
    return INSUFFICIENT(
      `Only ${recorded} recorded month${recorded === 1 ? "" : "s"} of history — at least ${MIN_HISTORY_MONTHS} are required before anything is projected.`,
      recorded,
      n,
    );
  }

  const sumX = ((n - 1) * n) / 2;
  const sumX2 = ((n - 1) * n * (2 * n - 1)) / 6;
  let sumY = 0;
  let sumXY = 0;
  for (let i = 0; i < n; i += 1) {
    const y = buckets[i].totalMinor;
    sumY += y;
    sumXY += i * y;
  }
  const denominator = n * sumX2 - sumX * sumX;
  const slope = denominator === 0 ? 0 : (n * sumXY - sumX * sumY) / denominator;
  const intercept = (sumY - slope * sumX) / n;
  let sumSquaredResiduals = 0;
  for (let i = 0; i < n; i += 1) {
    const residual = buckets[i].totalMinor - (intercept + slope * i);
    sumSquaredResiduals += residual * residual;
  }
  const stddev = n > 1 ? Math.sqrt(sumSquaredResiduals / (n - 1)) : 0;

  const mean = sumY / n;
  const meanAbs = Math.abs(mean);
  const slopeRounded = Math.round(slope);
  const relativeSlope = meanAbs === 0 ? Math.sign(slope) : slope / meanAbs;
  const direction = relativeSlope > 0.02 ? "rising" : relativeSlope < -0.02 ? "falling" : "flat";

  /* ---- confidence: data depth (max 50) + stability (max 50), thin pools capped ---- */
  const depth = Math.min(50, recorded * 2);
  const stability = meanAbs === 0 ? (stddev === 0 ? 50 : 0) : clamp(50 - Math.round((stddev / meanAbs) * 100), 0, 50);
  let confidence = clamp(depth + stability, 0, 100);
  if (recorded < 6 || n < 6) confidence = Math.min(confidence, 45);
  const confidenceLabel: ConfidenceLabel = confidence >= 70 ? "good" : confidence >= 45 ? "fair" : "thin";

  const currentMonth = monthKeyOf(today);
  const points: ForecastPoint[] = [];
  for (let k = 0; k < FORECAST_HORIZON_MONTHS; k += 1) {
    const x = n + k;
    const raw = intercept + slope * x;
    const rounded = Math.round(raw);
    const low = Math.max(0, Math.round(raw - stddev));
    const high = Math.round(raw + stddev);
    points.push({
      month: addMonths(currentMonth, k),
      pointMinor: rounded,
      lowMinor: low,
      highMinor: Math.max(high, low),
    });
  }

  const meanMinor = Math.round(mean);
  const residualStdDevMinor = Math.round(stddev);
  const cvLabel = meanAbs === 0 ? "n/a" : `${round1((stddev / meanAbs) * 100)}% of mean`;
  return {
    kind: "projected",
    reason: "",
    recordedMonths: recorded,
    windowMonths: n,
    meanMinor,
    slopePerMonthMinor: slopeRounded,
    residualStdDevMinor,
    direction,
    confidence,
    confidenceLabel,
    points,
    method: FORECAST_METHOD,
    inputs:
      `${recorded} recorded of ${n} complete months since ${buckets[0].month} · mean ${formatMoney(meanMinor)} per month · ` +
      `slope ${slopeRounded >= 0 ? "+" : "−"}${Math.abs(slopeRounded).toLocaleString("id-ID")} rupiah/month · ` +
      `σ ${formatMoney(residualStdDevMinor)} (${cvLabel}) · ${direction}`,
  };
}

/* ---------- year over year ---------- */

export interface YearOverYearMonth {
  /** YYYY-MM of the current-year month. */
  month: string;
  /** Same month last year, from the recorded window. Null when it is outside the record. */
  priorMinor: number | null;
  /** This year's figure for a complete month; null for months the year has not reached. */
  currentMinor: number | null;
  currentKind: "actual" | "projected" | "insufficient";
  /** The projection for the month, when it is not an actual. */
  forecast: ForecastPoint | null;
  /** Exact delta for actual months, one decimal; null otherwise. */
  yoyPct: number | null;
  /** Range of percentage-point deltas for projected months; null when not computable. */
  yoyRange: [number, number] | null;
  confidence: number | null;
  confidenceLabel: ConfidenceLabel | null;
}

export interface YearOverYear {
  year: number;
  priorYear: number;
  /** `insufficient` when there is no prior-year record and no forecast to lean on. */
  kind: "projected" | "insufficient";
  reason: string;
  months: YearOverYearMonth[];
  /** Full prior calendar year, when all twelve months are inside the recorded window. */
  priorTotalMinor: number | null;
  /** Complete months of `year` recorded so far (Jan…last complete month). */
  ytdActualMinor: number;
  ytdMonths: number;
  /** False when the window started after January, so the year-to-date misses months. */
  ytdComplete: boolean;
  /** `ytdActualMinor + Σ low` of the projected remainder; null when not projectable. */
  projectedYearLowMinor: number | null;
  projectedYearHighMinor: number | null;
  /** Range of full-year percentage-point deltas vs the prior calendar year. */
  projectedYearYoyRange: [number, number] | null;
  confidence: number | null;
  confidenceLabel: ConfidenceLabel | null;
}

const deltaPct = (current: number, prior: number): number => round1(((current - prior) / Math.abs(prior)) * 100);

/**
 * Calendar-year, same-month year-on-year comparison for `year` (defaults to the calendar
 * year of `today`). Actuals come from `buckets`; months the year has not completed come
 * from the forecast's own points, never from fresh arithmetic invented here.
 */
export function yearOverYear(buckets: MonthBucket[] | null, forecast: TrendForecast, today: string, year?: number): YearOverYear {
  const currentMonth = monthKeyOf(today);
  const targetYear = year ?? Number(currentMonth.slice(0, 4));
  const priorYear = targetYear - 1;
  const byMonth = new Map((buckets ?? []).map((bucket) => [bucket.month, bucket]));
  const windowStart = buckets && buckets.length ? buckets[0].month : null;
  const windowEnd = buckets && buckets.length ? buckets[buckets.length - 1].month : null;
  const inWindow = (month: string) => windowStart !== null && windowEnd !== null && month >= windowStart && month <= windowEnd;
  const recordedValue = (month: string) => (inWindow(month) ? byMonth.get(month)!.totalMinor : null);

  const months: YearOverYearMonth[] = [];
  let ytdActual = 0;
  let ytdMonths = 0;
  let ytdComplete = true;
  let projectedRemainderLow = 0;
  let projectedRemainderHigh = 0;
  let projectedRemainderCount = 0;
  let projectedRemainderKnown = true;

  for (let mm = 1; mm <= 12; mm += 1) {
    const currentKey = `${targetYear}-${String(mm).padStart(2, "0")}`;
    const priorKey = `${priorYear}-${String(mm).padStart(2, "0")}`;
    const priorMinor = recordedValue(priorKey);
    const isComplete = currentKey < currentMonth;

    if (isComplete) {
      const currentMinor = recordedValue(currentKey);
      if (currentMinor === null) ytdComplete = false;
      if (currentMinor !== null) {
        ytdActual += currentMinor;
        ytdMonths += 1;
      }
      months.push({
        month: currentKey,
        priorMinor,
        currentMinor,
        currentKind: "actual",
        forecast: null,
        yoyPct: currentMinor !== null && priorMinor !== null && priorMinor !== 0 ? deltaPct(currentMinor, priorMinor) : null,
        yoyRange: null,
        confidence: null,
        confidenceLabel: null,
      });
      continue;
    }

    const point = forecast.points.find((candidate) => candidate.month === currentKey) ?? null;
    const projected = point !== null && forecast.kind === "projected";
    if (projected) {
      projectedRemainderLow += point.lowMinor;
      projectedRemainderHigh += point.highMinor;
      projectedRemainderCount += 1;
    } else {
      projectedRemainderKnown = false;
    }
    months.push({
      month: currentKey,
      priorMinor,
      currentMinor: null,
      currentKind: projected ? "projected" : "insufficient",
      forecast: point,
      yoyPct: null,
      yoyRange:
        projected && point && priorMinor !== null && priorMinor !== 0
          ? [deltaPct(point.lowMinor, priorMinor), deltaPct(point.highMinor, priorMinor)]
          : null,
      confidence: projected ? forecast.confidence : null,
      confidenceLabel: projected ? forecast.confidenceLabel : null,
    });
  }

  const priorTotal = (() => {
    let total = 0;
    for (let mm = 1; mm <= 12; mm += 1) {
      const priorKey = `${priorYear}-${String(mm).padStart(2, "0")}`;
      if (!inWindow(priorKey)) return null;
      total += byMonth.get(priorKey)!.totalMinor;
    }
    return total;
  })();

  const projectedYearLowMinor = projectedRemainderKnown ? ytdActual + projectedRemainderLow : null;
  const projectedYearHighMinor = projectedRemainderKnown ? ytdActual + projectedRemainderHigh : null;
  const projectedYearYoyRange =
    projectedYearLowMinor !== null && projectedYearHighMinor !== null && priorTotal !== null && priorTotal !== 0
      ? ([deltaPct(projectedYearLowMinor, priorTotal), deltaPct(projectedYearHighMinor, priorTotal)] as [number, number])
      : null;

  const hasAnyActual = ytdMonths > 0;
  const hasProjection = projectedRemainderCount > 0 && forecast.kind === "projected";
  const kind: YearOverYear["kind"] = hasAnyActual || hasProjection ? "projected" : "insufficient";
  const reason =
    kind === "insufficient"
      ? priorTotal === null
        ? `No recorded history for ${priorYear} — there is nothing to compare against.`
        : "No recorded history for this year and no forecast could be fitted — insufficient record."
      : "";

  return {
    year: targetYear,
    priorYear,
    kind,
    reason,
    months,
    priorTotalMinor: priorTotal,
    ytdActualMinor: ytdActual,
    ytdMonths,
    ytdComplete,
    projectedYearLowMinor,
    projectedYearHighMinor,
    projectedYearYoyRange,
    confidence: hasProjection ? forecast.confidence : null,
    confidenceLabel: hasProjection ? forecast.confidenceLabel : null,
  };
}

/* ---------- the page-facing DTOs ---------- */

export interface ForecastMonthRow {
  /** YYYY-MM. */
  month: string;
  kind: "actual" | "current" | "forecast";
  /** Actual for complete months; month-to-date total for the current month; null later. */
  revenueActualMinor: number | null;
  revenueEntries: number;
  revenueLowMinor: number | null;
  revenueHighMinor: number | null;
  revenueConfidence: number | null;
  revenueConfidenceLabel: ConfidenceLabel | null;
  revenueKind: TrendForecast["kind"];
  costActualMinor: number | null;
  costEntries: number;
  costLowMinor: number | null;
  costHighMinor: number | null;
  costConfidence: number | null;
  costConfidenceLabel: ConfidenceLabel | null;
  costKind: TrendForecast["kind"];
}

export interface StreamForecast {
  stream: string;
  label: string;
  forecast: TrendForecast;
}

export interface ProjectForecast {
  projectId: number;
  revenue: TrendForecast;
  cost: TrendForecast;
  yearOverYear: YearOverYear;
  /** Every stream that carries at least one recorded row, most history first. */
  streams: StreamForecast[];
}

export interface FinanceForecast {
  today: string;
  horizonMonths: number;
  currency: "IDR";
  portfolio: {
    revenue: TrendForecast;
    cost: TrendForecast;
    yearOverYear: YearOverYear;
    /** Six complete months back, the in-progress month, then the horizon forward. */
    months: ForecastMonthRow[];
  };
  projects: ProjectForecast[];
}

export interface ForecastSourceEntry {
  projectId: number;
  amountMinor: number;
  /** The YYYY-MM-DD column on the source ledger (`recognised_on` / `incurred_on`). */
  date: string;
  stream?: string | null;
}

/**
 * Builds the full forecast for the visible scope: the portfolio aggregate, each project and
 * each recorded revenue stream. `today` is an ISO day passed in by the page — this function
 * never reads a clock. The scope is whatever the caller gives it (the page passes only the
 * projects the finance view may see), so a manager's forecast contains only their projects.
 */
export function buildFinanceForecast(input: {
  today: string;
  /** The projects the caller may see — every one appears, even with no records yet. */
  projects: { id: number }[];
  revenueEntries: ForecastSourceEntry[];
  costEntries: ForecastSourceEntry[];
}): FinanceForecast {
  const { today, projects } = input;
  const currentMonth = monthKeyOf(today);

  const portfolioRevenueBuckets = monthlyBuckets(
    input.revenueEntries.map((entry) => ({ date: entry.date, amountMinor: entry.amountMinor })),
    today,
  );
  const portfolioCostBuckets = monthlyBuckets(
    input.costEntries.map((entry) => ({ date: entry.date, amountMinor: entry.amountMinor })),
    today,
  );
  const portfolioRevenue = trendForecast(portfolioRevenueBuckets, today);
  const portfolioCost = trendForecast(portfolioCostBuckets, today);
  const portfolioYearOverYear = yearOverYear(portfolioRevenueBuckets, portfolioRevenue, today);

  /* ---- month rows: 6 back, the in-progress month, 5 forward (horizon is 6 ahead) ---- */
  const revenueByMonth = new Map((portfolioRevenueBuckets ?? []).map((bucket) => [bucket.month, bucket]));
  const costByMonth = new Map((portfolioCostBuckets ?? []).map((bucket) => [bucket.month, bucket]));
  const revenueMonthToDate = monthToDate(
    input.revenueEntries.map((entry) => ({ date: entry.date, amountMinor: entry.amountMinor })),
    today,
  );
  const costMonthToDate = monthToDate(
    input.costEntries.map((entry) => ({ date: entry.date, amountMinor: entry.amountMinor })),
    today,
  );
  const revenueWindowStart = portfolioRevenueBuckets?.[0]?.month ?? null;
  const costWindowStart = portfolioCostBuckets?.[0]?.month ?? null;
  const months: ForecastMonthRow[] = [];
  for (let offset = -6; offset < FORECAST_HORIZON_MONTHS - 1; offset += 1) {
    const month = addMonths(currentMonth, offset);
    const isCurrent = month === currentMonth;
    const isComplete = month < currentMonth;
    const revenueForecast = portfolioRevenue.points.find((point) => point.month === month) ?? null;
    const costForecast = portfolioCost.points.find((point) => point.month === month) ?? null;
    const revenueBucket = revenueByMonth.get(month) ?? null;
    const costBucket = costByMonth.get(month) ?? null;
    months.push({
      month,
      kind: isCurrent ? "current" : isComplete ? "actual" : "forecast",
      revenueActualMinor: isComplete ? (revenueWindowStart && month >= revenueWindowStart ? revenueBucket?.totalMinor ?? 0 : null) : isCurrent ? (revenueMonthToDate.count > 0 ? revenueMonthToDate.totalMinor : null) : null,
      revenueEntries: isComplete ? revenueBucket?.count ?? 0 : isCurrent ? revenueMonthToDate.count : 0,
      revenueLowMinor: revenueForecast?.lowMinor ?? null,
      revenueHighMinor: revenueForecast?.highMinor ?? null,
      revenueConfidence: revenueForecast ? portfolioRevenue.confidence : null,
      revenueConfidenceLabel: revenueForecast ? portfolioRevenue.confidenceLabel : null,
      revenueKind: portfolioRevenue.kind,
      costActualMinor: isComplete ? (costWindowStart && month >= costWindowStart ? costBucket?.totalMinor ?? 0 : null) : isCurrent ? (costMonthToDate.count > 0 ? costMonthToDate.totalMinor : null) : null,
      costEntries: isComplete ? costBucket?.count ?? 0 : isCurrent ? costMonthToDate.count : 0,
      costLowMinor: costForecast?.lowMinor ?? null,
      costHighMinor: costForecast?.highMinor ?? null,
      costConfidence: costForecast ? portfolioCost.confidence : null,
      costConfidenceLabel: costForecast ? portfolioCost.confidenceLabel : null,
      costKind: portfolioCost.kind,
    });
  }

  /* ---- per project ---- */
  const projectForecasts: ProjectForecast[] = projects.map((project) => {
    const projectRevenue = input.revenueEntries.filter((entry) => entry.projectId === project.id);
    const projectCost = input.costEntries.filter((entry) => entry.projectId === project.id);
    const projectRevenueBuckets = monthlyBuckets(projectRevenue.map((entry) => ({ date: entry.date, amountMinor: entry.amountMinor })), today);
    const projectCostBuckets = monthlyBuckets(projectCost.map((entry) => ({ date: entry.date, amountMinor: entry.amountMinor })), today);
    const revenue = trendForecast(projectRevenueBuckets, today);
    const cost = trendForecast(projectCostBuckets, today);
    const projectYearOverYear = yearOverYear(projectRevenueBuckets, revenue, today);

    const streamKeys = [...new Set(projectRevenue.map((entry) => entry.stream ?? "other"))].sort();
    const streams: StreamForecast[] = streamKeys
      .map((stream) => {
        const streamEntries = projectRevenue.filter((entry) => (entry.stream ?? "other") === stream);
        const streamBuckets = monthlyBuckets(streamEntries.map((entry) => ({ date: entry.date, amountMinor: entry.amountMinor })), today);
        return { stream, label: REVENUE_STREAM_LABEL[stream as RevenueStream] ?? stream, forecast: trendForecast(streamBuckets, today) };
      })
      .sort((a, b) => b.forecast.recordedMonths - a.forecast.recordedMonths || a.stream.localeCompare(b.stream));

    return { projectId: project.id, revenue, cost, yearOverYear: projectYearOverYear, streams };
  });

  return {
    today,
    horizonMonths: FORECAST_HORIZON_MONTHS,
    currency: "IDR",
    portfolio: { revenue: portfolioRevenue, cost: portfolioCost, yearOverYear: portfolioYearOverYear, months },
    projects: projectForecasts,
  };
}

/** `+12.5%` / `−3.0%` — one decimal, always signed. Used for YoY cells. */
export function formatSignedPct(value: number): string {
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${Math.abs(value).toFixed(1)}%`;
}
