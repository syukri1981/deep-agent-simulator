"use client";

import {
  Activity,
  BadgeCheck,
  Bell,
  BookOpen,
  Bot,
  Building2,
  ChartGantt,
  ChevronDown,
  ChevronRight,
  Compass,
  LayoutDashboard,
  LogOut,
  MessageCircle,
  Network,
  Ruler,
  ScrollText,
  ShieldCheck,
  Sparkles,
  Wallet,
  Workflow,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import type { ReactNode } from "react";
import { ThemeSwitcher } from "@/components/ThemeSwitcher";
import { signOutAction } from "@/app/auth-actions";

/** A single navigation link. */
type NavItem = {
  href: string;
  label: string;
  icon: React.ElementType;
  /** Optional role gate: when set, only visible to that acting role. */
  role?: "cto" | "manager";
};

/** A collapsible section of navigation links. */
type NavGroup = {
  title: string;
  items: NavItem[];
  collapsible?: boolean;
  defaultCollapsed?: boolean;
};

/**
 * Primary navigation, grouped by user mental model rather than a flat list.
 *
 * Desktop rail renders each group as a collapsible section. Mobile tab bar
 * renders all items flat (grouping is a desktop affordance).
 *
 * Role-gated items are filtered out when the acting role doesn't match, so
 * managers never see CTO-only entries and vice versa.
 */
const NAV_GROUPS: NavGroup[] = [
  {
    title: "Workspace",
    collapsible: false,
    items: [
      { href: "/", label: "Office", icon: Building2 },
      { href: "/dashboard", label: "Projects", icon: LayoutDashboard },
      { href: "/floorplan", label: "Floor", icon: Ruler },
    ],
  },
  {
    title: "Delivery",
    items: [
      { href: "/management", label: "Manage", icon: ChartGantt },
      { href: "/guide", label: "Guide", icon: BookOpen },
      { href: "/chats", label: "Chats", icon: MessageCircle },
    ],
  },
  {
    title: "Ai-Harness",
    collapsible: true,
    items: [
      { href: "/agents", label: "Agents", icon: Bot },
      { href: "/skills", label: "Skills", icon: Sparkles },
      { href: "/contexts", label: "Context", icon: ScrollText },
      { href: "/ai-calls", label: "AI Calls", icon: Activity },
      { href: "/chat-tool-gates", label: "Tool Gates", icon: ShieldCheck },
      { href: "/sdlc-simulator", label: "SDLC Sim", icon: Workflow },
    ],
  },
  {
    title: "Org",
    items: [{ href: "/organization", label: "Org", icon: Network }],
  },
  {
    title: "Control",
    collapsible: true,
    defaultCollapsed: true,
    items: [
      { href: "/notifications", label: "Inbox", icon: Bell },
      { href: "/audit", label: "Audit", icon: ScrollText },
      { href: "/finance", label: "Finance", icon: Wallet },
      { href: "/visitors", label: "Visitors", icon: BadgeCheck },
    ],
  },
  {
    title: "Tour",
    collapsible: true,
    defaultCollapsed: true,
    items: [{ href: "/tour", label: "Tour", icon: Compass }],
  },
];

/** All items flattened, used by the mobile tab bar. */
const ALL_ITEMS = NAV_GROUPS.flatMap((group) => group.items);

function BrandMark({ size = 40 }: { size?: number }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true">
      <rect width="64" height="64" rx="18" fill="var(--color-mint-400)" />
      <line x1="32" y1="11" x2="32" y2="20" stroke="var(--color-on-accent)" strokeWidth="4" strokeLinecap="round" />
      <circle cx="32" cy="11" r={4.5} fill="var(--color-on-accent)" />
      <rect x={13} y={20} width={38} height={30} rx={12} fill="#f8fbf9" />
      <rect x={19} y={28} width={26} height={12} rx={6} fill="var(--color-on-accent)" />
      <circle cx={26.5} cy={34} r={2.8} fill="#82ddb8" />
      <circle cx={37.5} cy={34} r={2.8} fill="#82ddb8" />
    </svg>
  );
}

/**
 * One collapsible nav group. Manages its own open/closed state so hooks stay
 * at the top level of a component (not inside a .map() callback).
 */
