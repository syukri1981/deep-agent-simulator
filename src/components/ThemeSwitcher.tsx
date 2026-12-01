"use client";

import { Check, Palette, Shuffle, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { applyTheme, DEFAULT_THEME, readTheme, saveTheme, type ThemeSettings } from "@/lib/theme";

const OPTIONS: { id: ThemeSettings["theme"]; label: string; detail: string }[] = [
  { id: "dark", label: "Dark purple", detail: "A calm, immersive workspace" },
  { id: "light", label: "Light purple", detail: "Soft and luminous" },
  { id: "custom", label: "Custom color", detail: "Make it yours" },
  { id: "contrast", label: "Random high contrast", detail: "Bold color, clear text" },
];

export function ThemeSwitcher({ placement = "default" }: { placement?: "default" | "header" } = {}) {
  const [settings, setSettings] = useState<ThemeSettings>(DEFAULT_THEME);
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const sync = (event: Event) => {
      const next = event instanceof CustomEvent ? event.detail as ThemeSettings : readTheme();
      setSettings(next);
      applyTheme(next);
    };
    sync(new Event("init"));
    window.addEventListener("radof-theme", sync);
    window.addEventListener("storage", sync);
    return () => { window.removeEventListener("radof-theme", sync); window.removeEventListener("storage", sync); };
  }, []);

  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") { setOpen(false); container.current?.querySelector<HTMLButtonElement>("button")?.focus(); }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", dismiss); document.removeEventListener("keydown", escape); };
  }, [open]);

  function update(next: ThemeSettings) {
    setSettings(next);
    applyTheme(next);
    saveTheme(next);
    window.dispatchEvent(new CustomEvent("radof-theme", { detail: next }));
  }

  return (
    <div ref={container} className={`relative ${placement === "header" ? "theme-switcher-header z-50" : ""}`}>
      <button type="button" aria-label="Appearance settings" aria-expanded={open} onClick={() => setOpen(!open)} className="theme-trigger" title="Appearance settings">
        <Palette size={20} aria-hidden="true" /><span className="hidden lg:block">Theme</span>
      </button>
      {open && <section aria-label="Appearance settings" className="theme-popover">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div><p className="eyebrow">Make it yours</p><h2 className="mt-1 font-display text-lg font-bold">Appearance</h2></div>
          <button type="button" className="theme-close" aria-label="Close appearance settings" onClick={() => setOpen(false)}><X size={18} /></button>
        </div>
        <fieldset>
          <legend className="sr-only">Choose a theme</legend>
          <div className="space-y-1.5">
            {OPTIONS.map(option => <label key={option.id} className={`theme-option ${settings.theme === option.id ? "theme-option-active" : ""}`}>
              <input type="radio" name="theme" value={option.id} checked={settings.theme === option.id} onChange={() => update({ ...settings, theme: option.id, randomHue: option.id === "contrast" ? Math.floor(Math.random() * 360) : settings.randomHue })} />
              <span className={`theme-swatch theme-swatch-${option.id}`} aria-hidden="true" />
              <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{option.label}</span><span className="block text-xs text-ink-3">{option.detail}</span></span>
              {settings.theme === option.id && <Check size={17} aria-hidden="true" />}
            </label>)}
          </div>
        </fieldset>
        {settings.theme === "custom" && <div className="mt-4 rounded-xl border border-line bg-paper p-3">
          <label htmlFor="theme-color" className="flex items-center justify-between gap-3 text-sm font-semibold">Your color <input id="theme-color" type="color" value={settings.customColor} onChange={event => update({ ...settings, customColor: event.target.value })} className="h-10 w-14 cursor-pointer rounded-lg border border-line-2 bg-surface p-1" /></label>
          <p className="mt-1 text-xs leading-relaxed text-ink-3">Your color sets the palette hue; shades are adjusted for readability.</p>
        </div>}
        {settings.theme === "contrast" && <button type="button" className="btn btn-outline btn-sm mt-4 w-full" onClick={() => update({ ...settings, randomHue: (settings.randomHue + 35 + Math.floor(Math.random() * 290)) % 360 })}><Shuffle size={15} aria-hidden="true" /> Shuffle color</button>}
        <p className="mt-4 text-xs text-ink-3">Saved on this device · RADOF-Ai 1.0.0</p>
      </section>}
    </div>
  );
}
