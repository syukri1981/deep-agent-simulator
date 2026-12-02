import "server-only";
import { constants as fsConstants } from "node:fs";
import * as fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  argumentObject,
  eraseRegisteredTool,
  InvalidToolArgumentError,
  sha256Hex,
  type RegisteredTool,
  type RegisteredToolEntry,
  type ToolExecutionContext,
} from "../contracts";
import { ToolExecutionError } from "../errors";

const FILE_BYTES_MAX = 50_000;
const FILE_RESULT_MAX_BYTES = 50_000;
const FILE_PATH_MAX = 255;
const RESERVED_WINDOWS_NAME = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i;

// Phase 2 (CR-2A) bounded search / range / surgical-edit limits. Every value is a hard cap
// enforced before any filesystem scan; the orchestrator additionally enforces maxResultBytes.
const READ_RANGE_OFFSET_MAX = 1_000_000;
const READ_RANGE_LIMIT_MAX = 2_000;
const GLOB_PATTERN_MAX = 200;
const GLOB_LIMIT_MAX = 200;
const GREP_PATTERN_MAX = 200;
const GREP_MAX_MATCHES_MAX = 500;
const SEARCH_SCAN_MAX = 5_000;
const SEARCH_DEPTH_MAX = 8;
const MATCH_TEXT_MAX = 200;
const EDIT_TEXT_MAX = 50_000;

interface PathInput {
  path: string;
}
interface ListInput extends PathInput {
  depth: number;
  limit: number;
}
interface ReadInput extends PathInput {
  maxBytes: number;
}
interface WriteInput extends PathInput {
  content: string;
}
interface UpdateInput extends WriteInput {
  expectedHash?: string;
}
interface MoveInput {
  from: string;
  to: string;
}
interface FileListResult {
  entries: { name: string; isFile: boolean; size: number; modifiedAt: string }[];
  truncated: boolean;
}
interface FileReadResult {
  content: string;
  bytes: number;
  truncated: boolean;
}
interface ReadRangeInput extends PathInput {
  offset: number;
  limit: number;
}
interface GlobInput {
  pattern: string;
  path?: string;
  limit: number;
}
interface GrepInput {
  pattern: string;
  path?: string;
  glob?: string;
  maxMatches: number;
}
interface EditInput extends PathInput {
  oldText: string;
  newText: string;
  expectedHash: string;
  replaceAll: boolean;
}
interface ReadRangeResult {
  content: string;
  startLine: number;
  endLine: number;
  totalLines: number;
  bytes: number;
  truncated: boolean;
  contentHash: string;
}
interface GlobResult {
  entries: { path: string; size: number; modifiedAt: string }[];
  truncated: boolean;
}
interface GrepResult {
  matches: { path: string; line: number; text: string }[];
  truncated: boolean;
  filesScanned: number;
}
interface EditResult {
  path: string;
  bytes: number;
  contentHash: string;
  occurrences: number;
}

function boundReadResult(content: string, fileBytes: number): FileReadResult {
  const characters = Array.from(content);
  const create = (length: number): FileReadResult => {
    const bounded = characters.slice(0, length).join("");
    const bytes = Buffer.byteLength(bounded, "utf8");
    return { content: bounded, bytes, truncated: bytes < fileBytes };
  };
  let low = 0;
  let high = characters.length;
  let result = create(0);
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const candidate = create(middle);
    const encodedBytes = Buffer.byteLength(JSON.stringify(candidate), "utf8");
    if (encodedBytes <= FILE_RESULT_MAX_BYTES) {
      result = candidate;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return result;
}

function parsePath(value: unknown, field = "path"): string {
  if (typeof value !== "string" || value.length < 1 || value.length > FILE_PATH_MAX) {
    throw new InvalidToolArgumentError(`${field} must be 1–${FILE_PATH_MAX} characters`);
  }
  if (value.startsWith("/") || value.includes("\\")) {
    throw new InvalidToolArgumentError("Path escapes toolspace.");
  }
  if (/[\0\n\r]/.test(value)) throw new InvalidToolArgumentError(`${field} contains a control character`);
  const segments = value.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw new InvalidToolArgumentError("Path escapes toolspace.");
  }
  if (segments.some((segment) => RESERVED_WINDOWS_NAME.test(segment))) {
    throw new InvalidToolArgumentError(`${field} contains a reserved name`);
  }
  if (segments.some((segment) => segment.toLowerCase() === ".git" || segment.toLowerCase() === ".trash" || segment.toLowerCase().startsWith(".tooling-"))) {
    throw new InvalidToolArgumentError(`${field} targets a reserved toolspace location`);
  }
  return value;
}

function parseString(value: unknown, field: string, maxBytes: number): string {
  if (typeof value !== "string") throw new InvalidToolArgumentError(`${field} must be text`);
  if (value.includes("\0")) throw new InvalidToolArgumentError(`${field} must not contain a binary null byte`);
  if (Buffer.byteLength(value, "utf8") > maxBytes) {
    throw new InvalidToolArgumentError(`${field} exceeds ${maxBytes} bytes`);
  }
  return value;
}

function parseOptionalInteger(value: unknown, field: string, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new InvalidToolArgumentError(`${field} must be a whole number from ${min} to ${max}`);
  }
  return value;
}

function assertNotAborted(context: ToolExecutionContext): void {
  if (context.signal?.aborted) throw new ToolExecutionError("timeout", "The tool exceeded its execution time limit.");
}

