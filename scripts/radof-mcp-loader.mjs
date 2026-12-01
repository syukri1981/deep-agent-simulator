import { existsSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const typescript = require("typescript");
const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceRoot = `${path.join(repositoryRoot, "src")}${path.sep}`;
const extensions = [".ts", ".tsx", ".js", ".mjs", ".cjs", ".json"];

function sourceFile(basePath) {
  if (path.extname(basePath)) return existsSync(basePath) ? basePath : null;
  for (const extension of extensions) {
    const candidate = `${basePath}${extension}`;
    if (existsSync(candidate)) return candidate;
  }
  for (const extension of extensions) {
    const candidate = path.join(basePath, `index${extension}`);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  let candidate = null;
  if (specifier.startsWith("@/")) {
    candidate = sourceFile(path.resolve(repositoryRoot, "src", specifier.slice(2)));
  } else if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
    const parentPath = fileURLToPath(context.parentURL);
    if (parentPath.startsWith(sourceRoot)) {
      candidate = sourceFile(path.resolve(path.dirname(parentPath), specifier));
    }
  }
  if (candidate) return { url: pathToFileURL(candidate).href, shortCircuit: true };
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (!url.startsWith("file:")) return nextLoad(url, context);
  const filename = fileURLToPath(url);
  if (!filename.startsWith(sourceRoot) || !/\.tsx?$/.test(filename)) return nextLoad(url, context);

  const loaded = await nextLoad(url, context);
  if (loaded.source === undefined || loaded.source === null) return loaded;
  const source = typeof loaded.source === "string" ? loaded.source : Buffer.from(loaded.source).toString("utf8");
  const transpiled = typescript.transpileModule(source, {
    compilerOptions: {
      target: typescript.ScriptTarget.ES2022,
      module: typescript.ModuleKind.ESNext,
      jsx: typescript.JsxEmit.ReactJSX,
      esModuleInterop: true,
      verbatimModuleSyntax: false,
    },
    fileName: filename,
  });
  return { format: "module", source: transpiled.outputText, shortCircuit: true };
}
