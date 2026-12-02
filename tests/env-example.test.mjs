import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"]);

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await sourceFiles(absolute));
    else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name))) files.push(absolute);
  }
  return files;
}

test(".env.example documents every literal process.env read under src and scripts", async () => {
  const reads = new Map();
  for (const directory of ["src", "scripts"]) {
    for (const file of await sourceFiles(path.join(root, directory))) {
      const source = await readFile(file, "utf8");
      const lines = source.split("\n");
      lines.forEach((line, index) => {
        const patterns = [
          /process\.env\.([A-Z_][A-Z0-9_]*)/g,
          /process\.env\s*\[\s*(["'])([A-Z_][A-Z0-9_]*)\1\s*\]/g,
        ];
        for (const pattern of patterns) {
          for (const match of line.matchAll(pattern)) {
            const key = match[1] ?? match[2];
            if (!reads.has(key)) reads.set(key, []);
            reads.get(key).push(`${path.relative(root, file)}:${index + 1}`);
          }
        }
      });
    }
  }
  const example = await readFile(path.join(root, ".env.example"), "utf8");
  const documented = new Set(Array.from(example.matchAll(/^\s*#?\s*([A-Z_][A-Z0-9_]*)=/gm), (match) => match[1]));
  const missing = Array.from(reads.keys()).filter((key) => !documented.has(key)).sort();
  assert.ok(reads.size > 0, "literal environment scan must find source reads");
  assert.deepEqual(missing, [], missing.map((key) => `${key}: ${reads.get(key).join(", ")}`).join("\n"));
  // Dynamic provider key slots and computed flags are intentionally outside this literal-read
  // gate. Reviewers must inspect those accesses separately; extra example entries are allowed.
});