async function ensureToolspace(context: ToolExecutionContext): Promise<string> {
  if (process.env.TOOL_FILES_ENABLED !== "1") {
    throw new ToolExecutionError("denied", "File capability disabled.");
  }
  const configuredRoot = path.resolve(process.env.TOOLSPACE_ROOT || "/toolspace");
  const contextRoot = path.resolve(context.toolRoot || "/toolspace");
  if (contextRoot !== configuredRoot) throw new ToolExecutionError("denied", "Toolspace root is not server-configured.");
  try {
    const rootStat = await fs.lstat(configuredRoot);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new Error("not a directory");
  } catch {
    throw new ToolExecutionError("denied", "File capability disabled — mount /toolspace not configured.");
  }
  return configuredRoot;
}

function resolveInside(root: string, relativePath: string): string {
  const resolved = path.resolve(root, ...relativePath.split("/"));
  if (resolved === root || !resolved.startsWith(`${root}${path.sep}`)) {
    throw new ToolExecutionError("denied", "Path escapes toolspace.");
  }
  return resolved;
}

interface InspectedPath {
  target: string;
  stat: Awaited<ReturnType<typeof fs.lstat>> | null;
}

async function inspectPath(
  root: string,
  relativePath: string,
  options: { allowMissingFinal?: boolean; directoriesOnly?: boolean; filesOnly?: boolean } = {},
): Promise<InspectedPath> {
  const target = resolveInside(root, relativePath);
  const segments = relativePath.split("/");
  let current = root;
  let finalStat: Awaited<ReturnType<typeof fs.lstat>> | null = null;
  for (let index = 0; index < segments.length; index += 1) {
    current = path.join(current, segments[index]);
    let stat: Awaited<ReturnType<typeof fs.lstat>>;
    try {
      stat = await fs.lstat(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT" && options.allowMissingFinal && index === segments.length - 1) {
        return { target, stat: null };
      }
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        throw new ToolExecutionError("not_found", "No file or directory exists at that path.");
      }
      throw new ToolExecutionError("denied", "The toolspace path could not be inspected safely.");
    }
    if (stat.isSymbolicLink()) throw new ToolExecutionError("denied", "Symlinks are not allowed in toolspace paths.");
    const isLast = index === segments.length - 1;
    if (!isLast && !stat.isDirectory()) {
      throw new ToolExecutionError("validation", "A parent path component is not a directory.");
    }
    if (isLast) {
      if (!stat.isFile() && !stat.isDirectory()) {
        throw new ToolExecutionError("denied", "Special files are not allowed in toolspace.");
      }
      if (options.directoriesOnly && !stat.isDirectory()) {
        throw new ToolExecutionError("validation", "The requested path is not a directory.");
      }
      if (options.filesOnly && !stat.isFile()) {
        throw new ToolExecutionError("validation", "The requested path is not a regular file.");
      }
      finalStat = stat;
    }
  }
  return { target, stat: finalStat };
}

async function checkParentDirectory(root: string, relativePath: string): Promise<{ target: string; parent: string }> {
  const target = resolveInside(root, relativePath);
  const parent = path.dirname(target);
  const parentRelative = path.relative(root, parent).split(path.sep).join("/");
  if (parentRelative) {
    const inspected = await inspectPath(root, parentRelative, { directoriesOnly: true });
    if (!inspected.stat?.isDirectory()) throw new ToolExecutionError("validation", "The parent directory does not exist.");
  } else {
    const stat = await fs.lstat(root);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new ToolExecutionError("denied", "Toolspace root is not a safe directory.");
  }
  return { target, parent };
}

function toSafeFsError(error: unknown, fallback: string): ToolExecutionError {
  if (error instanceof ToolExecutionError) return error;
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (code === "EEXIST") return new ToolExecutionError("conflict", fallback);
  if (code === "ENOENT" || code === "ENOTDIR") return new ToolExecutionError("not_found", "No file or directory exists at that path.");
  if (code === "EACCES" || code === "EPERM" || code === "EROFS") return new ToolExecutionError("denied", "Toolspace is not writable for this operation.");
  return new ToolExecutionError("internal", "The file operation could not complete safely.");
}

async function ensureInternalDirectory(root: string, name: string): Promise<string> {
  const directory = path.join(root, name);
  try {
    await fs.mkdir(directory, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw toSafeFsError(error, "Internal toolspace path already exists.");
  }
  const stat = await fs.lstat(directory).catch(() => null);
  if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new ToolExecutionError("denied", "Internal toolspace path is not a safe directory.");
  }
  return directory;
}

async function withPathLocks<T>(root: string, relativePaths: string[], operation: () => Promise<T>): Promise<T> {
  const lockDirectory = await ensureInternalDirectory(root, ".tooling-locks");
  const lockNames = [...new Set(relativePaths.map((value) => `${sha256Hex(value).slice(0, 40)}.lock`))].sort();
  const held: { path: string; handle: Awaited<ReturnType<typeof fs.open>> }[] = [];
  try {
    for (const name of lockNames) {
      const lockPath = path.join(lockDirectory, name);
      try {
        const handle = await fs.open(lockPath, "wx", 0o600);
        held.push({ path: lockPath, handle });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") {
          throw new ToolExecutionError("conflict", "Another file operation is in progress.");
        }
        throw toSafeFsError(error, "Another file operation is in progress.");
      }
    }
    return await operation();
  } finally {
    for (const lock of held.reverse()) {
      await lock.handle.close().catch(() => undefined);
      await fs.unlink(lock.path).catch(() => undefined);
    }
  }
}

