import type { Metadata } from "next";
import { SimulatorWorkspace } from "@/components/sdlc-sim/SimulatorWorkspace";
import "../sdlc-simulator.css";

export const metadata: Metadata = {
  title: "SDLC Governance Simulator",
  description:
    "Interactive simulator of an enterprise SDLC governance graph built on LangChain, LangGraph, DeepAgents and LangSmith, with human-in-the-loop interrupt gates and a delegated coding subgraph.",
};

/**
 * The simulator is fully client-side: it owns its state machine in the browser so a run
 * survives navigation within the tab without touching the KIRIN database. It intentionally
 * sits outside the staff route group so it can use its own observability-IDE chrome.
 */
export default function SdlcSimulatorPage() {
  return <SimulatorWorkspace />;
}
