/**
 * Finance model: budgets, ledger and the delivery cost derived from recorded sprints.
 *
 * Two rules keep the page honest:
 *  - every figure is either stored (budget, ledger row) or derived from a stored record
 *    (delivered points from `project_sprints`, labour cost = points × the project's rate);
 *  - nothing is estimated. A project with no recorded sprint reports `noSprintRecord` and
 *    the page says so instead of guessing how much work has been delivered.
 *
 * Money is an integer number of minor units. IDR is stored as whole rupiah because its
 * minor unit is not in circulation, and every formatter uses no decimals.
 *
 * Pure functions only — imported by client components.
 */
import type {
  FinanceCategory,
  FinanceEntryDTO,
  FinanceProjectLineDTO,
  FinanceTotalsDTO,
  FinanceView,
  Health,
  ProjectBudgetDTO,
  ProjectDTO,
  RevenueStream,
} from "./types";
import { FINANCE_CATEGORIES, REVENUE_STREAMS } from "./types";

export const FINANCE_CURRENCY = "IDR";
export const FINANCE_VIEW_COOKIE = "kirin-finance-view";

/** 10 trillion rupiah — a ceiling that still fits a 53-bit integer. */
export const MAX_MONEY_MINOR = 10_000_000_000_000;

export const FINANCE_VIEWS: FinanceView[] = ["ceo", "cfo", "cto", "manager"];

export const FINANCE_VIEW_LABEL: Record<FinanceView, string> = {
  ceo: "CEO",
  cfo: "CFO",
  cto: "CTO",
  manager: "Manager",
};

export const FINANCE_VIEW_DESCRIPTION: Record<FinanceView, string> = {
  ceo: "Full portfolio rollup; approved budgets and the ledger.",
  cfo: "Owns the money: budgets, the ledger and the portfolio variance.",
  cto: "Technology portfolio: every project's budget and cost per delivered point.",
  manager: "The projects you lead or staff, without the portfolio rollup.",
};

/** The C-suite the CEO named as finance owners. The COO reads the board, not the books. */
export const FINANCE_OWNER_VIEWS: FinanceView[] = ["ceo", "cfo", "cto"];

export const isFinanceView = (value: unknown): value is FinanceView =>
  typeof value === "string" && (FINANCE_VIEWS as string[]).includes(value);

/** Full rollup, own projects only, or nothing at all. */
export function financeAccess(view: FinanceView): { kind: "full" | "own"; canWrite: boolean } {
  if (FINANCE_OWNER_VIEWS.includes(view)) return { kind: "full", canWrite: true };
  return { kind: "own", canWrite: false };
}

/**
 * Recording revenue actuals is narrower than writing budgets on purpose: the CEO and the
 * CFO own the revenue ledger, the CTO does not. The budget/ledger write gate stays
 * `canWrite`; revenue writes always go through this list, server-side.
 */
export const REVENUE_WRITE_VIEWS: FinanceView[] = ["ceo", "cfo"];
export const canWriteRevenue = (view: FinanceView): boolean => REVENUE_WRITE_VIEWS.includes(view);

/* ---------- money ---------- */

const moneyFormat = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: FINANCE_CURRENCY,
  maximumFractionDigits: 0,
});

/** `1250000` → `Rp 1.250.000`. Negative amounts read `-Rp 250.000`. */
export function formatMoney(minor: number): string {
  return moneyFormat.format(minor).replace(/\u00a0/g, " ");
}

/** Compact rollup figure: `Rp 1,2 M` / `Rp 250 jt`. Used where the tile is narrow. */
export function formatMoneyCompact(minor: number): string {
  const abs = Math.abs(minor);
  const sign = minor < 0 ? "-" : "";
  if (abs >= 1_000_000_000_000) return `${sign}Rp ${(abs / 1_000_000_000_000).toFixed(1).replace(".", ",")} T`;
  if (abs >= 1_000_000_000) return `${sign}Rp ${(abs / 1_000_000_000).toFixed(1).replace(".", ",")} M`;
  if (abs >= 1_000_000) return `${sign}Rp ${Math.round(abs / 1_000_000)} jt`;
  if (abs >= 1_000) return `${sign}Rp ${Math.round(abs / 1_000)} rb`;
  return formatMoney(minor);
}

