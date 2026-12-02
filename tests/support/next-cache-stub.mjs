import { register } from "node:module";

/**
 * Stubs the `next/cache` module path for tests that import route-level code.
 *
 * `src/lib/meetings.ts` imports `revalidatePath` from `next/cache` and calls it unconditionally
 * after the insert. Outside the Next bundler that specifier does not resolve — the package ships
 * a top-level `cache.js`, but it is not an exportable subpath — so importing `meetings.ts` in a
 * plain Node test fails with `ERR_MODULE_NOT_FOUND` before any assertion runs (plan finding
 * P-15). This hook intercepts only that one specifier and returns a no-op, leaving every other
 * resolution to the repository loader that runs before it.
 *
 * Registered from a test file's top level, before the dynamic import of the module under test:
 *
 *     import "./support/next-cache-stub.mjs";
 *     const { conveneMeeting } = await import("@/lib/meetings");
 *
 * `register()` is process-wide and additive; the repository loader is already installed by the
 * `--import` flag, so both hooks compose.
 */

export const NEXT_CACHE_STUB_SOURCE = 'export function revalidatePath() {}\nexport function revalidateTag() {}\n';

let installed = false;

export function installNextCacheStub() {
  if (installed) return;
  installed = true;
  register(
    `data:text/javascript,${encodeURIComponent(`
export async function resolve(specifier, context, nextResolve) {
  if (specifier === "next/cache") {
    return {
      url: "data:text/javascript,${encodeURIComponent(NEXT_CACHE_STUB_SOURCE)}",
      shortCircuit: true,
    };
  }
  return nextResolve(specifier, context);
}
`)}`,
  );
}

installNextCacheStub();