async function writeTemporary(parent: string, contents: Buffer, context: ToolExecutionContext): Promise<string> {
  assertNotAborted(context);
  const temporary = path.join(parent, `.tooling-tmp-${randomUUID()}`);
  let handle: Awaited<ReturnType<typeof fs.open>> | null = null;
  try {
    handle = await fs.open(temporary, "wx", 0o600);
    await handle.writeFile(contents, { signal: context.signal });
    await handle.sync();
    await handle.close();
    handle = null;
    assertNotAborted(context);
    return temporary;
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    await fs.unlink(temporary).catch(() => undefined);
    throw toSafeFsError(error, "The file could not be created safely.");
  }
}

async function atomicCreate(target: string, parent: string, contents: Buffer, context: ToolExecutionContext): Promise<void> {
  const temporary = await writeTemporary(parent, contents, context);
  try {
    assertNotAborted(context);
    await fs.link(temporary, target);
  } catch (error) {
    throw toSafeFsError(error, "File already exists at that path.");
  } finally {
    await fs.unlink(temporary).catch(() => undefined);
  }
}

async function atomicReplace(root: string, relativePath: string, target: string, parent: string, contents: Buffer, context: ToolExecutionContext): Promise<void> {
  const temporary = await writeTemporary(parent, contents, context);
  try {
    assertNotAborted(context);
    await inspectPath(root, relativePath, { filesOnly: true });
    await fs.rename(temporary, target);
  } catch (error) {
    throw toSafeFsError(error, "The file could not be updated safely.");
  } finally {
    await fs.unlink(temporary).catch(() => undefined);
  }
}

/** Split text into lines; a trailing newline terminates the last line rather than adding one. */
function splitLines(content: string): string[] {
  if (content === "") return [];
  const lines = content.split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/**
 * Validate a glob pattern. Only `*`, `**` and `?` are wildcards; every other character is a
 * literal. Character classes, braces, negation and backslashes are rejected so a pattern can
 * never widen into a regex or escape the toolspace.
 */
function parseGlobPattern(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length < 1 || value.length > GLOB_PATTERN_MAX) {
    throw new InvalidToolArgumentError(`${field} must be 1–${GLOB_PATTERN_MAX} characters`);
  }
  if (value.startsWith("/") || value.includes("\\") || value.includes("//")) {
    throw new InvalidToolArgumentError(`${field} must be a relative glob pattern`);
  }
  if (!/^[A-Za-z0-9._\-*?/]+$/.test(value)) {
    throw new InvalidToolArgumentError(`${field} contains an unsupported character`);
  }
  if (value.split("/").some((segment) => segment === "." || segment === "..")) {
    throw new InvalidToolArgumentError(`${field} must not contain . or .. segments`);
  }
  return value;
}

/** Convert a validated glob to an anchored RegExp. `**` crosses `/`; `*` and `?` do not. */
function globToRegExp(pattern: string): RegExp {
  let source = "^";
  let index = 0;
  while (index < pattern.length) {
    const character = pattern[index];
    if (character === "*") {
      if (pattern[index + 1] === "*") {
        if (pattern[index + 2] === "/") {
          source += "(?:.*/)?";
          index += 3;
        } else {
          source += ".*";
          index += 2;
        }
      } else {
        source += "[^/]*";
        index += 1;
      }
    } else if (character === "?") {
      source += "[^/]";
      index += 1;
    } else if ("/+|()^${}.[]\\".includes(character)) {
      source += `\\${character}`;
      index += 1;
    } else {
      source += character;
      index += 1;
    }
  }
  source += "$";
  return new RegExp(source);
}

interface WalkedEntry {
  /** Path relative to the toolspace root, POSIX separators. */
  path: string;
  isFile: boolean;
  size: number;
  modifiedAt: string;
}

/**
 * Walk the toolspace under `base` (a root-relative directory, "" for the root) collecting
 * non-symlink, non-special entries. Reserved locations (`.git`, `.trash`, `.tooling-*`) are
 * never descended into or returned. Stops at `SEARCH_SCAN_MAX` entries and reports truncation.
 */
async function walkEntries(
  root: string,
  base: string,
  context: ToolExecutionContext,
): Promise<{ entries: WalkedEntry[]; truncated: boolean }> {
  const entries: WalkedEntry[] = [];
  let truncated = false;
  const walk = async (directory: string, depth: number): Promise<void> => {
    if (truncated) return;
    assertNotAborted(context);
    const absolute = directory ? path.join(root, ...directory.split("/")) : root;
    let listing: Awaited<ReturnType<typeof fs.opendir>>;
    try {
      listing = await fs.opendir(absolute);
    } catch {
      return;
    }
    for await (const item of listing) {
      if (truncated) return;
      assertNotAborted(context);
      const name = item.name;
      const lower = name.toLowerCase();
      if (lower === ".git" || lower === ".trash" || lower.startsWith(".tooling-")) continue;
      const relative = directory ? `${directory}/${name}` : name;
      const candidate = path.join(root, ...relative.split("/"));
      let stat: Awaited<ReturnType<typeof fs.lstat>>;
      try {
        stat = await fs.lstat(candidate);
      } catch {
        continue;
      }
      if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) continue;
      if (entries.length >= SEARCH_SCAN_MAX) {
        truncated = true;
        return;
      }
      entries.push({
        path: relative,
        isFile: stat.isFile(),
        size: stat.size,
        modifiedAt: stat.mtime.toISOString(),
      });
      if (stat.isDirectory() && depth < SEARCH_DEPTH_MAX) {
        await walk(relative, depth + 1);
      }
    }
  };
  await walk(base, 1);
  return { entries, truncated };
}

