export type ThemeSettings = {
  theme: "dark" | "light" | "custom" | "contrast";
  customColor: string;
  randomHue: number;
};

export const DEFAULT_THEME: ThemeSettings = { theme: "dark", customColor: "#8961d8", randomHue: 190 };
const KEY = "kirin-theme";

// Keep validation in one place for both the pre-hydration script and client updates.
export function normalizeTheme(value: unknown): ThemeSettings {
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return {
    theme: input.theme === "light" || input.theme === "custom" || input.theme === "contrast" ? input.theme : "dark",
    customColor: typeof input.customColor === "string" && /^#[0-9a-f]{6}$/i.test(input.customColor) ? input.customColor : "#8961d8",
    randomHue: typeof input.randomHue === "number" && Number.isFinite(input.randomHue) ? ((input.randomHue % 360) + 360) % 360 : 190,
  };
}

export function colorHue(hex: string): number {
  const r = parseInt(hex.slice(1, 3), 16) / 255, g = parseInt(hex.slice(3, 5), 16) / 255, b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
  if (!delta) return 260;
  const hue = max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return Math.round((hue * 60 + 360) % 360);
}

export function applyTheme(settings: ThemeSettings) {
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  root.style.setProperty("--theme-hue", String(settings.theme === "custom" ? colorHue(settings.customColor) : settings.theme === "contrast" ? settings.randomHue : 260));
}

export function readTheme(): ThemeSettings {
  try { return normalizeTheme(JSON.parse(localStorage.getItem(KEY) || "null")); } catch { return { ...DEFAULT_THEME }; }
}

export function saveTheme(settings: ThemeSettings) {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* The theme still applies for this session. */ }
}

// Executed before hydration to avoid a flash of the default theme. All values are validated.
export const themeInitScript = `try { const normalizeTheme = ${normalizeTheme.toString()}; const colorHue = ${colorHue.toString()}; const settings = normalizeTheme(JSON.parse(localStorage.getItem("kirin-theme") || "null")); const root = document.documentElement; root.dataset.theme = settings.theme; root.style.setProperty("--theme-hue", String(settings.theme === "custom" ? colorHue(settings.customColor) : settings.theme === "contrast" ? settings.randomHue : 260)); } catch (_) {}`;
