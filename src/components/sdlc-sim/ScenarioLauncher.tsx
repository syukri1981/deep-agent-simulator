"use client";

import { AlertTriangle, ArrowRight, Bug, GitPullRequest, Plus, Rocket, Sparkles, Ticket, Zap } from "lucide-react";
import { useState } from "react";
import { SCENARIOS } from "@/lib/sdlc-sim/scenarios";
import { GATE_ORDER, type ScenarioDefinition } from "@/lib/sdlc-sim/types";
import { Chip } from "./primitives";

const ACCENT: Record<ScenarioDefinition["accent"], { text: string; border: string; bg: string; dot: string }> = {
  mint: { text: "#7ee2b8", border: "rgba(53,211,154,0.35)", bg: "rgba(53,211,154,0.06)", dot: "#35d39a" },
  sun: { text: "#ffce93", border: "rgba(255,165,61,0.35)", bg: "rgba(255,165,61,0.06)", dot: "#ffa53d" },
  clay: { text: "#ff9b9b", border: "rgba(255,107,107,0.35)", bg: "rgba(255,107,107,0.06)", dot: "#ff6b6b" },
  plum: { text: "#c8a2ff", border: "rgba(181,140,255,0.35)", bg: "rgba(181,140,255,0.06)", dot: "#b58cff" },
};

function gateListFor(scenario: ScenarioDefinition) {
  const fast = scenario.classification.riskTriggers
    ? !Object.values(scenario.classification.riskTriggers).some(Boolean)
    : false;
  const gates = GATE_ORDER[fast ? "fast" : "full"];
  return scenario.features.shellGate ? [...gates, "shellGate" as const] : gates;
}

export function ScenarioLauncher({
  active,
  onSelect,
  onCustom,
  compact = false,
}: {
  active: ScenarioDefinition;
  onSelect: (scenario: ScenarioDefinition) => void;
  onCustom: () => void;
  compact?: boolean;
}) {
  if (compact) {
    return (
      <div className="flex flex-wrap items-center gap-1">
        {SCENARIOS.map((scenario) => {
          const accent = ACCENT[scenario.accent];
          const isActive = scenario.id === active.id;
          return (
            <button
              key={scenario.id}
              onClick={() => onSelect(scenario)}
              className="flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[10.5px] font-semibold transition-colors"
              style={{
                borderColor: isActive ? accent.border : "#242b3a",
                background: isActive ? accent.bg : "transparent",
                color: isActive ? accent.text : "#8b96ac",
              }}
              title={scenario.headline}
            >
              <span className="size-[5px] rounded-full" style={{ background: isActive ? accent.dot : "#3b465e" }} aria-hidden="true" />
              {scenario.shortLabel}
            </button>
          );
        })}
        <button
          onClick={onCustom}
          className="flex items-center gap-1 rounded-lg border border-[#242b3a] px-2 py-1 text-[10.5px] font-semibold text-[#8b96ac] transition-colors hover:border-[#3b465e] hover:text-[#e8ecf5]"
        >
          <Plus size={10} /> Custom
        </button>
      </div>
    );
  }

  return (
    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
      {SCENARIOS.map((scenario) => {
        const accent = ACCENT[scenario.accent];
        const isActive = scenario.id === active.id;
        const Icon = scenario.id === "scenario-a" ? Rocket : scenario.id === "scenario-b" ? Zap : scenario.id === "scenario-c" ? AlertTriangle : GitPullRequest;
        return (
          <button
            key={scenario.id}
            onClick={() => onSelect(scenario)}
            className="group relative flex flex-col gap-1.5 rounded-xl border p-2.5 text-left transition-all"
            style={{
              borderColor: isActive ? accent.border : "#1d2230",
              background: isActive ? accent.bg : "#0d0f15",
            }}
          >
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <span className="grid size-5 place-items-center rounded" style={{ background: `${accent.dot}1a`, color: accent.dot }}>
                  <Icon size={11} aria-hidden="true" />
                </span>
                <span className="text-[11px] font-semibold text-[#e8ecf5]">{scenario.label}</span>
              </span>
              {isActive && <span className="size-1.5 rounded-full sdlc-blink" style={{ background: accent.dot }} aria-hidden="true" />}
            </div>
            <p className="text-[10.5px] leading-snug text-[#9aa4bb]">{scenario.headline}</p>
            <p className="text-[10px] leading-snug text-[#5a6478]">{scenario.description}</p>
            <div className="mt-auto flex flex-wrap items-center gap-1 pt-1">
              <Chip tone="neutral">{scenario.classification.classifiedChangeType}</Chip>
              <Chip tone={scenario.classification.riskTier === "CRITICAL" ? "danger" : scenario.classification.riskTier === "HIGH" ? "warn" : scenario.classification.riskTier === "MEDIUM" ? "accent" : "success"}>
                {scenario.classification.riskTier}
              </Chip>
              <span className="sdlc-mono flex items-center gap-1 text-[9px] text-[#4a5470]">
                {gateListFor(scenario).join(" → ")}
              </span>
            </div>
          </button>
        );
      })}
      <button
        onClick={onCustom}
        className="flex flex-col gap-1.5 rounded-xl border border-dashed border-[#2a3242] p-2.5 text-left transition-colors hover:border-[#3b465e] hover:bg-[#0f1218]"
      >
        <span className="flex items-center gap-1.5">
          <span className="grid size-5 place-items-center rounded bg-[#161a24] text-[#8bd5ff]"><Ticket size={11} aria-hidden="true" /></span>
          <span className="text-[11px] font-semibold text-[#e8ecf5]">Custom Jira ticket</span>
        </span>
        <p className="text-[10.5px] leading-snug text-[#9aa4bb]">Paste any ticket. The same Zod classifier infers triggers, risk tier and routing.</p>
        <span className="mt-auto flex items-center gap-1 text-[10px] font-semibold text-[#8bd5ff]">
          <Sparkles size={10} /> Open composer <ArrowRight size={10} />
        </span>
      </button>
    </div>
  );
}

export function scenarioAccent(accent: ScenarioDefinition["accent"]) {
  return ACCENT[accent];
}