function NavGroupSection({
  group,
  isActive,
  inbox,
  role,
}: {
  group: NavGroup;
  isActive: (href: string) => boolean;
  inbox?: { agentName: string; unread: number } | null;
  role?: "cto" | "manager";
}) {
  const [collapsed, setCollapsed] = useState(group.defaultCollapsed ?? false);

  /** Filter items by role when a role gate is present. */
  const items = group.items.filter(
    (item) => (item.role ? item.role === role : true),
  );

  if (!items.length) return null;

  return (
    <section key={group.title} className="w-full mb-3">
      {group.collapsible && (
        <button
          onClick={() => setCollapsed((c) => !c)}
          className="flex w-full items-center gap-2 px-2 py-1.5 text-[10px] font-semibold text-ink-3 hover:text-ink"
          aria-expanded={!collapsed}
          aria-controls={`nav-group-${group.title.toLowerCase().replace(/\s+/g, "-")}`}
        >
          {collapsed ? (
            <ChevronRight size={14} aria-hidden="true" />
          ) : (
            <ChevronDown size={14} aria-hidden="true" />
          )}
          {group.title}
        </button>
      )}
      {!collapsed && (
        <ul className="mt-1 flex flex-col gap-0.5">
          {items.map(({ href, label, icon: Icon }) => {
            const active = isActive(href);
            return (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={`relative flex w-full items-center gap-2 rounded-xl px-3 py-2 text-[11px] font-semibold transition-colors ${
                    active ? "bg-mint-100 text-mint-800" : "text-ink-3 hover:bg-mint-50 hover:text-ink"
                  }`}
                >
                  <span className="relative">
                    <Icon size={18} strokeWidth={active ? 2.2 : 1.8} aria-hidden="true" />
                    {href === "/notifications" && inbox && inbox.unread > 0 && (
                      <span
                        className="absolute -top-1 -right-1 min-w-4 rounded-full bg-clay-500 px-1 text-center font-mono text-[9px] leading-4 font-bold text-white"
                        aria-label={`${inbox.unread} unread notifications`}
                      >
                        {inbox.unread > 99 ? "99+" : inbox.unread}
                      </span>
                    )}
                  </span>
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default function AppShell({
  children,
  inbox,
  role,
  account,
  demoMode = false,
}: {
  children: ReactNode;
  /** The selected bot's unread count, for the badge. Null when no inbox is available. */
  inbox?: { agentName: string; unread: number } | null;
  /** Acting role, used to filter role-gated nav items. */
  role?: "cto" | "manager";
  /** Null in demo mode; no user or session is fabricated. */
  account: { username: string; enterpriseName: string; agentName: string } | null;
  demoMode?: boolean;
}) {
  const pathname = usePathname();
  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));

  return (
    <div className="min-h-dvh">
      <a
        href="#main"
        className="sr-only z-50 rounded-lg bg-ink px-4 py-2 text-sm font-semibold text-on-ink focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>

      {demoMode && (
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="border-b border-clay-300 bg-clay-100 px-4 py-3 text-center text-[12px] font-semibold leading-relaxed text-clay-900 lg:pl-[104px]"
        >
          Demo mode — authentication is disabled. Role and CEO gates are advisory; do not use this mode with real or private data. Clean starts, audit/AI-call archiving and retention-policy changes, and enabling AI body capture are unavailable.
        </div>
      )}

      {/* Desktop rail */}
      <nav
        aria-label="Primary"
        className="fixed inset-y-0 left-0 z-40 hidden w-[88px] flex-col items-center border-r border-line bg-surface py-5 backdrop-blur-xl lg:flex"
      >
        <Link href="/" aria-label="KIRIN office" className="rounded-2xl">
          <BrandMark />
        </Link>
        <ul className="mt-8 flex flex-1 flex-col items-center gap-1 overflow-y-auto pb-2">
          {NAV_GROUPS.map((group) => (
            <NavGroupSection key={group.title} group={group} isActive={isActive} inbox={inbox} role={role} />
          ))}
        </ul>
        <div className="mb-4"><ThemeSwitcher /></div>
        <Link
          href="/account"
          aria-label={account ? "Workspace account settings" : "Demo mode information"}
          className="flex w-full flex-col items-center gap-1 rounded-xl px-1 py-2 text-center hover:bg-paper"
          title={account ? `${account.enterpriseName} · ${account.username} · ${account.agentName}` : "Unauthenticated development demo mode"}
        >
          <span className="grid size-10 place-items-center rounded-full bg-mint-400 px-1 font-display text-[10px] font-extrabold text-on-accent">{account ? "CEO" : "DEMO"}</span>
          <span className="max-w-[76px] truncate text-[10px] font-semibold tracking-wide text-ink-3">{account ? "Account" : "Demo mode"}</span>
        </Link>
        {account && (
          <form action={signOutAction} className="mt-1">
            <button type="submit" className="grid size-9 place-items-center rounded-xl text-ink-3 hover:bg-paper hover:text-ink" aria-label="Sign out">
              <LogOut size={16} aria-hidden="true" />
            </button>
          </form>
        )}
      </nav>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-40 flex h-14 items-center justify-between border-b border-line bg-surface px-4 backdrop-blur-xl lg:hidden">
        <Link href="/" className="flex items-center gap-2.5 rounded-lg">
          <BrandMark size={30} />
          <span className="font-display text-lg font-bold tracking-tight text-ink">KIRIN</span>
        </Link>
        <div className="flex items-center gap-1.5">
          <Link
            href="/account"
            className="max-w-32 truncate rounded-full bg-mint-100 px-3 py-1.5 text-[12px] font-semibold text-mint-800"
            title={account ? `${account.enterpriseName} · ${account.username}` : "Unauthenticated development demo mode"}
          >
            {account?.enterpriseName ?? "Demo mode"}
          </Link>
          {account && (
            <form action={signOutAction}>
              <button type="submit" className="grid size-9 place-items-center rounded-full text-ink-3 hover:bg-paper hover:text-ink" aria-label="Sign out">
                <LogOut size={17} aria-hidden="true" />
              </button>
            </form>
          )}
          <ThemeSwitcher />
        </div>
      </header>

      <main id="main" className="pb-[calc(8rem+env(safe-area-inset-bottom))] lg:pb-0 lg:pl-[88px]">
        {children}
      </main>

      {/* Mobile tab bar */}
      <nav
        aria-label="Primary"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden"
      >
        <ul className="grid grid-cols-4 py-1">
          {ALL_ITEMS.map(({ href, label, icon: Icon }) => {
            const active = isActive(href);
            return (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={`relative flex h-14 flex-col items-center justify-center gap-0.5 text-[10px] font-semibold ${
                    active ? "text-mint-800" : "text-ink-3"
                  }`}
                >
                  {active && <span className="absolute top-0 h-[3px] w-10 rounded-b-full bg-mint-500" aria-hidden="true" />}
                  <Icon size={21} strokeWidth={active ? 2.2 : 1.8} aria-hidden="true" />
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
