import type { ActivityKind } from "./schedule";

export type BotAnim = "Idle" | "Walk" | "Talk" | "Typing";

export const DEFAULT_BOT_GLB_URL = "/glb/voxel_bot.glb";
export const FEMININE_BOT_GLB_URL = "/glb/voxel_bot_feminine.glb";

export function resolveBotGlbUrl(
  agent: { gender?: string },
  overrideUrl?: string | null,
): string {
  if (overrideUrl) return overrideUrl;
  return agent.gender === "feminine"
    ? FEMININE_BOT_GLB_URL
    : DEFAULT_BOT_GLB_URL;
}

export const ANIM_ORDER: readonly BotAnim[] = ["Idle", "Walk", "Talk", "Typing"];

export const CLIP_PATTERNS: Record<BotAnim, RegExp> = {
  Idle: /idle|stand|breath/i,
  Walk: /walk|run|locomot/i,
  Talk: /talk|speak|wave|yes|gesture/i,
  Typing: /typ|work|punch|use/i,
};

/**
 * Matches animation clips by exact name first, then by reference regex patterns,
 * falling back to Idle or the first available clip for custom GLBs.
 */
export function matchBotClips<T extends { name: string }>(
  clips: readonly T[],
): Partial<Record<BotAnim, T>> {
  const matched: Partial<Record<BotAnim, T>> = {};
  if (!clips.length) return matched;

  for (const anim of ANIM_ORDER) {
    const exact = clips.find(
      (clip) => clip.name.trim().toLowerCase() === anim.toLowerCase(),
    );
    if (exact) {
      matched[anim] = exact;
      continue;
    }
    const regex = clips.find((clip) => CLIP_PATTERNS[anim].test(clip.name));
    if (regex) matched[anim] = regex;
  }

  const fallback = matched.Idle ?? clips[0];
  for (const anim of ANIM_ORDER) {
    if (!matched[anim]) matched[anim] = fallback;
  }
  return matched;
}

/**
 * Maps a bot's live movement, schedule activity, active chat state, user selection,
 * and tour narration to one of the four voxel bot animation states.
 * When selected (clicked) while working at a workstation, the bot stands up (`Idle`,
 * or `Talk` if a chat panel is open) so `Typing` smoothly blends sit-to-stand.
 */
export function resolveActivityAnim(opts: {
  activityKind: ActivityKind;
  moving: boolean;
  isChatting?: boolean;
  isTourSpeaking?: boolean;
  isSelected?: boolean;
  microAnim?: BotAnim | null;
}): BotAnim {
  if (opts.moving) return "Walk";
  if (opts.isChatting || opts.isTourSpeaking) return "Talk";
  if (opts.microAnim) return opts.microAnim;
  switch (opts.activityKind) {
    case "work":
    case "overtime":
    case "return":
      // Seated on the office chair typing at the laptop unless clicked/selected by the user.
      return opts.isSelected ? "Idle" : "Typing";
    case "scrum":
    case "meeting":
    case "huddle":
    case "chat":
    case "summon":
    case "walkabout":
      return "Talk";
    case "wander":
    case "walk":
    case "breakfast":
    case "lunch":
    case "dinner":
    case "smoke":
    case "post":
    case "off":
      return "Idle";
  }
}

export function computeAnimTimeScale(opts: {
  anim: BotAnim;
  simSpeed: number;
  walkSpeed: number;
  isChatting?: boolean;
  isTourSpeaking?: boolean;
  isSelected?: boolean;
  reducedMotion?: boolean;
}): number {
  if (opts.reducedMotion) return 0;
  if (opts.anim === "Walk") {
    return opts.walkSpeed <= 0
      ? 0
      : Math.min(3.5, Math.max(0.6, opts.walkSpeed / 2.6));
  }
  // Keep standing/talking/chat animations alive even if replay clock is paused while inspecting a bot.
  if (opts.isChatting || opts.isTourSpeaking || opts.isSelected) return 1;
  if (opts.simSpeed <= 0) return 0;
  return opts.simSpeed > 1 ? 1.25 : 1;
}
