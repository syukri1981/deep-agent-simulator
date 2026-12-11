"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { SdlcSimulator } from "./engine";
import { SCENARIOS } from "./scenarios";
import { DEFAULT_MODEL_ENDPOINT, type ModelEndpointConfig, type ScenarioDefinition, type SimulationSnapshot } from "./types";

const SELF_HEALING_KEY = "kirin-sdlc-selfhealing";
const ENDPOINT_KEY = "kirin-sdlc-endpoint";

/**
 * Binds the simulator instance to React.
 *
 * The engine is created during render (it is a plain object, not a resource) and lives in a
 * ref so a re-render never restarts a run. External-store subscription keeps every panel in
 * sync from a single snapshot, which is what makes stepping deterministic in tests too.
 */
export function useSdlcSimulator() {
  // Lazy state (not a ref) so the instance is created exactly once and is safe to read
  // during render without tripping the react-hooks/refs rule.
  const [simulator] = useState(
    () =>
      new SdlcSimulator({
        scenario: SCENARIOS[0],
        config: readEndpoint(),
        speed: 1,
        selfHealing: readSelfHealing(),
      }),
  );
  const snapshot = useSyncExternalStore(simulator.subscribe, simulator.getSnapshot, simulator.getSnapshot);

  const [speed, setSpeedState] = useState<1 | 2>(1);
  const [selfHealing, setSelfHealingState] = useState(readSelfHealing);
  const [endpoint, setEndpointState] = useState<ModelEndpointConfig>(() => readEndpoint());
  const [customScenario, setCustomScenario] = useState<ScenarioDefinition | null>(null);

  // Keep the engine's clock and mode aligned with the controls without re-creating it.
  useEffect(() => { simulator.setSpeed(speed); }, [simulator, speed]);
  useEffect(() => { simulator.updateConfig(endpoint); }, [simulator, endpoint]);

  useEffect(() => () => { simulator.pause(); }, [simulator]);

  const play = useCallback(async () => { await simulator.play(); }, [simulator]);
  const pause = useCallback(() => simulator.pause(), [simulator]);
  const step = useCallback(async () => { await simulator.stepOnce(); }, [simulator]);
  const reset = useCallback(() => simulator.reset({ selfHealing }), [simulator, selfHealing]);
  const resume = useCallback(async (decision: Parameters<SdlcSimulator["resume"]>[0], notes: string) => {
    await simulator.resume(decision, notes);
  }, [simulator]);
  const travel = useCallback((checkpointId: string) => simulator.travelTo(checkpointId), [simulator]);

  const selectScenario = useCallback((scenario: ScenarioDefinition) => {
    setCustomScenario(scenario.custom ? scenario : null);
    simulator.reset({ scenario, selfHealing });
  }, [simulator, selfHealing]);

  const applyEndpoint = useCallback((config: ModelEndpointConfig) => {
    setEndpointState(config);
    writeEndpoint(config);
    simulator.updateConfig(config);
  }, [simulator]);

  const setSelfHealing = useCallback((enabled: boolean) => {
    setSelfHealingState(enabled);
    writeSelfHealing(enabled);
    simulator.setSelfHealing(enabled);
  }, [simulator]);

  const setSpeed = useCallback((next: 1 | 2) => { setSpeedState(next); simulator.setSpeed(next); }, [simulator]);

  return {
    simulator,
    snapshot,
    speed,
    setSpeed,
    selfHealing,
    setSelfHealing,
    endpoint,
    applyEndpoint,
    customScenario,
    selectScenario,
    play,
    pause,
    step,
    reset,
    resume,
    travel,
  };
}

function readSelfHealing(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(SELF_HEALING_KEY) !== "0";
  } catch {
    return true;
  }
}

/**
 * Persists endpoint *preferences* only. The API key is deliberately excluded: it lives in
 * React state for the lifetime of the tab and is never written to storage.
 */
function readEndpoint(): ModelEndpointConfig {
  if (typeof window === "undefined") return DEFAULT_MODEL_ENDPOINT;
  try {
    const raw = window.localStorage.getItem(ENDPOINT_KEY);
    if (!raw) return DEFAULT_MODEL_ENDPOINT;
    const parsed = JSON.parse(raw) as Partial<ModelEndpointConfig>;
    return {
      ...DEFAULT_MODEL_ENDPOINT,
      mode: parsed.mode === "live" ? "live" : "simulation",
      transport: parsed.transport === "direct" ? "direct" : "proxy",
      baseUrl: typeof parsed.baseUrl === "string" ? parsed.baseUrl : DEFAULT_MODEL_ENDPOINT.baseUrl,
      model: typeof parsed.model === "string" ? parsed.model : DEFAULT_MODEL_ENDPOINT.model,
      subagentBaseUrl: typeof parsed.subagentBaseUrl === "string" ? parsed.subagentBaseUrl : DEFAULT_MODEL_ENDPOINT.subagentBaseUrl,
      subagentModel: typeof parsed.subagentModel === "string" ? parsed.subagentModel : DEFAULT_MODEL_ENDPOINT.subagentModel,
      temperature: typeof parsed.temperature === "number" ? parsed.temperature : DEFAULT_MODEL_ENDPOINT.temperature,
      apiKey: "",
    };
  } catch {
    return DEFAULT_MODEL_ENDPOINT;
  }
}

function writeEndpoint(config: ModelEndpointConfig) {
  try {
    const { apiKey: _apiKey, ...rest } = config;
    window.localStorage.setItem(ENDPOINT_KEY, JSON.stringify(rest));
  } catch {
    // Preferences are cosmetic; the in-memory config still applies for this tab.
  }
}

function writeSelfHealing(enabled: boolean) {
  try {
    window.localStorage.setItem(SELF_HEALING_KEY, enabled ? "1" : "0");
  } catch {
    // Preference is cosmetic; the in-memory value still applies for this tab.
  }
}

export type SimulatorHandle = ReturnType<typeof useSdlcSimulator>;
export type { SimulationSnapshot };