/** Read one regular file as UTF-8 text, enforcing the shared byte cap and binary rejection. */
async function readTextFile(root: string, relativePath: string): Promise<{ text: string; bytes: number }> {
  const { target } = await inspectPath(root, relativePath, { filesOnly: true });
  const handle = await fs.open(target, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0)).catch((error: unknown) => {
    throw toSafeFsError(error, "The file could not be opened safely.");
  });
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new ToolExecutionError("denied", "Special files are not allowed in toolspace.");
    if (stat.size > FILE_BYTES_MAX) {
      throw new ToolExecutionError("validation", `File exceeds the ${FILE_BYTES_MAX}-byte operation limit.`);
    }
    const buffer = await handle.readFile();
    if (buffer.includes(0)) throw new ToolExecutionError("validation", "Binary file — use list to inspect.");
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    } catch {
      throw new ToolExecutionError("validation", "The file is not valid UTF-8 text.");
    }
    return { text, bytes: buffer.byteLength };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/** Count non-overlapping occurrences of a non-empty needle. */
function countOccurrences(haystack: string, needle: string): number {
  if (needle === "") return 0;
  return haystack.split(needle).length - 1;
}

const filesList: RegisteredTool<ListInput, FileListResult> = {
  name: "files.list",
  version: 1,
  description: "List bounded file and directory metadata below a toolspace directory.",
  capability: "files",
  risk: "read",
  approval: "never",
  timeoutMs: 5_000,
  maxResultBytes: 50_000,
  inputJsonSchema: {
    type: "object",
    properties: {
      path: { type: "string", minLength: 1, maxLength: FILE_PATH_MAX },
      depth: { type: "integer", minimum: 1, maximum: 3 },
      limit: { type: "integer", minimum: 1, maximum: 100 },
    },
    required: ["path"],
    additionalProperties: false,
  },
  parseInput(value) {
    const input = argumentObject(value, ["path", "depth", "limit"]);
    return {
      path: parsePath(input.path),
      depth: parseOptionalInteger(input.depth, "depth", 1, 1, 3),
      limit: parseOptionalInteger(input.limit, "limit", 50, 1, 100),
    };
  },
  async execute(args, context) {
    const root = await ensureToolspace(context);
    const inspected = await inspectPath(root, args.path, { directoriesOnly: true });
    const entries: FileListResult["entries"] = [];
    let truncated = false;
    let scannedEntries = 0;
    const scanLimit = 1_000;
    const append = async (directory: string, remainingDepth: number): Promise<void> => {
      assertNotAborted(context);
      const listing = await fs.opendir(directory).catch((error: unknown) => {
        throw toSafeFsError(error, "The directory could not be listed safely.");
      });
      for await (const item of listing) {
        assertNotAborted(context);
        if (scannedEntries >= scanLimit) {
          truncated = true;
          return;
        }
        scannedEntries += 1;
        const name = item.name;
        if (name.toLowerCase() === ".trash" || name.toLowerCase().startsWith(".tooling-")) continue;
        const candidate = path.join(directory, name);
        let stat: Awaited<ReturnType<typeof fs.lstat>>;
        try {
          stat = await fs.lstat(candidate);
        } catch {
          continue;
        }
        if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) continue;
        entries.push({
          name: path.relative(root, candidate).split(path.sep).join("/"),
          isFile: stat.isFile(),
          size: stat.size,
          modifiedAt: stat.mtime.toISOString(),
        });
        if (entries.length > args.limit) {
          entries.pop();
          truncated = true;
          return;
        }
        if (stat.isDirectory() && remainingDepth > 1) {
          await append(candidate, remainingDepth - 1);
          if (truncated) return;
        }
      }
    };
    await append(inspected.target, args.depth);
    entries.sort((left, right) => left.name.localeCompare(right.name, "en"));
    return { entries, truncated };
  },
};

