"use client";

import { normalizeHexColor, resolveAvatar } from "@/lib/avatar";
import { useEffect, useState, type ReactNode } from "react";
import type { ActivityKind } from "@/lib/schedule";
import type { AgentDTO, Health, TaskStatus, Tier } from "@/lib/types";

export type Tone = "mint" | "sun" | "lake" | "clay" | "plum" | "neutral" | "ink";

const TONE: Record<Tone, string> = {
  mint: "bg-mint-100 text-mint-800",
  sun: "bg-sun-100 text-sun-800",
  lake: "bg-lake-100 text-lake-800",
  clay: "bg-clay-100 text-clay-800",
  plum: "bg-plum-100 text-plum-800",
  neutral: "bg-paper text-ink-2 ring-1 ring-inset ring-line",
  ink: "bg-ink text-on-ink",
};

const DOT: Record<Tone, string> = {
  mint: "bg-mint-500",
  sun: "bg-sun-500",
  lake: "bg-lake-500",
  clay: "bg-clay-500",
  plum: "bg-plum-500",
  neutral: "bg-line-2",
  ink: "bg-ink",
};

export function Chip({ tone = "neutral", dot, children }: { tone?: Tone; dot?: boolean; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] leading-none font-semibold whitespace-nowrap ${TONE[tone]}`}
    >
      {dot && <span className={`size-1.5 rounded-full ${DOT[tone]}`} aria-hidden="true" />}
      {children}
    </span>
  );
}

export const ACTIVITY_META: Record<ActivityKind, { tone: Tone; short: string }> = {
  work: { tone: "mint", short: "Working" },
  wander: { tone: "lake", short: "Office walk" },
  walk: { tone: "lake", short: "Walking together" },
  return: { tone: "lake", short: "Returning to desk" },
  overtime: { tone: "plum", short: "Overtime" },
  scrum: { tone: "lake", short: "Stand-up" },
  meeting: { tone: "lake", short: "Exec sync" },
  huddle: { tone: "lake", short: "Discussion" },
  chat: { tone: "lake", short: "Small talk" },
  summon: { tone: "clay", short: "Urgent meeting" },
  walkabout: { tone: "lake", short: "Floor walk" },
  breakfast: { tone: "sun", short: "Breakfast" },
  lunch: { tone: "sun", short: "Lunch" },
  dinner: { tone: "sun", short: "Dinner" },
  smoke: { tone: "neutral", short: "Smoke break" },
  post: { tone: "mint", short: "On post" },
  off: { tone: "neutral", short: "Off shift" },
};

export const HEALTH_META: Record<Health, { tone: Tone; label: string; bar: string }> = {
  on_track: { tone: "mint", label: "On track", bar: "bg-mint-500" },
  at_risk: { tone: "sun", label: "At risk", bar: "bg-sun-500" },
  off_track: { tone: "clay", label: "Off track", bar: "bg-clay-500" },
  done: { tone: "ink", label: "Complete", bar: "bg-ink" },
};

export const STATUS_META: Record<TaskStatus, { tone: Tone; bar: string }> = {
  done: { tone: "mint", bar: "bg-mint-500" },
  review: { tone: "lake", bar: "bg-lake-500" },
  in_progress: { tone: "plum", bar: "bg-plum-500" },
  blocked: { tone: "clay", bar: "bg-clay-500" },
  todo: { tone: "neutral", bar: "bg-line-2" },
};

export function HealthBadge({ health }: { health: Health }) {
  const meta = HEALTH_META[health];
  return (
    <Chip tone={meta.tone} dot={health !== "done"}>
      {meta.label}
    </Chip>
  );
}

const TIER_BG: Record<Tier, string> = {
  c_level: "#1f3b33",
  management: "#3d7c86",
  employee: "#56c9a0",
  concierge: "#d7f5e7",
  security: "#26334d",
};

/** Small robot portrait. The background shows the tier while shoulders, tie and hair reflect the bot's own colours. */
export function BotAvatar({
  agent,
  size = 36,
}: {
  agent: Pick<AgentDTO, "tier" | "accent" | "isOwner" | "avatar" | "id" | "gender"> & {
    shirtColor?: string;
    hairColor?: string;
  };
  size?: number;
}) {
  const l = resolveAvatar(agent);
  const css = (n: number) => `#${n.toString(16).padStart(6, "0")}`;
  const x = 20 - l.face * 28;
  const shirt = normalizeHexColor(agent.shirtColor, TIER_BG[agent.tier]);
  return (
    <svg
      viewBox="0 0 40 40"
      width={size}
      height={size}
      aria-hidden="true"
      className="shrink-0"
      style={{ borderRadius: size * 0.3 }}
    >
      <rect width="40" height="40" fill={TIER_BG[agent.tier]} />
      <rect x={20 - l.shoulders * 32} y="32" width={l.shoulders * 64} height="9" fill={shirt} />
      {agent.gender === "feminine" ? (
        <path d="M16 32h8l-2 4h-4z M18.5 32h3v9h-3z" fill={agent.accent} />
      ) : (
        <rect x="18.5" y="32" width="3" height="9" fill={agent.accent} />
      )}
      <rect x="16" y="28" width="8" height="6" fill={css(l.skin)} />
      <rect x={x} y="11" width={40 - 2 * x} height="19" fill={css(l.skin)} />
      <g fill={css(l.hair)}>
        {(l.hairstyle === "bun" || agent.gender === "feminine") && <rect x="16" y="4" width="8" height="8" />}
        <rect x={x - 1} y="8" width={42 - 2 * x} height="7" />
        {(l.hairstyle === "bob" || agent.gender === "feminine") && (
          <>
            <rect x={x - 1} y="14" width="3" height={agent.gender === "feminine" ? 15 : 12} />
            <rect x={38 - x} y="14" width="3" height={agent.gender === "feminine" ? 15 : 12} />
          </>
        )}
        {l.hairstyle === "sweep" && <rect x={x} y="14" width="11" height="4" />}
      </g>
      <path d="M14 19h3v2h-3z M23 19h3v2h-3z" fill="#332c2d" />
      <rect x="18" y="25" width="4" height="1" fill="#925f53" />
      {agent.tier === "security" && <path d="M9 7h22v6H7v-2h2z" fill="#26334d" />}
      {agent.tier === "concierge" && <rect x={x - 1} y="13" width={42 - 2 * x} height="2" fill="#64e3b6" />}
      {agent.isOwner && <rect x="13" y="3" width="14" height="3" fill="none" stroke="#d8b45a" />}
    </svg>
  );
}

