"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert, Coins, Info, Lock, Plus, Receipt, ShieldCheck, TrendingUp } from "lucide-react";
import { addFinanceEntry, addRevenueEntry, saveProjectBudget, setFinanceView } from "@/app/actions";
import { Chip, PageHeader, Progress } from "@/components/ui";
import {
  FINANCE_VIEWS,
  FINANCE_VIEW_DESCRIPTION,
  FINANCE_VIEW_LABEL,
  burnWidth,
  formatMoney,
  formatMoneyCompact,
  formatPercent,
} from "@/lib/finance";
import { formatSignedPct, type FinanceForecast, type YearOverYearMonth } from "@/lib/forecast";
import { FINANCE_CATEGORIES, FINANCE_CATEGORY_LABEL, REVENUE_STREAMS, REVENUE_STREAM_LABEL, type FinanceEntryDTO, type FinanceProjectLineDTO, type FinanceTotalsDTO, type FinanceView, type ProjectBudgetDTO, type RevenueEntryDTO } from "@/lib/types";

interface ProjectOption {
  id: number;
  code: string;
  name: string;
}

const today = () => new Date().toISOString().slice(0, 10);

/** `2026-11` → `Nov 2026`. UTC so SSR and hydration agree on the label. */
const monthLabel = (month: string) =>
  new Date(`${month}-02T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

/** Every forecast figure carries this tag — it is never a recorded amount. */
function ForecastTag() {
  return (
    <span className="ml-1 inline-flex translate-y-[-1px] items-center rounded-full border border-lake-300 bg-lake-50 px-1.5 py-0.5 align-middle text-[9px] font-bold uppercase tracking-wider text-lake-800">
      Forecast
    </span>
  );
}

function Confidence({ value, label }: { value: number; label: "thin" | "fair" | "good" }) {
  const tone = label === "good" ? "text-mint-800" : label === "fair" ? "text-lake-800" : "text-clay-800";
  return (
    <span className={`font-mono text-[10px] font-semibold whitespace-nowrap tabular-nums ${tone}`} title="0–100, drops with thin or volatile history">
      {value}% · {label}
    </span>
  );
}

/** The only shape a forecast money figure is ever shown in. */
function ForecastRange({ lowMinor, highMinor, compact = false }: { lowMinor: number; highMinor: number; compact?: boolean }) {
  const format = compact ? formatMoneyCompact : formatMoney;
  return (
    <span className="whitespace-nowrap font-mono tabular-nums">
      {format(lowMinor)} – {format(highMinor)}
    </span>
  );
}


/** One figure, shared by the tile and per-project tables. */
function ForecastCell({ trend }: { trend: import("@/lib/forecast").TrendForecast }) {
  if (trend.kind !== "projected" || !trend.points[0]) {
    return <span className="text-[10px] leading-snug text-clay-800" title={trend.reason}>insufficient record</span>;
  }
  return (
    <>
      <ForecastRange lowMinor={trend.points[0].lowMinor} highMinor={trend.points[0].highMinor} compact />
      <span className="mt-0.5 block"><Confidence value={trend.confidence} label={trend.confidenceLabel} /></span>
    </>
  );
}

function YoYDelta({ month }: { month: YearOverYearMonth }) {
  if (month.currentKind === "actual") {
    return month.yoyPct === null ? (
      <span className="text-ink-3">—</span>
    ) : (
      <span className="font-mono tabular-nums">{formatSignedPct(month.yoyPct)}</span>
    );
  }
  if (month.yoyRange) {
    return (
      <span className="whitespace-nowrap font-mono tabular-nums">
        {formatSignedPct(month.yoyRange[0])} … {formatSignedPct(month.yoyRange[1])}
      </span>
    );
  }
  return <span className="text-[11px] text-clay-800">insufficient record</span>;
}

function Kpi({ label, value, hint, tone = "text-ink" }: { label: string; value: string; hint: string; tone?: string }) {
  return (
    <div className="card flex flex-col p-4">
      <p className="text-[12px] font-medium text-ink-2">{label}</p>
      <p className={`mt-1 font-display text-2xl leading-none font-bold tabular-nums ${tone}`}>{value}</p>
      <p className="mt-auto pt-2 text-[11px] leading-snug text-ink-3">{hint}</p>
    </div>
  );
}

function Variance({ line }: { line: FinanceProjectLineDTO }) {
  if (!line.hasBudget) return <span className="text-[11px] text-ink-3">No budget</span>;
  const over = line.varianceMinor < 0;
  return (
    <span className={`font-mono text-[12px] font-semibold tabular-nums ${over ? "text-clay-800" : "text-mint-800"}`}>
      {over ? "" : "+"}
      {formatMoney(line.varianceMinor)}
    </span>
  );
}

export function FinanceConsole({
  view,
  canWrite,
  scope,
  projects,
  budgets,
  lines,
  totals,
  entries,
  actingName,
  revenueEntries,
  forecast,
  canWriteRevenue,
}: {
  view: FinanceView;
  canWrite: boolean;
  scope: "full" | "own";
  projects: ProjectOption[];
  budgets: ProjectBudgetDTO[];
  lines: FinanceProjectLineDTO[];
  totals: FinanceTotalsDTO;
  entries: FinanceEntryDTO[];
  actingName: string;
  revenueEntries: RevenueEntryDTO[];
  forecast: FinanceForecast;
  canWriteRevenue: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const budgetByProject = useMemo(() => new Map(budgets.map((budget) => [budget.projectId, budget])), [budgets]);
  const [budgetProject, setBudgetProject] = useState<number>(projects[0]?.id ?? 0);
  const currentBudget = budgetByProject.get(budgetProject);
  const [budgetValue, setBudgetValue] = useState<string>(currentBudget ? String(currentBudget.budgetMinor) : "");
  const [rateValue, setRateValue] = useState<string>(currentBudget ? String(currentBudget.ratePerPointMinor) : "");
  const [budgetNote, setBudgetNote] = useState<string>(currentBudget?.note ?? "");
  const [budgetFields, setBudgetFields] = useState<Record<string, string>>({});

  const [entryProject, setEntryProject] = useState<number>(projects[0]?.id ?? 0);
  const [entryCategory, setEntryCategory] = useState<string>("licences");
  const [entryDescription, setEntryDescription] = useState<string>("");
  const [entryAmount, setEntryAmount] = useState<string>("");
  const [entryDate, setEntryDate] = useState<string>(today());
  const [entryFields, setEntryFields] = useState<Record<string, string>>({});

  const [revenueProject, setRevenueProject] = useState<number>(projects[0]?.id ?? 0);
  const [revenueStream, setRevenueStream] = useState<string>("licences");
  const [revenueDescription, setRevenueDescription] = useState<string>("");
  const [revenueAmount, setRevenueAmount] = useState<string>("");
  const [revenueDate, setRevenueDate] = useState<string>(today());
  const [revenueFields, setRevenueFields] = useState<Record<string, string>>({});

  function pickBudgetProject(id: number) {
    setBudgetProject(id);
    const budget = budgetByProject.get(id);
    setBudgetValue(budget ? String(budget.budgetMinor) : "");
    setRateValue(budget ? String(budget.ratePerPointMinor) : "");
    setBudgetNote(budget?.note ?? "");
    setBudgetFields({});
  }

  async function switchView(next: FinanceView) {
    if (busy || next === view) return;
    setBusy(true);
    setFlash(null);
    try {
      const result = await setFinanceView(next);
      if (result.ok) router.refresh();
      else setFlash({ tone: "error", text: result.error });
    } catch {
      setFlash({ tone: "error", text: "The finance view could not be switched. Please try again." });
    } finally {
      setBusy(false);
    }
  }

  async function submitBudget() {
    if (busy || !canWrite) return;
    setBusy(true);
    setFlash(null);
    setBudgetFields({});
    try {
      const result = await saveProjectBudget({
        projectId: budgetProject,
        budgetMinor: budgetValue,
        ratePerPointMinor: rateValue,
        note: budgetNote,
      });
      if (result.ok) {
        setFlash({ tone: "ok", text: "Budget saved. It is part of every figure on this page from now on." });
        router.refresh();
      } else {
        setBudgetFields(result.fields ?? {});
        setFlash({ tone: "error", text: result.error });
      }
    } catch {
      setFlash({ tone: "error", text: "The budget could not be saved. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  async function submitEntry() {
    if (busy || !canWrite) return;
    setBusy(true);
    setFlash(null);
    setEntryFields({});
    try {
      const result = await addFinanceEntry({
        projectId: entryProject,
        category: entryCategory,
        description: entryDescription,
        amountMinor: entryAmount,
        incurredOn: entryDate,
      });
      if (result.ok) {
        setEntryDescription("");
        setEntryAmount("");
        setFlash({ tone: "ok", text: "Cost recorded. The ledger is append-only; corrections are adjustment rows." });
        router.refresh();
      } else {
        setEntryFields(result.fields ?? {});
        setFlash({ tone: "error", text: result.error });
      }
    } catch {
      setFlash({ tone: "error", text: "The cost could not be recorded. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  async function submitRevenue() {
    if (busy || !canWriteRevenue) return;
    setBusy(true);
    setFlash(null);
    setRevenueFields({});
    try {
      const result = await addRevenueEntry({
        projectId: revenueProject,
        stream: revenueStream,
        description: revenueDescription,
        amountMinor: revenueAmount,
        recognisedOn: revenueDate,
      });
      if (result.ok) {
        setRevenueDescription("");
        setRevenueAmount("");
        setFlash({ tone: "ok", text: "Revenue recorded. The ledger is append-only; corrections are adjustment rows." });
        router.refresh();
      } else {
        setRevenueFields(result.fields ?? {});
        setFlash({ tone: "error", text: result.error });
      }
    } catch {
      setFlash({ tone: "error", text: "The revenue could not be recorded. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1240px] px-4 py-8 sm:px-8 lg:py-12">
      <PageHeader eyebrow={`Finance · ${FINANCE_VIEW_LABEL[view]}`} title="Budgets, ledger and the cost of delivery">
        {scope === "full"
          ? "Approved budgets, the append-only cost and revenue ledgers, the labour cost of delivered points — and a forecast computed from the recorded history, always shown as a range with its confidence."
          : "Your projects only: the budget set for each one, what has been spent, what is left — and its forecast, read-only. The portfolio rollup stays with the C-suite."}
      </PageHeader>

      <div className="mt-4 flex flex-wrap items-center gap-2 text-[12px] text-ink-2">
        <Chip tone={scope === "full" ? "lake" : "neutral"} dot>
          Viewing as {FINANCE_VIEW_LABEL[view]} · {actingName}
        </Chip>
        <Chip tone="mint">{formatMoney(totals.budgetMinor || 0)} budgeted</Chip>
        <Chip tone={totals.varianceMinor < 0 ? "clay" : "neutral"}>
          {totals.varianceMinor < 0 ? "Over" : "Under"} by {formatMoneyCompact(Math.abs(totals.varianceMinor))}
        </Chip>
        <span className="ml-auto text-[11px] text-ink-3">{FINANCE_VIEW_DESCRIPTION[view]}</span>
      </div>

      <div role="tablist" aria-label="Finance view" className="mt-3 flex flex-wrap gap-1.5">
        {FINANCE_VIEWS.map((entry) => (
          <button
            key={entry}
            type="button"
            role="tab"
            aria-selected={entry === view}
            disabled={busy}
            onClick={() => void switchView(entry)}
            className={`rounded-full px-3 py-1.5 text-[12px] font-semibold transition-colors ${
              entry === view ? "bg-ink text-on-ink" : "bg-paper text-ink-2 ring-1 ring-line ring-inset hover:text-ink"
            }`}
          >
            {FINANCE_VIEW_LABEL[entry]}
          </button>
        ))}
      </div>

      {flash && (
        <p
          role={flash.tone === "error" ? "alert" : "status"}
          className={`mt-3 rounded-xl border px-3 py-2 text-[12px] ${
            flash.tone === "error" ? "border-clay-300 bg-clay-100 text-clay-800" : "border-mint-300 bg-mint-50 text-mint-800"
          }`}
        >
          {flash.text}
        </p>
      )}

      {scope === "full" ? (
        <section aria-label="Portfolio money" className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Kpi
            label="Budget"
            value={formatMoneyCompact(totals.budgetMinor)}
            hint={`${lines.length} live ${lines.length === 1 ? "project" : "projects"} · ${totals.withoutBudget} without a budget`}
          />
          <Kpi
            label="Spent to date"
            value={formatMoneyCompact(totals.actualSpentMinor)}
            hint={`${formatMoneyCompact(totals.labourSpentMinor)} labour · ${formatMoneyCompact(totals.ledgerSpentMinor)} ledger`}
            tone={totals.varianceMinor < 0 ? "text-clay-800" : "text-ink"}
          />
          <Kpi
            label="Committed ahead"
            value={formatMoneyCompact(totals.committedSpendMinor)}
            hint="Labour cost of points still open in the live sprints"
          />
          <Kpi
            label="Variance"
            value={`${totals.varianceMinor < 0 ? "−" : "+"}${formatMoneyCompact(Math.abs(totals.varianceMinor))}`}
            hint={totals.overBudget ? `${totals.overBudget} over budget` : "Nothing is over budget"}
            tone={totals.varianceMinor < 0 ? "text-clay-800" : "text-mint-800"}
          />
          <Kpi
            label="Burn"
            value={totals.budgetMinor ? formatPercent(totals.actualSpentMinor / totals.budgetMinor) : "—"}
            hint={`${totals.deliveredPoints} recorded points delivered`}
          />
        </section>
      ) : (
        <section aria-label="Your project money" className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi label="Budget" value={formatMoneyCompact(totals.budgetMinor)} hint={`${lines.length} of your projects`} />
          <Kpi label="Spent to date" value={formatMoneyCompact(totals.actualSpentMinor)} hint="Labour plus ledger" />
          <Kpi
            label="Variance"
            value={`${totals.varianceMinor < 0 ? "−" : "+"}${formatMoneyCompact(Math.abs(totals.varianceMinor))}`}
            hint="Against the approved budget"
            tone={totals.varianceMinor < 0 ? "text-clay-800" : "text-mint-800"}
          />
          <Kpi label="Burn" value={totals.budgetMinor ? formatPercent(totals.actualSpentMinor / totals.budgetMinor) : "—"} hint="Spend over budget" />
        </section>
      )}

      <section className="card mt-4 p-4" aria-labelledby="forecast-section">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="forecast-section" className="flex items-center gap-1.5 font-display text-[15px] font-bold">
            <TrendingUp size={15} className="text-lake-500" aria-hidden="true" /> Forecast — computed from the records, never invented
          </h2>
          <span className="text-[11px] text-ink-3">Trend of complete recorded months · band = trend ± 1σ · as of {forecast.today}</span>
        </div>
        <p className="mt-1 max-w-3xl text-[12px] leading-relaxed text-ink-2">
          Everything in this section is a <strong>forecast</strong>: derived by{" "}
          <code className="font-mono">src/lib/forecast.ts</code> from the recorded revenue and cost ledgers, always shown as a range with its
          confidence, and never mixed with recorded amounts. A series with fewer than three recorded months reports{" "}
          <em>insufficient record</em> and projects nothing; the in-progress month is shown month-to-date and is excluded from the trend.
        </p>

        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-3">
          {(() => {
            const rev = forecast.portfolio.revenue;
            const cost = forecast.portfolio.cost;
            const yoy = forecast.portfolio.yearOverYear;
            const nextMonthLabel = monthLabel(rev.points[0]?.month ?? forecast.today.slice(0, 7));
            return (
              <>
                <div className="card flex flex-col p-4">
                  <p className="text-[12px] font-medium text-ink-2">Revenue — {nextMonthLabel}<ForecastTag /></p>
                  {rev.kind === "projected" && rev.points[0] ? (
                    <>
                      <p className="mt-1 font-display text-xl leading-tight font-bold tabular-nums">
                        <ForecastRange compact lowMinor={rev.points[0].lowMinor} highMinor={rev.points[0].highMinor} />
                      </p>
                      <p className="mt-1.5 text-[11px] leading-snug text-ink-2">
                        <Confidence value={rev.confidence} label={rev.confidenceLabel} /> · {rev.direction} · {rev.recordedMonths}/{rev.windowMonths} months recorded
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="mt-1 font-display text-xl leading-tight font-bold">Insufficient record</p>
                      <p className="mt-1.5 text-[11px] leading-snug text-ink-3">{rev.reason}</p>
                    </>
                  )}
                </div>
                <div className="card flex flex-col p-4">
                  <p className="text-[12px] font-medium text-ink-2">Cost — {nextMonthLabel}<ForecastTag /></p>
                  {cost.kind === "projected" && cost.points[0] ? (
                    <>
                      <p className="mt-1 font-display text-xl leading-tight font-bold tabular-nums">
                        <ForecastRange compact lowMinor={cost.points[0].lowMinor} highMinor={cost.points[0].highMinor} />
                      </p>
                      <p className="mt-1.5 text-[11px] leading-snug text-ink-2">
                        <Confidence value={cost.confidence} label={cost.confidenceLabel} /> · {cost.direction} · {cost.recordedMonths}/{cost.windowMonths} months recorded
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="mt-1 font-display text-xl leading-tight font-bold">Insufficient record</p>
                      <p className="mt-1.5 text-[11px] leading-snug text-ink-3">{cost.reason}</p>
                    </>
                  )}
                </div>
                <div className="card col-span-2 flex flex-col p-4 lg:col-span-1">
                  <p className="text-[12px] font-medium text-ink-2">YoY {yoy.year} vs {yoy.priorYear} (projected)<ForecastTag /></p>
                  {yoy.projectedYearYoyRange ? (
                    <>
                      <p className="mt-1 font-display text-xl leading-tight font-bold tabular-nums">
                        {formatSignedPct(yoy.projectedYearYoyRange[0])} … {formatSignedPct(yoy.projectedYearYoyRange[1])}
                      </p>
                      <p className="mt-1.5 text-[11px] leading-snug text-ink-2">
                        Projected full year ({formatMoneyCompact(yoy.projectedYearLowMinor ?? 0)} – {formatMoneyCompact(yoy.projectedYearHighMinor ?? 0)}) vs {yoy.priorYear} actual ({yoy.priorTotalMinor !== null ? formatMoneyCompact(yoy.priorTotalMinor) : "no complete year on record"})
                        {yoy.confidence !== null && <> · <Confidence value={yoy.confidence} label={yoy.confidenceLabel ?? "thin"} /></>}
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="mt-1 font-display text-xl leading-tight font-bold">Insufficient record</p>
                      <p className="mt-1.5 text-[11px] leading-snug text-ink-3">{yoy.reason}</p>
                    </>
                  )}
                </div>
              </>
            );
          })()}
        </div>
        <div className="mt-2 space-y-0.5 text-[11px] leading-snug text-ink-3">
          <p><Info size={11} className="mr-1 inline align-[-1px]" aria-hidden="true" />Revenue inputs — {forecast.portfolio.revenue.inputs || forecast.portfolio.revenue.reason}</p>
          <p><Info size={11} className="mr-1 inline align-[-1px]" aria-hidden="true" />Cost inputs — {forecast.portfolio.cost.inputs || forecast.portfolio.cost.reason}</p>
        </div>

        <div className="mt-4 grid gap-4 xl:grid-cols-2">
          <div>
            <h3 className="text-[12px] font-semibold text-ink-2">Recorded vs forecast, month by month</h3>
            <div className="mt-1.5 overflow-x-auto">
              <table className="w-full min-w-[440px] border-collapse text-left text-[11px]">
                <thead>
                  <tr className="text-[9px] uppercase tracking-wide text-ink-3">
                    <th scope="col" className="py-1 pr-2 font-semibold">Month</th>
                    <th scope="col" className="py-1 pr-2 text-right font-semibold">Rev. actual</th>
                    <th scope="col" className="py-1 pr-2 text-right font-semibold">Rev. forecast</th>
                    <th scope="col" className="py-1 pr-2 text-right font-semibold">Cost actual</th>
                    <th scope="col" className="py-1 text-right font-semibold">Cost forecast</th>
                  </tr>
                </thead>
                <tbody>
                  {forecast.portfolio.months.map((row) => (
                    <tr key={row.month} className="border-t border-line align-middle">
                      <td className="py-1 pr-2 whitespace-nowrap font-medium">
                        {monthLabel(row.month)}
                        {row.kind === "current" && <Chip tone="plum">to date</Chip>}
                      </td>
                      <td className="py-1 pr-2 text-right font-mono tabular-nums">{row.revenueActualMinor === null ? "—" : formatMoney(row.revenueActualMinor)}</td>
                      <td className="py-1 pr-2 text-right">
                        {row.revenueLowMinor !== null ? (
                          <>
                            <ForecastRange compact lowMinor={row.revenueLowMinor} highMinor={row.revenueHighMinor ?? row.revenueLowMinor} />
                            <span className="block"><Confidence value={row.revenueConfidence ?? 0} label={row.revenueConfidenceLabel ?? "thin"} /></span>
                          </>
                        ) : row.revenueKind === "insufficient" ? (
                          <span className="text-[10px] text-clay-800">insufficient record</span>
                        ) : "—"}
                      </td>
                      <td className="py-1 pr-2 text-right font-mono tabular-nums">{row.costActualMinor === null ? "—" : formatMoney(row.costActualMinor)}</td>
                      <td className="py-1 text-right">
                        {row.costLowMinor !== null ? (
                          <>
                            <ForecastRange compact lowMinor={row.costLowMinor} highMinor={row.costHighMinor ?? row.costLowMinor} />
                            <span className="block"><Confidence value={row.costConfidence ?? 0} label={row.costConfidenceLabel ?? "thin"} /></span>
                          </>
                        ) : row.costKind === "insufficient" ? (
                          <span className="text-[10px] text-clay-800">insufficient record</span>
                        ) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-1 text-[10px] leading-snug text-ink-3">Recorded cells are sums of stored ledger rows. Forecast cells carry the ±1σ band and confidence; nothing in a forecast column is an actual.</p>
          </div>

          <div>
            <h3 className="text-[12px] font-semibold text-ink-2">Year over year — {forecast.portfolio.yearOverYear.year} vs {forecast.portfolio.yearOverYear.priorYear} (calendar, same month)</h3>
            <div className="mt-1.5 overflow-x-auto">
              <table className="w-full min-w-[360px] border-collapse text-left text-[11px]">
                <thead>
                  <tr className="text-[9px] uppercase tracking-wide text-ink-3">
                    <th scope="col" className="py-1 pr-2 font-semibold">Month</th>
                    <th scope="col" className="py-1 pr-2 text-right font-semibold">{forecast.portfolio.yearOverYear.priorYear} actual</th>
                    <th scope="col" className="py-1 pr-2 text-right font-semibold">{forecast.portfolio.yearOverYear.year}</th>
                    <th scope="col" className="py-1 text-right font-semibold">Δ vs {forecast.portfolio.yearOverYear.priorYear}</th>
                  </tr>
                </thead>
                <tbody>
                  {forecast.portfolio.yearOverYear.months.map((month) => (
                    <tr key={month.month} className="border-t border-line align-middle">
                      <td className="py-1 pr-2 whitespace-nowrap font-medium">{monthLabel(month.month)}</td>
                      <td className="py-1 pr-2 text-right font-mono tabular-nums">{month.priorMinor === null ? "no record" : formatMoney(month.priorMinor)}</td>
                      <td className="py-1 pr-2 text-right">
                        {month.currentKind === "actual" ? (
                          month.currentMinor === null ? "—" : <span className="font-mono tabular-nums">{formatMoney(month.currentMinor)}</span>
                        ) : month.forecast ? (
                          <>
                            <ForecastRange compact lowMinor={month.forecast.lowMinor} highMinor={month.forecast.highMinor} />
                            <ForecastTag />
                          </>
                        ) : (
                          <span className="text-[10px] text-clay-800">insufficient record</span>
                        )}
                      </td>
                      <td className="py-1 text-right"><YoYDelta month={month} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="mt-2 space-y-1 border-t border-line pt-2 text-[11px]">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <dt className="text-ink-3">{forecast.portfolio.yearOverYear.priorYear} full year — actual</dt>
                <dd className="font-mono tabular-nums">{forecast.portfolio.yearOverYear.priorTotalMinor === null ? "no complete prior year on record" : formatMoney(forecast.portfolio.yearOverYear.priorTotalMinor)}</dd>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <dt className="text-ink-3">{forecast.portfolio.yearOverYear.year} recorded to date ({forecast.portfolio.yearOverYear.ytdMonths} complete months{forecast.portfolio.yearOverYear.ytdComplete ? "" : "; window starts after January"})</dt>
                <dd className="font-mono tabular-nums">{formatMoney(forecast.portfolio.yearOverYear.ytdActualMinor)}</dd>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <dt className="text-ink-3">{forecast.portfolio.yearOverYear.year} projected full year<ForecastTag /></dt>
                <dd className="font-mono tabular-nums">
                  {forecast.portfolio.yearOverYear.projectedYearLowMinor !== null && forecast.portfolio.yearOverYear.projectedYearHighMinor !== null ? (
                    <>
                      <ForecastRange compact lowMinor={forecast.portfolio.yearOverYear.projectedYearLowMinor} highMinor={forecast.portfolio.yearOverYear.projectedYearHighMinor} />
                      {forecast.portfolio.yearOverYear.confidence !== null && (
                        <span className="ml-1"><Confidence value={forecast.portfolio.yearOverYear.confidence} label={forecast.portfolio.yearOverYear.confidenceLabel ?? "thin"} /></span>
                      )}
                    </>
                  ) : (
                    <span className="text-[10px] text-clay-800">insufficient record</span>
                  )}
                </dd>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <dt className="text-ink-3">Projected YoY, full year (range)<ForecastTag /></dt>
                <dd className="font-mono tabular-nums">
                  {forecast.portfolio.yearOverYear.projectedYearYoyRange
                    ? `${formatSignedPct(forecast.portfolio.yearOverYear.projectedYearYoyRange[0])} … ${formatSignedPct(forecast.portfolio.yearOverYear.projectedYearYoyRange[1])}`
                    : "—"}
                </dd>
              </div>
            </dl>
            <p className="mt-1.5 text-[10px] leading-snug text-ink-3">
              Months already recorded compare actual vs actual. Months the year has not reached compare the {forecast.portfolio.yearOverYear.year} forecast
              against {forecast.portfolio.yearOverYear.priorYear} actuals, shown as a range of percentage-point deltas — never as one number. The projected
              full year is the recorded months plus the projected remainder.
            </p>
          </div>
        </div>

        <div className="mt-4">
          <h3 className="text-[12px] font-semibold text-ink-2">Per project{scope === "own" ? " — your projects" : ""}</h3>
          <div className="mt-1.5 overflow-x-auto">
            <table className="w-full min-w-[880px] border-collapse text-left text-[11px]">
              <thead>
                <tr className="text-[9px] uppercase tracking-wide text-ink-3">
                  <th scope="col" className="py-1 pr-2 font-semibold">Project</th>
                  <th scope="col" className="py-1 pr-2 text-right font-semibold">Revenue forecast<ForecastTag /></th>
                  <th scope="col" className="py-1 pr-2 text-right font-semibold">Cost forecast<ForecastTag /></th>
                  <th scope="col" className="py-1 pr-2 text-right font-semibold">YoY {forecast.portfolio.yearOverYear.year}<ForecastTag /></th>
                  <th scope="col" className="py-1 font-semibold">Streams</th>
                </tr>
              </thead>
              <tbody>
                {forecast.projects.map((projectForecast) => {
                  const meta = projects.find((entry) => entry.id === projectForecast.projectId);
                  const yoyRange = projectForecast.yearOverYear.projectedYearYoyRange;
                  return (
                    <tr key={projectForecast.projectId} className="border-t border-line align-top">
                      <td className="py-1.5 pr-2">
                        <span className="font-mono text-[10px] font-semibold text-ink-2">{meta?.code ?? `#${projectForecast.projectId}`}</span>
                        <span className="ml-1 font-semibold">{meta?.name ?? "Project"}</span>
                        <span className="mt-0.5 block text-[9px] text-ink-3">
                          {projectForecast.revenue.recordedMonths} recorded revenue months · {projectForecast.cost.recordedMonths} cost months
                        </span>
                      </td>
                      <td className="py-1.5 pr-2 text-right"><ForecastCell trend={projectForecast.revenue} /></td>
                      <td className="py-1.5 pr-2 text-right"><ForecastCell trend={projectForecast.cost} /></td>
                      <td className="py-1.5 pr-2 text-right">
                        {yoyRange ? (
                          <span className="whitespace-nowrap font-mono tabular-nums">
                            {formatSignedPct(yoyRange[0])} … {formatSignedPct(yoyRange[1])}
                          </span>
                        ) : (
                          <span className="text-[10px] leading-snug text-clay-800">insufficient record</span>
                        )}
                      </td>
                      <td className="py-1.5">
                        <span className="flex flex-wrap gap-1">
                          {projectForecast.streams.map((stream) =>
                            stream.forecast.kind === "projected" ? (
                              <span
                                key={stream.stream}
                                className="inline-flex items-center gap-1 rounded-full bg-lake-50 px-2 py-0.5 text-[9px] font-semibold text-lake-800"
                                title={`${stream.forecast.recordedMonths} recorded months · σ ${formatMoneyCompact(stream.forecast.residualStdDevMinor)} · ${stream.forecast.direction}`}
                              >
                                {stream.label} · {stream.forecast.confidence}%
                              </span>
                            ) : (
                              <span
                                key={stream.stream}
                                className="inline-flex items-center gap-1 rounded-full border border-dashed border-clay-300 px-2 py-0.5 text-[9px] font-semibold text-clay-800"
                                title={stream.forecast.reason}
                              >
                                {stream.label} · insufficient ({stream.forecast.recordedMonths} mo)
                              </span>
                            ),
                          )}
                          {projectForecast.streams.length === 0 && <span className="text-[10px] text-ink-3">no revenue recorded</span>}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-1 text-[10px] leading-snug text-ink-3">
            The first forecast column is the in-progress month. A stream needs three recorded months before it is projected; below that the chip says{" "}
            <em>insufficient record</em> instead of inventing a number.
          </p>
        </div>
      </section>

      <section className="card mt-4 overflow-hidden" aria-label="Project budgets">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] border-collapse text-left text-[12px]">
            <thead>
              <tr className="bg-paper text-[10px] tracking-wide uppercase text-ink-3">
                <th scope="col" className="px-3 py-2 font-semibold">Project</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">Budget</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">Labour</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">Ledger</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">Spent</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">Committed</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">Variance</th>
                <th scope="col" className="px-3 py-2 font-semibold">Burn</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">Cost / point</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.projectId} className="border-t border-line align-top">
                  <td className="px-3 py-2">
                    <span className="font-mono text-[11px] font-semibold text-ink-2">{line.code}</span>
                    <span className="ml-1.5 font-semibold">{line.name}</span>
                    <span className="mt-0.5 block text-[10px] text-ink-3">
                      Lead {line.leadName} · {line.progress}% delivered
                      {line.noSprintRecord ? " · no sprint recorded" : ` · ${line.deliveredPoints} pts delivered`}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{line.hasBudget ? formatMoney(line.budgetMinor) : "—"}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{formatMoney(line.labourSpentMinor)}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{formatMoney(line.ledgerSpentMinor)}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{formatMoney(line.actualSpentMinor)}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums text-ink-3">{formatMoney(line.committedSpendMinor)}</td>
                  <td className="px-3 py-2 text-right">
                    <Variance line={line} />
                  </td>
                  <td className="px-3 py-2">
                    {line.hasBudget ? (
                      <span className="flex items-center gap-2">
                        <span className="w-16">
                          <Progress value={burnWidth(line)} label={`${line.code} burn`} />
                        </span>
                        <span className="font-mono text-[11px] tabular-nums">{line.burnPct}%</span>
                      </span>
                    ) : (
                      <span className="text-[11px] text-ink-3">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">
                    {line.costPerPointMinor === null ? (
                      <span className="text-[11px] text-ink-3">no delivery yet</span>
                    ) : (
                      formatMoney(line.costPerPointMinor)
                    )}
                  </td>
                </tr>
              ))}
              {lines.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-3 py-8 text-center text-ink-3">
                    No project is visible in this view. Switch to the C-suite view or staff a project.
                  </td>
                </tr>
              )}
            </tbody>
            {scope === "full" && lines.length > 0 && (
              <tfoot>
                <tr className="border-t-2 border-line bg-paper text-[12px] font-semibold">
                  <td className="px-3 py-2">Portfolio</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{formatMoney(totals.budgetMinor)}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{formatMoney(totals.labourSpentMinor)}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{formatMoney(totals.ledgerSpentMinor)}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{formatMoney(totals.actualSpentMinor)}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{formatMoney(totals.committedSpendMinor)}</td>
                  <td className={`px-3 py-2 text-right font-mono tabular-nums ${totals.varianceMinor < 0 ? "text-clay-800" : "text-mint-800"}`}>
                    {formatMoney(totals.varianceMinor)}
                  </td>
                  <td className="px-3 py-2 font-mono tabular-nums">{totals.budgetMinor ? formatPercent(totals.actualSpentMinor / totals.budgetMinor) : "—"}</td>
                  <td className="px-3 py-2" />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <section className="card p-4" aria-labelledby="budget-form">
          <h2 id="budget-form" className="flex items-center gap-1.5 font-display text-[15px] font-bold">
            <Coins size={15} className="text-mint-700" aria-hidden="true" /> Approved budget and labour rate
          </h2>
          <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
            The budget is what the project may spend. The rate prices one delivered story point, so labour cost follows the
            recorded sprints instead of being typed in.
          </p>

          {!canWrite && (
            <p className="mt-2 flex items-start gap-1.5 rounded-lg border border-line bg-paper px-2.5 py-2 text-[11px] leading-relaxed text-ink-3">
              <Lock size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
              Only the CEO, CFO and CTO finance views expose budget or ledger writes. Those role views are simulation controls, not human identity; staff sessions are required in normal mode.
            </p>
          )}

          <form
            className="mt-3 space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void submitBudget();
            }}
          >
            <div>
              <label htmlFor="finance-budget-project" className="label">
                Project
              </label>
              <select
                id="finance-budget-project"
                className="field"
                value={budgetProject}
                onChange={(event) => pickBudgetProject(Number(event.target.value))}
                disabled={!canWrite}
              >
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.code} — {project.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="finance-budget-amount" className="label">
                  Budget (IDR)
                </label>
                <input
                  id="finance-budget-amount"
                  className="field font-mono"
                  inputMode="numeric"
                  value={budgetValue}
                  onChange={(event) => setBudgetValue(event.target.value)}
                  placeholder="250000000"
                  disabled={!canWrite}
                  aria-invalid={Boolean(budgetFields.budgetMinor)}
                  aria-describedby={budgetFields.budgetMinor ? "finance-budget-amount-err" : undefined}
                />
                {budgetFields.budgetMinor && (
                  <p id="finance-budget-amount-err" className="error-text">
                    {budgetFields.budgetMinor}
                  </p>
                )}
              </div>
              <div>
                <label htmlFor="finance-budget-rate" className="label">
                  Cost per point (IDR)
                </label>
                <input
                  id="finance-budget-rate"
                  className="field font-mono"
                  inputMode="numeric"
                  value={rateValue}
                  onChange={(event) => setRateValue(event.target.value)}
                  placeholder="750000"
                  disabled={!canWrite}
                  aria-invalid={Boolean(budgetFields.ratePerPointMinor)}
                  aria-describedby={budgetFields.ratePerPointMinor ? "finance-budget-rate-err" : "finance-budget-rate-hint"}
                />
                {budgetFields.ratePerPointMinor ? (
                  <p id="finance-budget-rate-err" className="error-text">
                    {budgetFields.ratePerPointMinor}
                  </p>
                ) : (
                  <p id="finance-budget-rate-hint" className="mt-1 text-[11px] text-ink-3">
                    {currentBudget ? `Saved ${currentBudget.updatedAt?.slice(0, 10)} by ${currentBudget.updatedByName}.` : "No rate set yet."}
                  </p>
                )}
              </div>
            </div>
            <div>
              <label htmlFor="finance-budget-note" className="label">
                Note <span className="font-normal text-ink-3">· optional</span>
              </label>
              <input
                id="finance-budget-note"
                className="field"
                maxLength={240}
                value={budgetNote}
                onChange={(event) => setBudgetNote(event.target.value)}
                placeholder="Approved in the Q4 plan"
                disabled={!canWrite}
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy || !canWrite || !budgetProject}>
              <ShieldCheck size={15} aria-hidden="true" /> Save budget
            </button>
          </form>
        </section>

        <section className="card p-4" aria-labelledby="ledger-form">
          <h2 id="ledger-form" className="flex items-center gap-1.5 font-display text-[15px] font-bold">
            <Receipt size={15} className="text-lake-500" aria-hidden="true" /> Record a cost
          </h2>
          <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
            Non-labour spend goes into an append-only ledger: licences, infrastructure, vendors, travel. Mistakes are
            corrected with an <em>adjustment</em> row, never by editing history.
          </p>

          <form
            className="mt-3 space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void submitEntry();
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="finance-entry-project" className="label">
                  Project
                </label>
                <select
                  id="finance-entry-project"
                  className="field"
                  value={entryProject}
                  onChange={(event) => setEntryProject(Number(event.target.value))}
                  disabled={!canWrite}
                >
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.code} — {project.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="finance-entry-category" className="label">
                  Category
                </label>
                <select
                  id="finance-entry-category"
                  className="field"
                  value={entryCategory}
                  onChange={(event) => setEntryCategory(event.target.value)}
                  disabled={!canWrite}
                >
                  {FINANCE_CATEGORIES.map((category) => (
                    <option key={category} value={category}>
                      {FINANCE_CATEGORY_LABEL[category]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label htmlFor="finance-entry-description" className="label">
                Description
              </label>
              <input
                id="finance-entry-description"
                className="field"
                maxLength={200}
                value={entryDescription}
                onChange={(event) => setEntryDescription(event.target.value)}
                placeholder="Cloud hosting, November"
                disabled={!canWrite}
                aria-invalid={Boolean(entryFields.description)}
                aria-describedby={entryFields.description ? "finance-entry-description-err" : undefined}
              />
              {entryFields.description && (
                <p id="finance-entry-description-err" className="error-text">
                  {entryFields.description}
                </p>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="finance-entry-amount" className="label">
                  Amount (IDR)
                </label>
                <input
                  id="finance-entry-amount"
                  className="field font-mono"
                  inputMode="numeric"
                  value={entryAmount}
                  onChange={(event) => setEntryAmount(event.target.value)}
                  placeholder="12500000"
                  disabled={!canWrite}
                  aria-invalid={Boolean(entryFields.amountMinor)}
                  aria-describedby={entryFields.amountMinor ? "finance-entry-amount-err" : undefined}
                />
                {entryFields.amountMinor && (
                  <p id="finance-entry-amount-err" className="error-text">
                    {entryFields.amountMinor}
                  </p>
                )}
              </div>
              <div>
                <label htmlFor="finance-entry-date" className="label">
                  Incurred on
                </label>
                <input
                  id="finance-entry-date"
                  type="date"
                  className="field"
                  value={entryDate}
                  onChange={(event) => setEntryDate(event.target.value)}
                  disabled={!canWrite}
                  aria-invalid={Boolean(entryFields.incurredOn)}
                  aria-describedby={entryFields.incurredOn ? "finance-entry-date-err" : undefined}
                />
                {entryFields.incurredOn && (
                  <p id="finance-entry-date-err" className="error-text">
                    {entryFields.incurredOn}
                  </p>
                )}
              </div>
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy || !canWrite || !entryProject}>
              <Plus size={15} aria-hidden="true" /> Record cost
            </button>
          </form>
        </section>

        <section className="card p-4" aria-labelledby="revenue-form">
          <h2 id="revenue-form" className="flex items-center gap-1.5 font-display text-[15px] font-bold">
            <TrendingUp size={15} className="text-lake-500" aria-hidden="true" /> Record revenue
          </h2>
          <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
            Recognised revenue goes into an append-only ledger by stream. Corrections are <em>adjustment</em> rows with a negative amount,
            never edits — the forecast reads only this ledger (and the cost ledger), so recorded actuals are all it ever sees.
          </p>

          {!canWriteRevenue && (
            <p className="mt-2 flex items-start gap-1.5 rounded-lg border border-line bg-paper px-2.5 py-2 text-[11px] leading-relaxed text-ink-3">
              <Lock size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
              Only the CEO and the CFO can record revenue actuals. This view may read the forecast but cannot write it.
            </p>
          )}

          <form
            className="mt-3 space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void submitRevenue();
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="finance-revenue-project" className="label">
                  Project
                </label>
                <select
                  id="finance-revenue-project"
                  className="field"
                  value={revenueProject}
                  onChange={(event) => setRevenueProject(Number(event.target.value))}
                  disabled={!canWriteRevenue}
                >
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.code} — {project.name}
                    </option>
                  ))}
                </select>
                {revenueFields.projectId && <p className="error-text">{revenueFields.projectId}</p>}
              </div>
              <div>
                <label htmlFor="finance-revenue-stream" className="label">
                  Stream
                </label>
                <select
                  id="finance-revenue-stream"
                  className="field"
                  value={revenueStream}
                  onChange={(event) => setRevenueStream(event.target.value)}
                  disabled={!canWriteRevenue}
                >
                  {REVENUE_STREAMS.map((stream) => (
                    <option key={stream} value={stream}>
                      {REVENUE_STREAM_LABEL[stream]}
                    </option>
                  ))}
                </select>
                {revenueFields.stream && <p className="error-text">{revenueFields.stream}</p>}
              </div>
            </div>
            <div>
              <label htmlFor="finance-revenue-description" className="label">
                Description
              </label>
              <input
                id="finance-revenue-description"
                className="field"
                maxLength={200}
                value={revenueDescription}
                onChange={(event) => setRevenueDescription(event.target.value)}
                placeholder="November retainer — Acme"
                disabled={!canWriteRevenue}
                aria-invalid={Boolean(revenueFields.description)}
                aria-describedby={revenueFields.description ? "finance-revenue-description-err" : undefined}
              />
              {revenueFields.description && (
                <p id="finance-revenue-description-err" className="error-text">
                  {revenueFields.description}
                </p>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="finance-revenue-amount" className="label">
                  Amount (IDR)
                </label>
                <input
                  id="finance-revenue-amount"
                  className="field font-mono"
                  inputMode="numeric"
                  value={revenueAmount}
                  onChange={(event) => setRevenueAmount(event.target.value)}
                  placeholder="18500000"
                  disabled={!canWriteRevenue}
                  aria-invalid={Boolean(revenueFields.amountMinor)}
                  aria-describedby={revenueFields.amountMinor ? "finance-revenue-amount-err" : undefined}
                />
                {revenueFields.amountMinor && (
                  <p id="finance-revenue-amount-err" className="error-text">
                    {revenueFields.amountMinor}
                  </p>
                )}
              </div>
              <div>
                <label htmlFor="finance-revenue-date" className="label">
                  Recognised on
                </label>
                <input
                  id="finance-revenue-date"
                  type="date"
                  className="field"
                  value={revenueDate}
                  onChange={(event) => setRevenueDate(event.target.value)}
                  disabled={!canWriteRevenue}
                  aria-invalid={Boolean(revenueFields.recognisedOn)}
                  aria-describedby={revenueFields.recognisedOn ? "finance-revenue-date-err" : undefined}
                />
                {revenueFields.recognisedOn && (
                  <p id="finance-revenue-date-err" className="error-text">
                    {revenueFields.recognisedOn}
                  </p>
                )}
              </div>
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy || !canWriteRevenue || !revenueProject}>
              <TrendingUp size={15} aria-hidden="true" /> Record revenue
            </button>
          </form>
        </section>

      </div>

      <section className="card mt-4 p-4" aria-labelledby="ledger-list">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="ledger-list" className="font-display text-[15px] font-bold">
            Recent ledger entries
          </h2>
          <span className="text-[11px] text-ink-3">{entries.length} of the latest {scope === "full" ? "portfolio" : "visible"} rows</span>
        </div>
        {entries.length ? (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left text-[12px]">
              <thead>
                <tr className="text-[10px] tracking-wide uppercase text-ink-3">
                  <th scope="col" className="py-1 pr-2 font-semibold">Date</th>
                  <th scope="col" className="py-1 pr-2 font-semibold">Project</th>
                  <th scope="col" className="py-1 pr-2 font-semibold">Category</th>
                  <th scope="col" className="py-1 pr-2 font-semibold">Description</th>
                  <th scope="col" className="py-1 pr-2 text-right font-semibold">Amount</th>
                  <th scope="col" className="py-1 font-semibold">Recorded by</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => {
                  const project = projects.find((option) => option.id === entry.projectId);
                  return (
                    <tr key={entry.id} className="border-t border-line">
                      <td className="py-1.5 pr-2 font-mono text-[11px] text-ink-3">{entry.incurredOn}</td>
                      <td className="py-1.5 pr-2 font-mono text-[11px]">{project?.code ?? `#${entry.projectId}`}</td>
                      <td className="py-1.5 pr-2 text-ink-2">{FINANCE_CATEGORY_LABEL[entry.category]}</td>
                      <td className="py-1.5 pr-2">{entry.description}</td>
                      <td className={`py-1.5 pr-2 text-right font-mono tabular-nums ${entry.amountMinor < 0 ? "text-mint-800" : ""}`}>
                        {formatMoney(entry.amountMinor)}
                      </td>
                      <td className="py-1.5 text-[11px] text-ink-3">{entry.createdByName}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-2 flex items-center gap-1.5 text-[12px] text-ink-3">
            <Info size={13} aria-hidden="true" /> No cost has been recorded yet. Labour cost still derives from the sprints.
          </p>
        )}
      </section>

      <section className="card mt-4 p-4" aria-labelledby="revenue-list">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="revenue-list" className="font-display text-[15px] font-bold">
            Recent revenue entries
          </h2>
          <span className="text-[11px] text-ink-3">{revenueEntries.length} of the latest {scope === "full" ? "portfolio" : "visible"} rows</span>
        </div>
        {revenueEntries.length ? (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left text-[12px]">
              <thead>
                <tr className="text-[10px] tracking-wide uppercase text-ink-3">
                  <th scope="col" className="py-1 pr-2 font-semibold">Date</th>
                  <th scope="col" className="py-1 pr-2 font-semibold">Project</th>
                  <th scope="col" className="py-1 pr-2 font-semibold">Stream</th>
                  <th scope="col" className="py-1 pr-2 font-semibold">Description</th>
                  <th scope="col" className="py-1 pr-2 text-right font-semibold">Amount</th>
                  <th scope="col" className="py-1 font-semibold">Recorded by</th>
                </tr>
              </thead>
              <tbody>
                {revenueEntries.map((entry) => {
                  const project = projects.find((option) => option.id === entry.projectId);
                  return (
                    <tr key={entry.id} className="border-t border-line">
                      <td className="py-1.5 pr-2 font-mono text-[11px] text-ink-3">{entry.recognisedOn}</td>
                      <td className="py-1.5 pr-2 font-mono text-[11px]">{project?.code ?? `#${entry.projectId}`}</td>
                      <td className="py-1.5 pr-2 text-ink-2">{REVENUE_STREAM_LABEL[entry.stream]}</td>
                      <td className="py-1.5 pr-2">{entry.description}</td>
                      <td className={`py-1.5 pr-2 text-right font-mono tabular-nums ${entry.amountMinor < 0 ? "text-clay-800" : ""}`}>
                        {formatMoney(entry.amountMinor)}
                      </td>
                      <td className="py-1.5 text-[11px] text-ink-3">{entry.createdByName}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-2 flex items-center gap-1.5 text-[12px] text-ink-3">
            <Info size={13} aria-hidden="true" /> No revenue has been recorded yet. Until rows exist, the forecast reports insufficient record and projects nothing.
          </p>
        )}
      </section>

      <p className="mt-4 flex items-start gap-1.5 rounded-xl border border-line bg-paper px-3 py-2 text-[11px] leading-relaxed text-ink-3">
        <CircleAlert size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
        <span>
          Every amount is stored as an integer rupiah and formatted as IDR. Labour cost = points recorded as delivered in{" "}
          <code className="font-mono">project_sprints</code> × the project rate; a project with no recorded sprint says so
          on its line instead of estimating delivery. The forecast is computed by{" "}
          <code className="font-mono">src/lib/forecast.ts</code> from the recorded{" "}
          <code className="font-mono">revenue_entries</code> and <code className="font-mono">finance_entries</code> rows and is
          always shown as a range with its confidence — never as a recorded fact, and never on a single number. The view
          switch is a simulation, like the project board&apos;s role switch; it changes the finance lens, not identity. In normal mode, staff access is separately checked with a revocable session on the one shared workspace login, which does not distinguish individual people. Demo mode is unauthenticated and is identified by the persistent banner.
        </span>
      </p>
    </div>
  );
}
