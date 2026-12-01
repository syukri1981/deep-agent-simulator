import type { JsonSchema, RegisteredToolEntry, ToolApproval, ToolRisk } from "./contracts";

/**
 * Browser-safe vocabulary for the CEO's direct tool console in the office.
 *
 * This module has no runtime import: it only *names* types from `./contracts`, so the office
 * bundle can carry the same tool descriptions and bounds the server enforces without pulling the
 * `server-only` registry, its adapters, the database or `node:crypto` into the browser.
 */

/** How much of one tool result may travel to the browser in a single direct run. */
export const MAX_DIRECT_RESULT_CHARS = 20_000;

/**
 * A string whose schema allows more than this many characters is edited in a textarea rather than
 * a one-line input. A file path (255) stays one line; file content (50,000) does not.
 */
const LONG_TEXT_THRESHOLD = 256;

/** One argument of one tool, projected from its JSON Schema for a plain HTML form. */
export interface DirectToolFieldDTO {
  name: string;
  kind: "string" | "text" | "number" | "boolean" | "enum" | "json";
  required: boolean;
  description?: string;
  values?: readonly string[];
  minimum?: number;
  maximum?: number;
  maxLength?: number;
}

/** One registered tool as the office dropdown sees it. Never carries `execute`. */
export interface DirectToolDTO {
  name: string;
  version: number;
  description: string;
  capability: string;
  risk: ToolRisk;
  /** Static policy answer: `never` for reads, `required` for the gated mutations. */
  approval: ToolApproval;
  fields: DirectToolFieldDTO[];
}

export const DIRECT_CAPABILITY_LABEL: Record<string, string> = {
  files: "Files",
  database: "Database",
};

export const DIRECT_RISK_LABEL: Record<ToolRisk, string> = {
  read: "Read",
  write: "Write",
  destructive: "Destructive",
};

function schemaTypes(schema: JsonSchema): string[] {
  const type = schema.type;
  if (Array.isArray(type)) return [...type];
  return typeof type === "string" ? [type] : [];
}

/** Project one property of a tool's input schema into a form field the office panel can render. */
export function directToolFieldDTO(name: string, schema: JsonSchema, required: boolean): DirectToolFieldDTO {
  const types = schemaTypes(schema);
  const field: DirectToolFieldDTO = { name, kind: "string", required };
  if (schema.description) field.description = schema.description;
  if (typeof schema.maxLength === "number") field.maxLength = schema.maxLength;
  if (typeof schema.minimum === "number") field.minimum = schema.minimum;
  if (typeof schema.maximum === "number") field.maximum = schema.maximum;
  if (schema.enum) {
    field.kind = "enum";
    field.values = schema.enum.filter((value): value is string => typeof value === "string");
    return field;
  }
  if (types.includes("boolean")) {
    field.kind = "boolean";
    return field;
  }
  if (types.includes("integer") || types.includes("number")) {
    field.kind = "number";
    return field;
  }
  // A nested object or array (`db.tasks.update`'s `patch`) has no primitive form, so it is edited
  // as raw JSON and re-validated by the tool's own `parseInput` on the server.
  if (types.includes("object") || types.includes("array")) {
    field.kind = "json";
    return field;
  }
  if (types.includes("string") && (schema.maxLength ?? 0) > LONG_TEXT_THRESHOLD) {
    field.kind = "text";
  }
  return field;
}

export function directToolFieldDTOs(schema: JsonSchema): DirectToolFieldDTO[] {
  const properties = schema.properties ?? {};
  const required = new Set(schema.required ?? []);
  return Object.entries(properties).map(([name, property]) => directToolFieldDTO(name, property, required.has(name)));
}

/** The safe projection of a registered tool. `parseInput` and `execute` are never copied. */
export function directToolDTO(tool: Pick<
  RegisteredToolEntry,
  "name" | "version" | "description" | "capability" | "risk" | "approval" | "inputJsonSchema"
>): DirectToolDTO {
  return {
    name: tool.name,
    version: tool.version,
    description: tool.description,
    capability: tool.capability,
    risk: tool.risk,
    approval: tool.approval,
    fields: directToolFieldDTOs(tool.inputJsonSchema),
  };
}

/**
 * Turn one form back into a tool argument object.
 *
 * An empty optional field is omitted rather than sent as `""` or `0`, and an empty required field
 * is omitted too: the server's own `parseInput` then answers with its readable "… is required"
 * message instead of a second, drifting client-side rule. A number that does not parse is passed
 * through as text for the same reason.
 */
export function directArgumentsFromValues(
  fields: readonly DirectToolFieldDTO[],
  values: Readonly<Record<string, string>>,
): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  for (const field of fields) {
    const raw = (values[field.name] ?? "").trim();
    if (!raw) continue;
    if (field.kind === "number") {
      const parsed = Number(raw);
      args[field.name] = Number.isFinite(parsed) ? parsed : raw;
      continue;
    }
    if (field.kind === "boolean") {
      args[field.name] = raw === "true";
      continue;
    }
    if (field.kind === "json") {
      try {
        args[field.name] = JSON.parse(raw);
      } catch {
        // Unparseable JSON is passed through so the server answers with its own readable reason.
        args[field.name] = raw;
      }
      continue;
    }
    args[field.name] = raw;
  }
  return args;
}

/** Bound one tool result for the browser. The cut is stated, never silent. */
export function boundDirectResult(value: unknown): { text: string; truncated: boolean } {
  let text: string;
  try {
    text = JSON.stringify(value) ?? "null";
  } catch {
    text = JSON.stringify({ error: "The tool result could not be serialised." });
  }
  if (text.length <= MAX_DIRECT_RESULT_CHARS) return { text, truncated: false };
  return { text: text.slice(0, MAX_DIRECT_RESULT_CHARS), truncated: true };
}