/** Accepts `1.250.000`, `1250000`, `Rp 1 250 000` or `-250000`. */
export function parseMoney(input: string): { minor?: number; error?: string } {
  const raw = input.trim().replace(/rp/gi, "").replace(/[\s._]/g, "").replace(/,/g, ".");
  if (!raw) return { error: "Enter an amount." };
  if (!/^-?\d+(\.\d{1,2})?$/.test(raw)) return { error: "Use digits only, for example 1.250.000." };
  const value = Math.round(Number(raw));
  if (!Number.isFinite(value)) return { error: "That amount is not a number." };
  if (Math.abs(value) > MAX_MONEY_MINOR) return { error: "That amount is too large." };
  return { minor: value };
}

/** `0.15` → `15%`, `1.2` → `120%`. */
export function formatPercent(ratio: number): string {
  return `${Math.round(ratio * 100)}%`;
}

/* ---------- derivation ---------- */

interface ProjectMoney {
  budget: ProjectBudgetDTO | null;
  entries: FinanceEntryDTO[];
}

const boardPoints = (project: ProjectDTO) => project.tasks.reduce((sum, task) => sum + task.points, 0);
const boardDelivered = (project: ProjectDTO) =>
  project.tasks.reduce((sum, task) => sum + (task.status === "done" ? task.points : 0), 0);

/**
 * Delivered points come from the recorded sprints — the closed sprints' completed points
 * plus the live sprint's current completed points. Points still open in the live sprint
 * are the remaining commitment; with no recorded sprint, the board is used and the line is
 * flagged so the page can say the delivery figures are partial.
 */
export function deliveryPoints(project: ProjectDTO): { delivered: number; remaining: number; recorded: boolean } {
  const sprints = project.sprints;
  if (!sprints.length) {
    const total = boardPoints(project);
    const done = boardDelivered(project);
    return { delivered: done, remaining: Math.max(0, total - done), recorded: false };
  }
  const closed = sprints.filter((sprint) => sprint.status === "closed");
  const active = [...sprints].reverse().find((sprint) => sprint.status === "active") ?? null;
  const delivered = closed.reduce((sum, sprint) => sum + sprint.completedPoints, 0) + (active?.completedPoints ?? 0);
  const remaining = active
    ? Math.max(0, active.committedPoints - active.completedPoints)
    : Math.max(0, boardPoints(project) - boardDelivered(project));
  return { delivered, remaining, recorded: true };
}

/** One project's finance line. `budget` and `entries` are the stored rows for it. */
export function financeLine(project: ProjectDTO, money: ProjectMoney, leadName: string): FinanceProjectLineDTO {
  const { delivered, remaining, recorded } = deliveryPoints(project);
  const budgetMinor = money.budget?.budgetMinor ?? 0;
  const ratePerPointMinor = money.budget?.ratePerPointMinor ?? 0;
  const labourSpentMinor = delivered * ratePerPointMinor;
  const ledgerSpentMinor = money.entries.reduce((sum, entry) => sum + entry.amountMinor, 0);
  const actualSpentMinor = labourSpentMinor + ledgerSpentMinor;
  const committedSpendMinor = remaining * ratePerPointMinor;
  const hasBudget = budgetMinor > 0;
  return {
    projectId: project.id,
    code: project.code,
    name: project.name,
    archived: project.archivedAt !== null,
    health: project.health as Health,
    progress: project.progress,
    leadName,
    currency: money.budget?.currency ?? FINANCE_CURRENCY,
    budgetMinor,
    ratePerPointMinor,
    deliveredPoints: delivered,
    remainingPoints: remaining,
    labourSpentMinor,
    ledgerSpentMinor,
    actualSpentMinor,
    committedSpendMinor,
    varianceMinor: budgetMinor - actualSpentMinor,
    burnPct: hasBudget ? Math.round((actualSpentMinor / budgetMinor) * 100) : 0,
    costPerPointMinor: delivered > 0 ? Math.round(actualSpentMinor / delivered) : null,
    hasBudget,
    hasRate: ratePerPointMinor > 0,
    noSprintRecord: !recorded,
  };
}