const filesRead: RegisteredTool<ReadInput, FileReadResult> = {
  name: "files.read",
  version: 1,
  description: "Read a bounded UTF-8 text file from the configured toolspace.",
  capability: "files",
  risk: "read",
  approval: "never",
  timeoutMs: 5_000,
  maxResultBytes: 50_000,
  inputJsonSchema: {
    type: "object",
    properties: {
      path: { type: "string", minLength: 1, maxLength: FILE_PATH_MAX },
      maxBytes: { type: "integer", minimum: 1, maximum: FILE_BYTES_MAX },
    },
    required: ["path"],
    additionalProperties: false,
  },
  parseInput(value) {
    const input = argumentObject(value, ["path", "maxBytes"]);
    return {
      path: parsePath(input.path),
      maxBytes: parseOptionalInteger(input.maxBytes, "maxBytes", FILE_BYTES_MAX - 256, 1, FILE_BYTES_MAX),
    };
  },
  async execute(args, context) {
    const root = await ensureToolspace(context);
    const { target } = await inspectPath(root, args.path, { filesOnly: true });
    const handle = await fs.open(target, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0)).catch((error: unknown) => {
      throw toSafeFsError(error, "The file could not be opened safely.");
    });
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) throw new ToolExecutionError("denied", "Special files are not allowed in toolspace.");
      const buffer = Buffer.alloc(Math.min(stat.size, args.maxBytes + 1));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      assertNotAborted(context);
      const read = buffer.subarray(0, Math.min(bytesRead, args.maxBytes));
      if (read.includes(0)) throw new ToolExecutionError("validation", "Binary file — use list to inspect.");
      let content: string;
      try {
        const decoder = new TextDecoder("utf-8", { fatal: true });
        content = decoder.decode(read, { stream: stat.size > args.maxBytes || bytesRead > args.maxBytes });
      } catch {
        throw new ToolExecutionError("validation", "The file is not valid UTF-8 text.");
      }
      return boundReadResult(content, stat.size);
    } finally {
      await handle.close().catch(() => undefined);
    }
  },
};

const filesCreate: RegisteredTool<WriteInput, { path: string; bytes: number }> = {
  name: "files.create",
  version: 1,
  description: "Create one new text file atomically after operator approval.",
  capability: "files",
  risk: "write",
  approval: "required",
  timeoutMs: 5_000,
  maxResultBytes: 50_000,
  inputJsonSchema: {
    type: "object",
    properties: {
      path: { type: "string", minLength: 1, maxLength: FILE_PATH_MAX },
      content: { type: "string", maxLength: FILE_BYTES_MAX },
    },
    required: ["path", "content"],
    additionalProperties: false,
  },
  parseInput(value) {
    const input = argumentObject(value, ["path", "content"]);
    return { path: parsePath(input.path), content: parseString(input.content, "content", FILE_BYTES_MAX) };
  },
  async execute(args, context) {
    const root = await ensureToolspace(context);
    const { target, parent } = await checkParentDirectory(root, args.path);
    const existing = await inspectPath(root, args.path, { allowMissingFinal: true });
    if (existing.stat) throw new ToolExecutionError("conflict", "File already exists at that path.");
    const content = Buffer.from(args.content, "utf8");
    if (content.byteLength > FILE_BYTES_MAX) throw new ToolExecutionError("validation", `Content exceeds the ${FILE_BYTES_MAX}-byte operation limit.`);
    await atomicCreate(target, parent, content, context);
    return { path: args.path, bytes: content.byteLength };
  },
};

const filesUpdate: RegisteredTool<UpdateInput, { path: string; bytes: number; contentHash: string }> = {
  name: "files.update",
  version: 1,
  description: "Atomically replace one text file, optionally requiring its expected SHA-256 hash.",
  capability: "files",
  risk: "write",
  approval: "required",
  timeoutMs: 5_000,
  maxResultBytes: 50_000,
  inputJsonSchema: {
    type: "object",
    properties: {
      path: { type: "string", minLength: 1, maxLength: FILE_PATH_MAX },
      content: { type: "string", maxLength: FILE_BYTES_MAX },
      expectedHash: { type: "string", minLength: 64, maxLength: 64 },
    },
    required: ["path", "content"],
    additionalProperties: false,
  },
  parseInput(value) {
    const input = argumentObject(value, ["path", "content", "expectedHash"]);
    const expectedHash = input.expectedHash;
    if (expectedHash !== undefined && (typeof expectedHash !== "string" || !/^[a-f\d]{64}$/i.test(expectedHash))) {
      throw new InvalidToolArgumentError("expectedHash must be a SHA-256 hex digest");
    }
    return {
      path: parsePath(input.path),
      content: parseString(input.content, "content", FILE_BYTES_MAX),
      ...(typeof expectedHash === "string" ? { expectedHash: expectedHash.toLowerCase() } : {}),
    };
  },
  async execute(args, context) {
    const root = await ensureToolspace(context);
    const { target, parent } = await checkParentDirectory(root, args.path);
    return withPathLocks(root, [args.path], async () => {
      const inspected = await inspectPath(root, args.path, { filesOnly: true });
      if (!inspected.stat) throw new ToolExecutionError("not_found", "No file exists at that path.");
      if (inspected.stat.size > FILE_BYTES_MAX) throw new ToolExecutionError("validation", `File exceeds the ${FILE_BYTES_MAX}-byte operation limit.`);
      const previous = await fs.readFile(target);
      if (previous.includes(0)) throw new ToolExecutionError("validation", "Binary file — use list to inspect.");
      let previousText: string;
      try {
        previousText = new TextDecoder("utf-8", { fatal: true }).decode(previous);
      } catch {
        throw new ToolExecutionError("validation", "The file is not valid UTF-8 text.");
      }
      if (args.expectedHash && sha256Hex(previousText) !== args.expectedHash) {
        throw new ToolExecutionError("conflict", "The file changed since it was read; update requires a matching expected hash.");
      }
      const content = Buffer.from(args.content, "utf8");
      if (content.byteLength > FILE_BYTES_MAX) throw new ToolExecutionError("validation", `Content exceeds the ${FILE_BYTES_MAX}-byte operation limit.`);
      await atomicReplace(root, args.path, target, parent, content, context);
      return { path: args.path, bytes: content.byteLength, contentHash: sha256Hex(content.toString("utf8")) };
    });
  },
};

