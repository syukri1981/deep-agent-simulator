import { parseDocument } from "yaml";
import { isSkillSlug, MAX_SKILL_CATEGORY } from "../skills";
import { isSdlcPhaseKey } from "../sdlc";

const invalid = () => new Error("Invalid skill frontmatter or body.");
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const allowed = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).every((key) => keys.includes(key));
const bounded = (value: unknown, max: number): value is string => typeof value === "string" && !!value.trim() && value.length <= max;
const list = (value: unknown, check: (item: unknown) => boolean): value is string[] => Array.isArray(value) && value.length <= 32 && value.every(check) && new Set(value).size === value.length;

export function parseSkillBundle(slug: string, raw: string, registeredTools: ReadonlySet<string>) {
  if (!isSkillSlug(slug) || Buffer.byteLength(raw) > 144_000 || raw.includes("\0")) throw invalid();
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/.exec(raw);
  if (!match || match[1].length > 8000 || !match[2].trim() || match[2].length > 32000) throw invalid();
  const parsed = parseDocument(match[1], { uniqueKeys: true, schema: "core" });
  if (parsed.errors.length || parsed.warnings.length) throw invalid();
  let doc: unknown;
  try { doc = parsed.toJS({ maxAliasCount: 0 }); } catch { throw invalid(); }
  if (!record(doc) || !allowed(doc, ["name", "description", "metadata", "license", "compatibility"]) || doc.name !== slug || !bounded(doc.description, 1024)) throw invalid();
  for (const key of ["license", "compatibility"]) if (key in doc && !bounded(doc[key], 512)) throw invalid();
  const meta = "metadata" in doc ? doc.metadata : {};
  if (!record(meta) || !allowed(meta, ["category", "sdlc_phases", "recommended_tools"])) throw invalid();
  const { category = "General", sdlc_phases = [], recommended_tools = [] } = meta;
  if (!bounded(category, MAX_SKILL_CATEGORY) || !list(sdlc_phases, isSdlcPhaseKey)
      || !list(recommended_tools, (item) => typeof item === "string" && registeredTools.has(item))) throw invalid();
  return { slug, description: doc.description.trim(), category: category.trim(), sdlcPhases: sdlc_phases,
    recommendedTools: recommended_tools, playbookMarkdown: match[2].trim() };
}

export function deriveSkillSlug(name: string): string {
  return name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 64).replace(/-$/, "");
}
