import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const API_DIR = new URL("../src/app/api/", import.meta.url);
const spec = JSON.parse(readFileSync(new URL("../public/openapi.json", import.meta.url), "utf8"));

/** "GET /api/events/{id}" for every handler exported under src/app/api. */
function implementedOperations(): string[] {
  return readdirSync(API_DIR, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    // NextAuth's catch-all is its own API, documented by NextAuth.
    .filter((file) => file.endsWith("route.ts") && !file.startsWith("auth/"))
    .flatMap((file) => {
      const path = `/api/${file.replace(/\/route\.ts$/, "").replace(/\[(\w+)\]/g, "{$1}")}`;
      const source = readFileSync(new URL(file, API_DIR), "utf8");
      const methods = source.matchAll(/export async function (GET|POST|PUT|PATCH|DELETE)\b/g);
      return [...methods].map(([, method]) => `${method} ${path}`);
    })
    .sort();
}

test("openapi.json documents exactly the routes that exist", () => {
  const documented = Object.entries(spec.paths as Record<string, object>)
    .flatMap(([path, item]) => Object.keys(item).map((m) => `${m.toUpperCase()} ${path}`))
    .sort();
  assert.deepEqual(documented, implementedOperations());
});
