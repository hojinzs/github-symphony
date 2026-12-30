import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Resolve relative to the serving module, never the project being monitored.
const moduleDir = dirname(fileURLToPath(import.meta.url));
const bundledClient = join(moduleDir, "client");
export const clientDistDir = existsSync(bundledClient)
  ? bundledClient
  : join(moduleDir, "../client/dist");
