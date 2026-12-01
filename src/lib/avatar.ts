export const GENDERS = {
  feminine: "Feminine",
  masculine: "Masculine",
  neutral: "Neutral",
} as const;
export type Gender = keyof typeof GENDERS;

type Hair = "crop" | "bob" | "sweep" | "bun";
type Cut = "jacket" | "tunic" | "shirt";
function look(
  id: string,
  label: string,
  affinity: Gender,
  skin: number,
  hair: number,
  build: number,
  height: number,
  hairstyle: Hair,
  cut: Cut,
) {
  return { id, label, affinity, skin, hair, build, height, hairstyle, cut };
}

// Keep order stable: automatic looks and the demo desk spread depend on it.
export const AVATAR_LOOKS = [
  look(
    "reed",
    "Reed",
    "neutral",
    0xae7354,
    0x352922,
    0.43,
    1.76,
    "crop",
    "jacket",
  ),
  look(
    "aspen",
    "Aspen",
    "masculine",
    0xe1aa83,
    0x724128,
    0.47,
    1.78,
    "sweep",
    "shirt",
  ),
  look(
    "sorrel",
    "Sorrel",
    "feminine",
    0x88583e,
    0x2e2328,
    0.44,
    1.74,
    "bun",
    "tunic",
  ),
  look(
    "birch",
    "Birch",
    "neutral",
    0xecc4a3,
    0xb08b59,
    0.46,
    1.72,
    "bob",
    "jacket",
  ),
  look(
    "cedar",
    "Cedar",
    "masculine",
    0x925e46,
    0x403531,
    0.49,
    1.75,
    "crop",
    "shirt",
  ),
  look(
    "maple",
    "Maple",
    "feminine",
    0xd59a76,
    0x834831,
    0.42,
    1.77,
    "bob",
    "tunic",
  ),
  look(
    "sage",
    "Sage",
    "neutral",
    0xbd8566,
    0x68605d,
    0.45,
    1.73,
    "sweep",
    "jacket",
  ),
  look(
    "willow",
    "Willow",
    "feminine",
    0xf0c39c,
    0x43302a,
    0.48,
    1.76,
    "bun",
    "shirt",
  ),
] as const;

export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function isValidHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOR_RE.test(value.trim());
}

export function normalizeHexColor(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return HEX_COLOR_RE.test(trimmed) ? trimmed.toLowerCase() : fallback;
}

export function hexToInt(hex: string, fallback = 0x3b82f6): number {
  const normalized = normalizeHexColor(hex, "");
  return normalized ? Number.parseInt(normalized.slice(1), 16) : fallback;
}

export function intToHex(n: number): string {
  return `#${(n >>> 0 & 0xffffff).toString(16).padStart(6, "0")}`;
}

export function defaultShirtColorForTier(tier: string | undefined): string {
  switch (tier) {
    case "c_level":
      return "#1f3b33";
    case "management":
      return "#3d7c86";
    case "security":
      return "#26334d";
    case "concierge":
      return "#e6f4ee";
    default:
      return "#3b82f6";
  }
}

export function validateAvatarInput(gender: unknown, avatar: unknown) {
  if (typeof gender !== "string" || !Object.hasOwn(GENDERS, gender))
    return "Choose feminine, masculine or neutral for this bot.";
  if (avatar !== "" && !AVATAR_LOOKS.some((l) => l.id === avatar))
    return "Choose an available voxel look or Automatic for this bot.";
  return null;
}

export function validateAgentColors(colors: {
  shirtColor?: unknown;
  hairColor?: unknown;
  accent?: unknown;
}) {
  if (colors.shirtColor !== undefined && !isValidHexColor(colors.shirtColor)) {
    return "Choose a valid hex colour for Shirt.";
  }
  if (colors.hairColor !== undefined && !isValidHexColor(colors.hairColor)) {
    return "Choose a valid hex colour for Hair.";
  }
  if (colors.accent !== undefined && !isValidHexColor(colors.accent)) {
    return "Choose a valid hex colour for Tie.";
  }
  return null;
}

export function resolveAvatar(agent: {
  id: number;
  avatar: string;
  gender: string;
  hairColor?: string;
}) {
  const look =
    AVATAR_LOOKS.find((l) => l.id === agent.avatar) ??
    AVATAR_LOOKS[Math.abs(agent.id - 1) % AVATAR_LOOKS.length];
  const shape =
    agent.gender === "masculine"
      ? 1.06
      : agent.gender === "feminine"
        ? 0.94
        : 1;
  const hair = isValidHexColor(agent.hairColor)
    ? hexToInt(agent.hairColor, look.hair)
    : look.hair;
  return { ...look, hair, shoulders: look.build * shape, face: 0.35 * shape };
}

function mixHex(aHex: string, bHex: string, t: number): string {
  const a = hexToInt(aHex, 0x3b82f6);
  const b = hexToInt(bHex, 0xe8f5ef);
  const ar = (a >> 16) & 0xff;
  const ag = (a >> 8) & 0xff;
  const ab = a & 0xff;
  const br = (b >> 16) & 0xff;
  const bg = (b >> 8) & 0xff;
  const bb = b & 0xff;
  const r = Math.round(ar + (br - ar) * t);
  const g = Math.round(ag + (bg - ag) * t);
  const bl = Math.round(ab + (bb - ab) * t);
  return intToHex((r << 16) | (g << 8) | bl);
}

/**
 * Resolves the Shirt / Hair / Tie hex colours for a bot, honouring active dress-code
 * calendar overrides on the Shirt material while keeping individual Hair & Tie colours.
 */
export function resolveBotOutfitColors(
  agent: {
    id: number;
    avatar: string;
    gender: string;
    tier?: string;
    accent?: string;
    shirtColor?: string;
    hairColor?: string;
  },
  dressStyle?: string,
): { shirt: string; hair: string; tie: string } {
  const look = resolveAvatar(agent);
  const baseShirt = normalizeHexColor(
    agent.shirtColor,
    defaultShirtColorForTier(agent.tier),
  );
  const tie = normalizeHexColor(agent.accent, "#4fcb9b");
  const hair = normalizeHexColor(agent.hairColor, intToHex(look.hair));

  let shirt = baseShirt;
  if (dressStyle === "formal") {
    shirt = "#26334d";
  } else if (dressStyle === "team_color") {
    shirt = tie;
  } else if (dressStyle === "casual") {
    shirt = mixHex(baseShirt, "#e8f5ef", 0.38);
  }

  return { shirt, hair, tie };
}
