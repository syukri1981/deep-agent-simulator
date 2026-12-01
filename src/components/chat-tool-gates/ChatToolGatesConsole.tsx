"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveChatToolGates } from "@/app/actions";
import { Chip } from "@/components/ui";
import type { Rank } from "@/lib/hierarchy";

type ToolInfo = { name: string; capability: string; risk: string; description: string };
type RankInfo = { rank: Rank; label: string; blurb: string };
type ChatToolGateGrant = { rank: Rank; toolNames: string[] };
type ChatToolGateConfig = { grants: ChatToolGateGrant[] };

const BUILTIN_DIRECT_RANKS = new Set<Rank>(["ceo", "cto"]);

function grantMap(config: ChatToolGateConfig): Map<Rank, Set<string>> {
  const map = new Map<Rank, Set<string>>();
  for (const grant of config.grants) {
    map.set(grant.rank, new Set(grant.toolNames));
  }
  return map;
}

function configFromMap(ranks: RankInfo[], map: Map<Rank, Set<string>>): ChatToolGateConfig {
  const grants = ranks
    .filter((r) => !BUILTIN_DIRECT_RANKS.has(r.rank))
    .map((r) => ({ rank: r.rank, toolNames: [...(map.get(r.rank) ?? [])].sort() }))
    .filter((g) => g.toolNames.length > 0);
  return { grants };
}

export function ChatToolGatesConsole({
  initialConfig,
  tools,
  ranks,
  isCeo,
  demoMode,
}: {
  initialConfig: ChatToolGateConfig;
  tools: ToolInfo[];
  ranks: RankInfo[];
  isCeo: boolean;
  demoMode: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [selected, setSelected] = useState<Map<Rank, Set<string>>>(() => grantMap(initialConfig));
  const [status, setStatus] = useState<{ kind: "idle" | "ok" | "error"; message: string }>({
    kind: "idle",
    message: "",
  });

  const configurableRanks = useMemo(() => ranks.filter((r) => !BUILTIN_DIRECT_RANKS.has(r.rank)), [ranks]);

  const toggle = (rank: Rank, toolName: string) => {
    setStatus({ kind: "idle", message: "" });
    setSelected((prev) => {
      const next = new Map(prev);
      const set = new Set(next.get(rank) ?? []);
      if (set.has(toolName)) set.delete(toolName);
      else set.add(toolName);
      next.set(rank, set);
      return next;
    });
  };

  const onSave = () => {
    setStatus({ kind: "idle", message: "" });
    startTransition(async () => {
      const result = await saveChatToolGates(configFromMap(ranks, selected));
      if (!result.ok) {
        setStatus({ kind: "error", message: result.error ?? "Could not save chat tool gates." });
        return;
      }
      setSelected(grantMap(result.data as ChatToolGateConfig));
      setStatus({ kind: "ok", message: "Chat tool gates saved." });
      router.refresh();
    });
  };

  return (
    <div className="mt-4 space-y-4">
      <section className="card space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="font-display text-[16px] font-bold">Challenge-token chat access</h2>
            <p className="max-w-3xl text-[13px] text-ink-2">
              Granted ranks can use selected tools in chat with the same challenge-token guardrails as
              operator-direct chat. For a write-risk tool, the bot pauses and asks for a one-time confirmation
              token before execution. Reads still follow normal tool policy.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Chip tone="mint">Owner CEO built-in</Chip>
            <Chip tone="mint">CTO built-in</Chip>
          </div>
        </div>

        <div className="rounded-xl bg-paper p-3 text-[12px] text-ink-2 ring-1 ring-line">
          <p className="font-semibold text-ink">Built-in direct chat access</p>
          <p className="mt-1">
            The owner CEO and CTO chats already have operator-direct tool access with challenge-token guardrails.
            Grants below are additive for other ranks.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full border-separate border-spacing-0 text-[13px]">
            <thead>
              <tr className="text-left text-[11px] font-semibold tracking-wide text-ink-3 uppercase">
                <th className="border-b border-line px-3 py-2">Rank</th>
                {tools.map((tool) => (
                  <th key={tool.name} className="border-b border-line px-3 py-2">
                    <div className="font-mono text-[11px] text-ink">{tool.name}</div>
                    <div className="font-normal normal-case text-ink-3">
                      {tool.capability} · {tool.risk}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {configurableRanks.map((rank) => {
                const set = selected.get(rank.rank) ?? new Set<string>();
                return (
                  <tr key={rank.rank} className="align-top">
                    <td className="border-b border-line px-3 py-3">
                      <div className="font-semibold text-ink">{rank.label}</div>
                      <div className="max-w-[220px] text-[11px] text-ink-3">{rank.blurb}</div>
                    </td>
                    {tools.map((tool) => {
                      const checked = set.has(tool.name);
                      return (
                        <td key={tool.name} className="border-b border-line px-3 py-3">
                          <label className="flex items-start gap-2">
                            <input
                              type="checkbox"
                              className="mt-0.5 h-4 w-4 accent-mint-600"
                              checked={checked}
                              disabled={!isCeo || isPending}
                              onChange={() => toggle(rank.rank, tool.name)}
                            />
                            <span className="text-[11px] text-ink-3">
                              {checked ? "Challenge gate" : "Standard"}
                            </span>
                          </label>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onSave}
            disabled={!isCeo || isPending}
            className="rounded-lg bg-mint-700 px-3 py-2 text-[13px] font-semibold text-white hover:bg-mint-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isPending ? "Saving…" : "Save chat tool gates"}
          </button>
          {!isCeo && !demoMode && (
            <p className="text-[12px] text-ink-3">Only the owner CEO can change chat tool gates.</p>
          )}
          {demoMode && !isCeo && (
            <p className="text-[12px] text-ink-3">Demo mode: sign in as the owner CEO to change chat tool gates.</p>
          )}
          {status.kind === "ok" && <p className="text-[12px] font-medium text-mint-700">{status.message}</p>}
          {status.kind === "error" && <p className="text-[12px] font-medium text-clay-700">{status.message}</p>}
        </div>
      </section>

      <section className="card space-y-2 p-4">
        <h2 className="font-display text-[15px] font-bold">Available tools</h2>
        <ul className="grid gap-2 md:grid-cols-2">
          {tools.map((tool) => (
            <li key={tool.name} className="rounded-xl bg-paper p-3 ring-1 ring-line">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[12px] font-semibold text-ink">{tool.name}</span>
                <Chip tone={tool.risk === "read" ? "mint" : "sun"}>{tool.risk}</Chip>
                <Chip tone="neutral">{tool.capability}</Chip>
              </div>
              <p className="mt-1 text-[12px] text-ink-2">{tool.description}</p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