export function Progress({
  value,
  expected,
  barClass = "bg-mint-500",
  label,
}: {
  value: number;
  expected?: number;
  barClass?: string;
  label: string;
}) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={v}
      className="relative h-2 w-full rounded-full bg-line"
    >
      <div className={`h-full rounded-full ${barClass}`} style={{ width: `${v}%` }} />
      {expected !== undefined && expected > 0 && expected < 100 && (
        <span
          className="absolute -top-1 h-4 w-0.5 rounded-full bg-ink"
          style={{ left: `calc(${expected}% - 1px)` }}
          title={`Expected by today: ${expected}%`}
          aria-hidden="true"
        />
      )}
    </div>
  );
}

export function useMounted(): boolean {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);
  return mounted;
}

/** Renders a timestamp in the viewer's own timezone, only after hydration so server and client never disagree. */
export function LocalTime({ iso, mode = "time" }: { iso: string; mode?: "time" | "datetime" }) {
  const mounted = useMounted();
  if (!mounted) return <time dateTime={iso}>&nbsp;</time>;
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (mode === "time") return <time dateTime={iso}>{time}</time>;
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const day = sameDay ? "Today" : d.toLocaleDateString([], { month: "short", day: "numeric" });
  return (
    <time dateTime={iso}>
      {day}, {time}
    </time>
  );
}

export function PageHeader({
  eyebrow,
  title,
  children,
  aside,
}: {
  eyebrow: string;
  title: string;
  children?: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <p className="eyebrow">{eyebrow}</p>
        <h1 className="mt-2 font-display text-[clamp(1.75rem,4vw,2.5rem)] leading-[1.05] font-bold tracking-tight text-balance">
          {title}
        </h1>
        {children && <div><p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-ink-2"/><br/>{children}</div>}
      </div>
      {aside && <div className="shrink-0">{aside}</div>}
    </header>
  );
}
