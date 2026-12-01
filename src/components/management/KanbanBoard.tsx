/**
 * The pull-based board for Lean/Kanban (and the delivery half of a Hybrid run).
 *
 * Columns are the real task statuses; the work-in-progress limits come from the style
 * metadata, so a breach is visible as a warning instead of hidden in the data.
 */
import { AlertTriangle } from "lucide-react";
import type { KanbanCard, KanbanModel } from "@/lib/management";
import { BotAvatar, Chip } from "@/components/ui";
import type { AgentDTO } from "@/lib/types";

const COLUMN_ACCENT: Record<string, string> = {
  todo: "border-t-line-2",
  in_progress: "border-t-plum-500",
  review: "border-t-lake-500",
  blocked: "border-t-clay-500",
  done: "border-t-mint-500",
};

function Card({ card, agent }: { card: KanbanCard; agent?: AgentDTO }) {
  return (
    <li className="rounded-xl border border-line bg-surface p-2.5 shadow-card">
      <p className="text-[12px] leading-snug font-semibold">{card.title}</p>
      <div className="mt-1.5 flex items-center justify-between gap-2">
        <span className="rounded bg-paper px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-2 ring-1 ring-line ring-inset">
          {card.projectCode}
        </span>
        <span className="flex items-center gap-1.5 text-[10px] text-ink-3">
          <span className="font-mono">{card.points} pts</span>
          {agent ? <BotAvatar agent={agent} size={16} /> : <span>unassigned</span>}
        </span>
      </div>
    </li>
  );
}

export function KanbanBoard({
  model,
  agents,
  compact = false,
}: {
  model: KanbanModel;
  agents: AgentDTO[];
  compact?: boolean;
}) {
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="eyebrow">Flow board</p>
        <span className="flex flex-wrap items-center gap-1.5">
          <Chip tone="neutral">{model.totalCards} cards</Chip>
          <Chip tone={model.blockedCards ? "clay" : "mint"} dot={model.blockedCards > 0}>
            {model.blockedCards} blocked
          </Chip>
          <Chip tone="mint">{model.flowPercent}% of points done</Chip>
        </span>
      </div>

      {model.breaches.length > 0 && (
        <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-sun-100 px-2.5 py-2 text-[11px] leading-relaxed font-medium text-sun-800">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
          WIP limit breached in {model.breaches.map((breach) => `${breach.count}/${breach.limit} ${breach.status.replace("_", " ")}`).join(", ")}. Stop starting and start finishing.
        </p>
      )}

      <div className="mt-3 overflow-x-auto pb-1">
        <div className={`flex gap-2 ${compact ? "min-w-[560px]" : "min-w-[820px]"}`}>
          {model.columns.map((column) => {
            const over = column.limit !== null && column.cards.length > column.limit;
            return (
              <section
                key={column.status}
                aria-label={column.label}
                className={`flex-1 basis-0 rounded-xl border border-line border-t-2 bg-paper p-2 ${COLUMN_ACCENT[column.status]}`}
              >
                <header className="flex items-baseline justify-between gap-1 px-0.5">
                  <h4 className="text-[11px] font-bold tracking-wide uppercase text-ink-2">{column.label}</h4>
                  <span className={`font-mono text-[10px] font-semibold ${over ? "text-clay-800" : "text-ink-3"}`}>
                    {column.cards.length}
                    {column.limit !== null ? `/${column.limit}` : ""}
                  </span>
                </header>
                {column.limit !== null && (
                  <p className="px-0.5 text-[9px] tracking-wide uppercase text-ink-3">WIP limit {column.limit}</p>
                )}
                <ul className="mt-1.5 space-y-1.5">
                  {column.cards.length === 0 ? (
                    <li className="rounded-lg border border-dashed border-line-2 px-2 py-3 text-center text-[10px] text-ink-3">
                      Nothing here
                    </li>
                  ) : (
                    column.cards
                      .slice(0, compact ? 4 : 8)
                      .map((card) => <Card key={card.key} card={card} agent={agents.find((agent) => agent.id === card.assigneeId)} />)
                  )}
                  {column.cards.length > (compact ? 4 : 8) && (
                    <li className="px-1 text-[10px] font-semibold text-ink-3">
                      +{column.cards.length - (compact ? 4 : 8)} more in this column
                    </li>
                  )}
                </ul>
              </section>
            );
          })}
        </div>
      </div>

      <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
        Cards are real project tasks. The WIP limits are the style&apos;s policy; a column over its limit is flagged rather than blocked, so management sees the pressure on the flow.
      </p>
    </div>
  );
}
