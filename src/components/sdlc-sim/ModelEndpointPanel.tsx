"use client";

import { Bot, Check, Cpu, Eye, EyeOff, KeyRound, ServerCog, ShieldCheck, Sparkles, TriangleAlert, X } from "lucide-react";
import { useState } from "react";
import { probeEndpoint } from "@/lib/sdlc-sim/live-reasoning";
import { DEFAULT_MODEL_ENDPOINT, SIM_LIVE_MODEL_SUGGESTIONS, type ModelEndpointConfig } from "@/lib/sdlc-sim/types";

/**
 * Endpoint configuration.
 *
 * Two independent endpoints are supported: the parent orchestrator (triage, scope guard,
 * packaging) and the delegated coding sub-agents, which are commonly pointed at a cheaper
 * model. Simulation mode never leaves the browser.
 */
export function ModelEndpointPanel({
  config,
  onSave,
  onClose,
}: {
  config: ModelEndpointConfig;
  onSave: (config: ModelEndpointConfig) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<ModelEndpointConfig>(config);
  const [showKey, setShowKey] = useState(false);
  const [probe, setProbe] = useState<{ state: "idle" | "testing" | "ok" | "error"; detail: string }>({ state: "idle", detail: "" });

  const update = <K extends keyof ModelEndpointConfig>(key: K, value: ModelEndpointConfig[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const testEndpoint = async () => {
    setProbe({ state: "testing", detail: "" });
    const result = await probeEndpoint(draft, draft.apiKey);
    setProbe(result.ok ? { state: "ok", detail: result.detail } : { state: "error", detail: result.detail });
  };

  const live = draft.mode === "live";
  const keyMissing = live && !draft.apiKey.trim();

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-3 backdrop-blur-sm sm:items-center" role="dialog" aria-modal="true" aria-labelledby="endpoint-title">
      <div className="sdlc-panel my-auto w-full max-w-2xl">
        <div className="flex items-center justify-between gap-2 border-b border-[#1d2230] px-3 py-2.5">
          <div>
            <h2 id="endpoint-title" className="flex items-center gap-1.5 text-[13px] font-semibold text-[#e8ecf5]">
              <ServerCog size={13} className="text-[#8bd5ff]" /> AI endpoint configuration
            </h2>
            <p className="mt-0.5 text-[10.5px] text-[#67718a]">Parent orchestrator and delegated sub-agents can use different Gemini-compatible endpoints.</p>
          </div>
          <button onClick={onClose} className="sdlc-btn sdlc-btn-ghost !h-7 !px-1.5" aria-label="Close endpoint configuration">
            <X size={14} />
          </button>
        </div>

        <div className="space-y-3 px-3 py-3">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={() => update("mode", "simulation")}
              className={`rounded-lg border p-2 text-left transition-colors ${!live ? "border-[#1f5c45] bg-[#0f3a2c]" : "border-[#242b3a] bg-[#0e1117] hover:border-[#3b465e]"}`}
            >
              <p className={`flex items-center gap-1 text-[11px] font-semibold ${!live ? "text-[#7ee2b8]" : "text-[#c3cbdb]"}`}>
                <Sparkles size={11} /> Deterministic simulation
              </p>
              <p className="mt-0.5 text-[10px] leading-snug text-[#67718a]">Full authored reasoning, zero configuration, nothing leaves the browser.</p>
            </button>
            <button
              onClick={() => update("mode", "live")}
              className={`rounded-lg border p-2 text-left transition-colors ${live ? "border-[#254a6e] bg-[#12293f]" : "border-[#242b3a] bg-[#0e1117] hover:border-[#3b465e]"}`}
            >
              <p className={`flex items-center gap-1 text-[11px] font-semibold ${live ? "text-[#8bd5ff]" : "text-[#c3cbdb]"}`}>
                <Cpu size={11} /> Live Gemini reasoning
              </p>
              <p className="mt-0.5 text-[10px] leading-snug text-[#67718a]">Node narration is rewritten by your endpoint; artifacts stay deterministic.</p>
            </button>
          </div>

          <div className={live ? "" : "pointer-events-none opacity-45"}>
            <div className="mb-2 rounded-lg border border-[#1d2230] bg-[#0a0d13] p-2">
              <span className="mb-1 flex items-center gap-1 text-[9.5px] font-semibold tracking-[0.1em] text-[#67718a] uppercase">
                <ShieldCheck size={9} /> transport
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  onClick={() => update("transport", "proxy")}
                  className={`rounded-md border px-2 py-1 text-left transition-colors ${draft.transport === "proxy" ? "border-[#254a6e] bg-[#12293f]" : "border-[#242b3a] hover:border-[#3b465e]"}`}
                >
                  <p className={`text-[10.5px] font-semibold ${draft.transport === "proxy" ? "text-[#8bd5ff]" : "text-[#c3cbdb]"}`}>same-origin proxy</p>
                  <p className="text-[9.5px] leading-snug text-[#5a6478]">Key stays in this tab; host is allow-listed server-side.</p>
                </button>
                <button
                  onClick={() => update("transport", "direct")}
                  className={`rounded-md border px-2 py-1 text-left transition-colors ${draft.transport === "direct" ? "border-[#254a6e] bg-[#12293f]" : "border-[#242b3a] hover:border-[#3b465e]"}`}
                >
                  <p className={`text-[10.5px] font-semibold ${draft.transport === "direct" ? "text-[#8bd5ff]" : "text-[#c3cbdb]"}`}>browser → Gemini</p>
                  <p className="text-[9.5px] leading-snug text-[#5a6478]">Use when the server has no outbound internet.</p>
                </button>
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-[9.5px] font-semibold tracking-[0.1em] text-[#67718a] uppercase">Parent base URL</span>
                <input value={draft.baseUrl} onChange={(e) => update("baseUrl", e.target.value)} className="sdlc-input sdlc-mono" placeholder="https://generativelanguage.googleapis.com/v1beta" />
              </label>
              <label className="block">
                <span className="mb-1 block text-[9.5px] font-semibold tracking-[0.1em] text-[#67718a] uppercase">Parent model</span>
                <input value={draft.model} onChange={(e) => update("model", e.target.value)} list="sdlc-models" className="sdlc-input sdlc-mono" />
              </label>
              <label className="block">
                <span className="mb-1 block text-[9.5px] font-semibold tracking-[0.1em] text-[#67718a] uppercase">Sub-agent base URL</span>
                <input value={draft.subagentBaseUrl} onChange={(e) => update("subagentBaseUrl", e.target.value)} className="sdlc-input sdlc-mono" />
              </label>
              <label className="block">
                <span className="mb-1 block text-[9.5px] font-semibold tracking-[0.1em] text-[#67718a] uppercase">Sub-agent model</span>
                <input value={draft.subagentModel} onChange={(e) => update("subagentModel", e.target.value)} list="sdlc-models" className="sdlc-input sdlc-mono" />
              </label>
            </div>
            <datalist id="sdlc-models">
              {SIM_LIVE_MODEL_SUGGESTIONS.map((model) => <option key={model} value={model} />)}
            </datalist>

            <label className="mt-2 block">
              <span className="mb-1 flex items-center gap-1 text-[9.5px] font-semibold tracking-[0.1em] text-[#67718a] uppercase">
                <KeyRound size={9} /> API key
              </span>
              <div className="flex gap-1.5">
                <div className="relative flex-1">
                  <input
                    type={showKey ? "text" : "password"}
                    value={draft.apiKey}
                    onChange={(e) => update("apiKey", e.target.value)}
                    className="sdlc-input sdlc-mono !pr-8"
                    placeholder="AIza…"
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((s) => !s)}
                    className="absolute top-1/2 right-1.5 -translate-y-1/2 text-[#67718a] hover:text-[#e8ecf5]"
                    aria-label={showKey ? "Hide API key" : "Show API key"}
                  >
                    {showKey ? <EyeOff size={13} /> : <Eye size={13} />}
                  </button>
                </div>
                <button onClick={testEndpoint} disabled={!draft.apiKey || probe.state === "testing"} className="sdlc-btn !h-[34px]">
                  {probe.state === "testing" ? <Bot size={12} className="animate-pulse" /> : <Check size={12} />} Test
                </button>
              </div>
              <span className="mt-1 block text-[9.5px] leading-snug text-[#4a5470]">
                Held in memory for this tab only and sent to the same-origin proxy route; never written to storage, the URL or the trace.
              </span>
            </label>

            <label className="mt-2 block">
              <span className="mb-1 flex items-center justify-between text-[9.5px] font-semibold tracking-[0.1em] text-[#67718a] uppercase">
                <span>temperature</span>
                <span className="sdlc-mono text-[#9aa4bb]">{draft.temperature.toFixed(2)}</span>
              </span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={draft.temperature}
                onChange={(e) => update("temperature", Number(e.target.value))}
                className="w-full accent-[#35d39a]"
              />
            </label>
          </div>

          {probe.state === "ok" && (
            <p className="flex items-start gap-1 rounded-md border border-[#1f5c45] bg-[#0f3a2c] px-2 py-1.5 text-[10.5px] text-[#7ee2b8]">
              <Check size={11} className="mt-[1px] shrink-0" /> Endpoint reachable — {probe.detail}
            </p>
          )}
          {probe.state === "error" && (
            <p className="flex items-start gap-1 rounded-md border border-[#7a2b2b] bg-[#3a1216] px-2 py-1.5 text-[10.5px] text-[#ff9b9b]">
              <TriangleAlert size={11} className="mt-[1px] shrink-0" /> {probe.detail}
            </p>
          )}
          {keyMissing && (
            <p className="flex items-start gap-1 rounded-md border border-[#6b4a12] bg-[#3d2a0b] px-2 py-1.5 text-[10.5px] text-[#ffce93]">
              <TriangleAlert size={11} className="mt-[1px] shrink-0" /> Live mode needs an API key. Without one the run falls back to simulation and says so in the stream.
            </p>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-[#1d2230] px-3 py-2">
          <button onClick={() => setDraft(DEFAULT_MODEL_ENDPOINT)} className="sdlc-btn sdlc-btn-ghost !text-[11px]">Reset to defaults</button>
          <div className="flex items-center gap-1.5">
            <button onClick={onClose} className="sdlc-btn">Cancel</button>
            <button onClick={() => { onSave(draft); onClose(); }} className="sdlc-btn sdlc-btn-primary" disabled={keyMissing}>
              <Check size={12} /> Apply endpoint
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
