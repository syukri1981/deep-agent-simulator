import { register } from "node:module";

// `register()` is available on Node 20.6+ and Node 22. Keep one hook implementation
// for tests/operator CLI (`--import`) and MCP (`--loader`) so their resolution rules
// cannot drift. The react-server condition remains the caller's responsibility and
// the real `server-only` package is never shimmed.
register("./radof-mcp-loader.mjs", import.meta.url);