const filesMove: RegisteredTool<MoveInput, { from: string; to: string }> = {
  name: "files.move",
  version: 1,
  description: "Move one regular file to a new toolspace path without overwriting a target.",
  capability: "files",
  risk: "write",
  approval: "required",
  timeoutMs: 5_000,
  maxResultBytes: 50_000,
  inputJsonSchema: {
    type: "object",
    properties: {
      from: { type: "string", minLength: 1, maxLength: FILE_PATH_MAX },
      to: { type: "string", minLength: 1, maxLength: FILE_PATH_MAX },
    },
    required: ["from", "to"],
    additionalProperties: false,
  },
  parseInput(value) {
    const input = argumentObject(value, ["from", "to"]);
    const from = parsePath(input.from, "from");
    const to = parsePath(input.to, "to");
    if (from === to) throw new InvalidToolArgumentError("from and to must be different paths");
    return { from, to };
  },
  async execute(args, context) {
    const root = await ensureToolspace(context);
    await inspectPath(root, args.from, { filesOnly: true });
    const { target } = await checkParentDirectory(root, args.to);
    const destination = await inspectPath(root, args.to, { allowMissingFinal: true });
    if (destination.stat) throw new ToolExecutionError("conflict", "A file already exists at the destination.");
    return withPathLocks(root, [args.from, args.to], async () => {
      const sourceNow = await inspectPath(root, args.from, { filesOnly: true });
      const destinationNow = await inspectPath(root, args.to, { allowMissingFinal: true });
      if (destinationNow.stat) throw new ToolExecutionError("conflict", "A file already exists at the destination.");
      assertNotAborted(context);
      let linked = false;
      try {
        await fs.link(sourceNow.target, target);
        linked = true;
        await fs.unlink(sourceNow.target);
      } catch (error) {
        if (linked) await fs.unlink(target).catch(() => undefined);
        throw toSafeFsError(error, "A file already exists at the destination.");
      }
      return { from: args.from, to: args.to };
    });
  },
};

const filesArchive: RegisteredTool<PathInput, { archivedAt: string }> = {
  name: "files.archive",
  version: 1,
  description: "Move one regular file into the private toolspace trash area; never permanently delete it.",
  capability: "files",
  risk: "destructive",
  approval: "required",
  timeoutMs: 5_000,
  maxResultBytes: 50_000,
  inputJsonSchema: {
    type: "object",
    properties: { path: { type: "string", minLength: 1, maxLength: FILE_PATH_MAX } },
    required: ["path"],
    additionalProperties: false,
  },
  parseInput(value) {
    const input = argumentObject(value, ["path"]);
    return { path: parsePath(input.path) };
  },
  async execute(args, context) {
    const root = await ensureToolspace(context);
    await inspectPath(root, args.path, { filesOnly: true });
    return withPathLocks(root, [args.path], async () => {
      const sourceNow = await inspectPath(root, args.path, { filesOnly: true });
      const trashRoot = await ensureInternalDirectory(root, ".trash");
      const segments = args.path.split("/");
      let targetDirectory = trashRoot;
      for (const segment of segments.slice(0, -1)) {
        targetDirectory = path.join(targetDirectory, segment);
        try {
          await fs.mkdir(targetDirectory, { mode: 0o700 });
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw toSafeFsError(error, "The archive directory could not be created.");
        }
        const directoryStat = await fs.lstat(targetDirectory).catch(() => null);
        if (!directoryStat || directoryStat.isSymbolicLink() || !directoryStat.isDirectory()) {
          throw new ToolExecutionError("denied", "The archive destination is not a safe directory.");
        }
      }
      const archivedAt = new Date().toISOString();
      const destination = path.join(targetDirectory, `${segments.at(-1)}.${Date.now()}-${randomUUID()}`);
      assertNotAborted(context);
      let linked = false;
      try {
        await fs.link(sourceNow.target, destination);
        linked = true;
        await fs.unlink(sourceNow.target);
      } catch (error) {
        if (linked) await fs.unlink(destination).catch(() => undefined);
        throw toSafeFsError(error, "The file could not be archived safely.");
      }
      return { archivedAt };
    });
  },
};

const filesReadRange: RegisteredTool<ReadRangeInput, ReadRangeResult> = {
  name: "files.read_range",
  version: 1,
  description: "Read a bounded 1-based line range from one UTF-8 toolspace file.",
  capability: "files",
  risk: "read",
  approval: "never",
  timeoutMs: 5_000,
  maxResultBytes: 50_000,
  inputJsonSchema: {
    type: "object",
    properties: {
      path: { type: "string", minLength: 1, maxLength: FILE_PATH_MAX },
      offset: { type: "integer", minimum: 1, maximum: READ_RANGE_OFFSET_MAX },
      limit: { type: "integer", minimum: 1, maximum: READ_RANGE_LIMIT_MAX },
    },
    required: ["path"],
    additionalProperties: false,
  },
  parseInput(value) {
    const input = argumentObject(value, ["path", "offset", "limit"]);
    return {
      path: parsePath(input.path),
      offset: parseOptionalInteger(input.offset, "offset", 1, 1, READ_RANGE_OFFSET_MAX),
      limit: parseOptionalInteger(input.limit, "limit", 200, 1, READ_RANGE_LIMIT_MAX),
    };
  },
  async execute(args, context) {
    const root = await ensureToolspace(context);
    const { text } = await readTextFile(root, args.path);
    const lines = splitLines(text);
    const totalLines = lines.length;
    const startIndex = args.offset - 1;
    const endIndex = Math.min(startIndex + args.limit, totalLines);
    const slice = startIndex < totalLines ? lines.slice(startIndex, endIndex) : [];
    const content = slice.join("\n");
    const bytes = Buffer.byteLength(content, "utf8");
    return {
      content,
      startLine: args.offset,
      endLine: startIndex < totalLines ? endIndex : totalLines,
      totalLines,
      bytes,
      truncated: endIndex < totalLines,
      contentHash: sha256Hex(text),
    };
  },
};

