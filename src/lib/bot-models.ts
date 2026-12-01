"use client";

import { useSyncExternalStore } from "react";

export interface BotModelOverride {
  url: string;
  fileName: string;
}

export type BotModelMap = ReadonlyMap<number, BotModelOverride>;

const EMPTY_BOT_MODELS: BotModelMap = new Map();

let currentMap: Map<number, BotModelOverride> = new Map();
let snapshot: BotModelMap = EMPTY_BOT_MODELS;
const listeners = new Set<() => void>();

function notify() {
  snapshot = new Map(currentMap);
  for (const listener of listeners) listener();
}

export function isSupportedGlbFileName(fileName: string): boolean {
  return /\.(glb|gltf)$/i.test(fileName.trim());
}

export function getBotModelOverrides(): BotModelMap {
  return snapshot;
}

export function getBotModelOverride(agentId: number): BotModelOverride | undefined {
  return snapshot.get(agentId);
}

/**
 * Stores a custom `.glb`/`.gltf` model for one bot in browser memory for the current
 * session only (preserved across SPA route navigation, cleared on page reload).
 */
export function setBotModelOverride(agentId: number, file: File): BotModelOverride {
  if (!isSupportedGlbFileName(file.name)) {
    throw new Error("Choose a .glb or .gltf file.");
  }
  if (file.size <= 0) {
    throw new Error("The selected 3D model file is empty.");
  }
  const previous = currentMap.get(agentId);
  if (previous) URL.revokeObjectURL(previous.url);
  const next: BotModelOverride = {
    url: URL.createObjectURL(file),
    fileName: file.name,
  };
  currentMap.set(agentId, next);
  notify();
  return next;
}

export function clearBotModelOverride(agentId: number): void {
  const previous = currentMap.get(agentId);
  if (!previous) return;
  URL.revokeObjectURL(previous.url);
  currentMap.delete(agentId);
  notify();
}

export function subscribeBotModels(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useBotModelOverrides(): BotModelMap {
  return useSyncExternalStore(
    subscribeBotModels,
    getBotModelOverrides,
    () => EMPTY_BOT_MODELS,
  );
}