/** Sums the visible lines. Projects without a budget are counted, not invented. */
export function financeTotals(lines: FinanceProjectLineDTO[], currency = FINANCE_CURRENCY): FinanceTotalsDTO {
  const totals = lines.reduce(
    (acc, line) => ({
      budgetMinor: acc.budgetMinor + line.budgetMinor,
      labourSpentMinor: acc.labourSpentMinor + line.labourSpentMinor,
      ledgerSpentMinor: acc.ledgerSpentMinor + line.ledgerSpentMinor,
      actualSpentMinor: acc.actualSpentMinor + line.actualSpentMinor,
      committedSpendMinor: acc.committedSpendMinor + line.committedSpendMinor,
      deliveredPoints: acc.deliveredPoints + line.deliveredPoints,
      overBudget: acc.overBudget + (line.hasBudget && line.actualSpentMinor > line.budgetMinor ? 1 : 0),
      withoutBudget: acc.withoutBudget + (line.hasBudget ? 0 : 1),
    }),
    {
      budgetMinor: 0,
      labourSpentMinor: 0,
      ledgerSpentMinor: 0,
      actualSpentMinor: 0,
      committedSpendMinor: 0,
      deliveredPoints: 0,
      overBudget: 0,
      withoutBudget: 0,
    },
  );
  return {
    ...totals,
    currency,
    varianceMinor: totals.budgetMinor - totals.actualSpentMinor,
    burnPct: totals.budgetMinor > 0 ? Math.round((totals.actualSpentMinor / totals.budgetMinor) * 100) : 0,
  };
}

/* ---------- validation ---------- */

export interface BudgetInputValues {
  budgetMinor: number;
  ratePerPointMinor: number;
  note: string;
}

export function validateBudgetInput(input: {
  budgetMinor?: unknown;
  ratePerPointMinor?: unknown;
  note?: unknown;
}): { value: BudgetInputValues; fields: Record<string, string>; error?: string } {
  const fields: Record<string, string> = {};
  const budgetRaw = typeof input.budgetMinor === "string" ? parseMoney(input.budgetMinor) : { minor: Number(input.budgetMinor) };
  const rateRaw = typeof input.ratePerPointMinor === "string" ? parseMoney(input.ratePerPointMinor) : { minor: Number(input.ratePerPointMinor) };

  const budgetMinor = Number.isFinite(budgetRaw.minor) ? Math.trunc(budgetRaw.minor as number) : NaN;
  const ratePerPointMinor = Number.isFinite(rateRaw.minor) ? Math.trunc(rateRaw.minor as number) : NaN;

  if ("error" in budgetRaw && budgetRaw.error) fields.budgetMinor = budgetRaw.error;
  else if (!Number.isInteger(budgetMinor) || budgetMinor < 0) fields.budgetMinor = "The budget must be a whole, positive rupiah amount.";
  else if (budgetMinor > MAX_MONEY_MINOR) fields.budgetMinor = "That budget is too large.";

  if ("error" in rateRaw && rateRaw.error) fields.ratePerPointMinor = rateRaw.error;
  else if (!Number.isInteger(ratePerPointMinor) || ratePerPointMinor < 0) fields.ratePerPointMinor = "The rate must be a whole, positive rupiah amount.";
  else if (ratePerPointMinor > MAX_MONEY_MINOR) fields.ratePerPointMinor = "That rate is too large.";

  const note = typeof input.note === "string" ? input.note.replace(/\s+/g, " ").trim().slice(0, 240) : "";

  return {
    value: { budgetMinor, ratePerPointMinor, note },
    fields,
    error: Object.keys(fields).length ? "Check the highlighted fields." : undefined,
  };
}