const filesGlob: RegisteredTool<GlobInput, GlobResult> = {
  name: "files.glob",
  version: 1,
  description: "Find toolspace files and directories matching a bounded glob pattern.",
  capability: "files",
  risk: "read",
  approval: "never",
  timeoutMs: 5_000,
  maxResultBytes: 50_000,
  inputJsonSchema: {
    type: "object",
    properties: {
      pattern: { type: "string", minLength: 1, maxLength: GLOB_PATTERN_MAX },
      path: { type: "string", minLength: 1, maxLength: FILE_PATH_MAX },
      limit: { type: "integer", minimum: 1, maximum: GLOB_LIMIT_MAX },
    },
    required: ["pattern"],
    additionalProperties: false,
  },
  parseInput(value) {
    const input = argumentObject(value, ["pattern", "path", "limit"]);
    return {
      pattern: parseGlobPattern(input.pattern, "pattern"),
      ...(input.path !== undefined ? { path: parsePath(input.path) } : {}),
      limit: parseOptionalInteger(input.limit, "limit", 100, 1, GLOB_LIMIT_MAX),
    };
  },
  async execute(args, context) {
    const root = await ensureToolspace(context);
    let base = "";
    if (args.path !== undefined) {
      await inspectPath(root, args.path, { directoriesOnly: true });
      base = args.path;
    }
    const matcher = globToRegExp(args.pattern);
    const { entries, truncated: walkTruncated } = await walkEntries(root, base, context);
    const matched: GlobResult["entries"] = [];
    let truncated = walkTruncated;
    for (const entry of entries) {
      const relativeToBase = base ? entry.path.slice(base.length + 1) : entry.path;
      if (!matcher.test(relativeToBase)) continue;
      if (matched.length >= args.limit) {
        truncated = true;
        break;
      }
      matched.push({ path: entry.path, size: entry.size, modifiedAt: entry.modifiedAt });
    }
    matched.sort((left, right) => left.path.localeCompare(right.path, "en"));
    return { entries: matched, truncated };
  },
};

const filesGrep: RegisteredTool<GrepInput, GrepResult> = {
  name: "files.grep",
  version: 1,
  description: "Search toolspace file contents for a literal string, bounded and in-process.",
  capability: "files",
  risk: "read",
  approval: "never",
  timeoutMs: 5_000,
  maxResultBytes: 50_000,
  inputJsonSchema: {
    type: "object",
    properties: {
      pattern: { type: "string", minLength: 1, maxLength: GREP_PATTERN_MAX },
      path: { type: "string", minLength: 1, maxLength: FILE_PATH_MAX },
      glob: { type: "string", minLength: 1, maxLength: GLOB_PATTERN_MAX },
      maxMatches: { type: "integer", minimum: 1, maximum: GREP_MAX_MATCHES_MAX },
    },
    required: ["pattern"],
    additionalProperties: false,
  },
  parseInput(value) {
    const input = argumentObject(value, ["pattern", "path", "glob", "maxMatches"]);
    const pattern = parseString(input.pattern, "pattern", GREP_PATTERN_MAX);
    if (pattern.length < 1) throw new InvalidToolArgumentError("pattern must not be empty");
    return {
      pattern,
      ...(input.path !== undefined ? { path: parsePath(input.path) } : {}),
      ...(input.glob !== undefined ? { glob: parseGlobPattern(input.glob, "glob") } : {}),
      maxMatches: parseOptionalInteger(input.maxMatches, "maxMatches", 100, 1, GREP_MAX_MATCHES_MAX),
    };
  },
  async execute(args, context) {
    const root = await ensureToolspace(context);
    let base = "";
    let singleFile: string | null = null;
    if (args.path !== undefined) {
      const inspected = await inspectPath(root, args.path);
      if (inspected.stat?.isFile()) {
        singleFile = args.path;
      } else if (inspected.stat?.isDirectory()) {
        base = args.path;
      } else {
        throw new ToolExecutionError("validation", "The requested path is not a file or directory.");
      }
    }
    const globMatcher = args.glob !== undefined ? globToRegExp(args.glob) : null;
    const matches: GrepResult["matches"] = [];
    let truncated = false;
    let filesScanned = 0;
    const scanFile = async (relativePath: string): Promise<void> => {
      if (truncated) return;
      assertNotAborted(context);
      let text: string;
      try {
        ({ text } = await readTextFile(root, relativePath));
      } catch {
        // Binary, oversized or unreadable files are skipped, never fatal to the search.
        filesScanned += 1;
        return;
      }
      filesScanned += 1;
      const lines = splitLines(text);
      for (let index = 0; index < lines.length; index += 1) {
        if (lines[index].includes(args.pattern)) {
          if (matches.length >= args.maxMatches) {
            truncated = true;
            return;
          }
          matches.push({
            path: relativePath,
            line: index + 1,
            text: Array.from(lines[index]).slice(0, MATCH_TEXT_MAX).join(""),
          });
        }
      }
    };
    if (singleFile !== null) {
      await scanFile(singleFile);
    } else {
      const { entries, truncated: walkTruncated } = await walkEntries(root, base, context);
      truncated = walkTruncated;
      for (const entry of entries) {
        if (!entry.isFile) continue;
        if (globMatcher) {
          const relativeToBase = base ? entry.path.slice(base.length + 1) : entry.path;
          if (!globMatcher.test(relativeToBase)) continue;
        }
        await scanFile(entry.path);
        if (truncated) break;
      }
    }
    matches.sort((left, right) => left.path.localeCompare(right.path, "en") || left.line - right.line);
    return { matches, truncated, filesScanned };
  },
};

