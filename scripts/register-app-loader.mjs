import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { registerHooks } from "node:module";
import ts from "typescript";

const root = path.resolve(process.cwd());

function resolveTsCandidate(basePath) {
  for (const suffix of ["", ".ts", ".tsx", ".js", ".mjs", "/index.ts"]) {
    try {
      const resolved = `${basePath}${suffix}`;
      readFileSync(resolved);
      return pathToFileURL(resolved).href;
    } catch {
      // Try the next extension.
    }
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const candidate = path.join(root, "src", specifier.slice(2));
      const url = resolveTsCandidate(candidate);
      if (url) return { url, shortCircuit: true };
    } else if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentPath = fileURLToPath(context.parentURL);
      if (parentPath.startsWith(path.join(root, "src"))) {
        const candidate = path.resolve(path.dirname(parentPath), specifier);
        const url = resolveTsCandidate(candidate);
        if (url) return { url, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && /\.(?:ts|tsx)$/.test(new URL(url).pathname)) {
      const filename = fileURLToPath(url);
      const source = readFileSync(filename, "utf8");
      const output = ts.transpileModule(source, {
        fileName: filename,
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
          verbatimModuleSyntax: true,
        },
      }).outputText;
      return { format: "module", source: output, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