export interface EntryInputValues {
  projectId: number;
  category: FinanceCategory;
  description: string;
  amountMinor: number;
  incurredOn: string;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function validateEntryInput(input: {
  projectId?: unknown;
  category?: unknown;
  description?: unknown;
  amountMinor?: unknown;
  incurredOn?: unknown;
}): { value: EntryInputValues; fields: Record<string, string>; error?: string } {
  const fields: Record<string, string> = {};
  const projectId = typeof input.projectId === "number" ? input.projectId : Number(input.projectId);
  if (!Number.isInteger(projectId) || projectId <= 0) fields.projectId = "Choose a project.";

  const category = (FINANCE_CATEGORIES as readonly string[]).includes(String(input.category))
    ? (input.category as FinanceCategory)
    : null;
  if (!category) fields.category = "Choose a cost category.";

  const description = typeof input.description === "string" ? input.description.replace(/\s+/g, " ").trim() : "";
  if (description.length < 3) fields.description = "Describe the cost in a few words.";
  else if (description.length > 200) fields.description = "Keep the description under 200 characters.";

  const parsed = typeof input.amountMinor === "string" ? parseMoney(input.amountMinor) : { minor: Number(input.amountMinor) };
  const amountMinor = Number.isFinite(parsed.minor) ? Math.trunc(parsed.minor as number) : NaN;
  if ("error" in parsed && parsed.error) fields.amountMinor = parsed.error;
  else if (!Number.isInteger(amountMinor) || amountMinor === 0) fields.amountMinor = "Enter a non-zero amount.";
  else if (amountMinor < 0 && category !== "adjustment") fields.amountMinor = "Only an adjustment may be negative.";
  else if (Math.abs(amountMinor) > MAX_MONEY_MINOR) fields.amountMinor = "That amount is too large.";

  const incurredOn = typeof input.incurredOn === "string" ? input.incurredOn.trim() : "";
  const day = ISO_DAY.test(incurredOn) ? Date.parse(`${incurredOn}T00:00:00Z`) : NaN;
  const today = Date.now();
  if (!Number.isFinite(day)) fields.incurredOn = "Pick the day the cost was incurred.";
  else if (day < Date.UTC(2020, 0, 1)) fields.incurredOn = "That date is too far in the past.";
  else if (day > today + 365 * 86_400_000) fields.incurredOn = "That date is too far in the future.";

  return {
    value: {
      projectId,
      category: (category ?? "other") as FinanceCategory,
      description,
      amountMinor,
      incurredOn,
    },
    fields,
    error: Object.keys(fields).length ? "Check the highlighted fields." : undefined,
  };
}


/* ---------- revenue validation ---------- */

export interface RevenueInputValues {
  projectId: number;
  stream: RevenueStream;
  description: string;
  amountMinor: number;
  recognisedOn: string;
}

export function validateRevenueInput(input: {
  projectId?: unknown;
  stream?: unknown;
  description?: unknown;
  amountMinor?: unknown;
  recognisedOn?: unknown;
}): { value: RevenueInputValues; fields: Record<string, string>; error?: string } {
  const fields: Record<string, string> = {};
  const projectId = typeof input.projectId === "number" ? input.projectId : Number(input.projectId);
  if (!Number.isInteger(projectId) || projectId <= 0) fields.projectId = "Choose a project.";

  const stream = (REVENUE_STREAMS as readonly string[]).includes(String(input.stream))
    ? (input.stream as RevenueStream)
    : null;
  if (!stream) fields.stream = "Choose a revenue stream.";

  const description = typeof input.description === "string" ? input.description.replace(/\s+/g, " ").trim() : "";
  if (description.length < 3) fields.description = "Describe the revenue in a few words.";
  else if (description.length > 200) fields.description = "Keep the description under 200 characters.";

  const parsed = typeof input.amountMinor === "string" ? parseMoney(input.amountMinor) : { minor: Number(input.amountMinor) };
  const amountMinor = Number.isFinite(parsed.minor) ? Math.trunc(parsed.minor as number) : NaN;
  if ("error" in parsed && parsed.error) fields.amountMinor = parsed.error;
  else if (!Number.isInteger(amountMinor) || amountMinor === 0) fields.amountMinor = "Enter a non-zero amount.";
  else if (amountMinor < 0 && stream !== "adjustment") fields.amountMinor = "Only an adjustment may be negative.";
  else if (Math.abs(amountMinor) > MAX_MONEY_MINOR) fields.amountMinor = "That amount is too large.";

  const recognisedOn = typeof input.recognisedOn === "string" ? input.recognisedOn.trim() : "";
  const day = ISO_DAY.test(recognisedOn) ? Date.parse(`${recognisedOn}T00:00:00Z`) : NaN;
  const today = Date.now();
  if (!Number.isFinite(day)) fields.recognisedOn = "Pick the day the revenue was recognised.";
  else if (day < Date.UTC(2020, 0, 1)) fields.recognisedOn = "That date is too far in the past.";
  else if (day > today + 365 * 86_400_000) fields.recognisedOn = "That date is too far in the future.";

  return {
    value: {
      projectId,
      stream: (stream ?? "other") as RevenueStream,
      description,
      amountMinor,
      recognisedOn,
    },
    fields,
    error: Object.keys(fields).length ? "Check the highlighted fields." : undefined,
  };
}

/** Runs of a budget against spend, for the burn bar. Capped at 100 for the width. */
export function burnWidth(line: Pick<FinanceProjectLineDTO, "burnPct">): number {
  return Math.min(100, Math.max(0, line.burnPct));
}