const filesEdit: RegisteredTool<EditInput, EditResult> = {
  name: "files.edit",
  version: 1,
  description: "Surgically replace text in one file; requires the current SHA-256 hash and approval.",
  capability: "files",
  risk: "write",
  approval: "required",
  timeoutMs: 5_000,
  maxResultBytes: 50_000,
  inputJsonSchema: {
    type: "object",
    properties: {
      path: { type: "string", minLength: 1, maxLength: FILE_PATH_MAX },
      oldText: { type: "string", minLength: 1, maxLength: EDIT_TEXT_MAX },
      newText: { type: "string", maxLength: EDIT_TEXT_MAX },
      expectedHash: { type: "string", minLength: 64, maxLength: 64 },
      replaceAll: { type: "boolean" },
    },
    required: ["path", "oldText", "newText", "expectedHash"],
    additionalProperties: false,
  },
  parseInput(value) {
    const input = argumentObject(value, ["path", "oldText", "newText", "expectedHash", "replaceAll"]);
    const oldText = parseString(input.oldText, "oldText", EDIT_TEXT_MAX);
    if (oldText.length < 1) throw new InvalidToolArgumentError("oldText must not be empty");
    const newText = parseString(input.newText, "newText", EDIT_TEXT_MAX);
    const expectedHash = input.expectedHash;
    if (typeof expectedHash !== "string" || !/^[a-f\d]{64}$/i.test(expectedHash)) {
      throw new InvalidToolArgumentError("expectedHash must be a SHA-256 hex digest");
    }
    if (input.replaceAll !== undefined && typeof input.replaceAll !== "boolean") {
      throw new InvalidToolArgumentError("replaceAll must be a boolean");
    }
    return {
      path: parsePath(input.path),
      oldText,
      newText,
      expectedHash: expectedHash.toLowerCase(),
      replaceAll: input.replaceAll === true,
    };
  },
  async execute(args, context) {
    const root = await ensureToolspace(context);
    const { target, parent } = await checkParentDirectory(root, args.path);
    return withPathLocks(root, [args.path], async () => {
      const inspected = await inspectPath(root, args.path, { filesOnly: true });
      if (!inspected.stat) throw new ToolExecutionError("not_found", "No file exists at that path.");
      const { text: current } = await readTextFile(root, args.path);
      if (sha256Hex(current) !== args.expectedHash) {
        throw new ToolExecutionError("conflict", "The file changed since it was read; edit requires a matching expected hash.");
      }
      const occurrences = countOccurrences(current, args.oldText);
      if (occurrences === 0) {
        throw new ToolExecutionError("conflict", "The text to replace was not found in the file.");
      }
      if (occurrences > 1 && !args.replaceAll) {
        throw new ToolExecutionError("conflict", "The text to replace occurs more than once; set replaceAll to replace every occurrence.");
      }
      const next = args.replaceAll ? current.split(args.oldText).join(args.newText) : current.replace(args.oldText, args.newText);
      const content = Buffer.from(next, "utf8");
      if (content.byteLength > FILE_BYTES_MAX) {
        throw new ToolExecutionError("validation", `Content exceeds the ${FILE_BYTES_MAX}-byte operation limit.`);
      }
      await atomicReplace(root, args.path, target, parent, content, context);
      return { path: args.path, bytes: content.byteLength, contentHash: sha256Hex(next), occurrences };
    });
  },
};

export const FILE_TOOLS: RegisteredToolEntry[] = [
  eraseRegisteredTool(filesList),
  eraseRegisteredTool(filesRead),
  eraseRegisteredTool(filesCreate),
  eraseRegisteredTool(filesUpdate),
  eraseRegisteredTool(filesMove),
  eraseRegisteredTool(filesArchive),
  eraseRegisteredTool(filesReadRange),
  eraseRegisteredTool(filesGlob),
  eraseRegisteredTool(filesGrep),
  eraseRegisteredTool(filesEdit),
];

/**
 * Pure path/confinement helpers shared with the Phase 2 virtual filesystem (CR-2B). Exporting
 * them does not change any registered tool; the `/toolspace/` mount reuses this exact logic so
 * there is a single confinement implementation.
 */
export {
  FILE_BYTES_MAX,
  FILE_PATH_MAX,
  FILE_RESULT_MAX_BYTES,
  ensureToolspace,
  inspectPath,
  parsePath,
  resolveInside,
};
