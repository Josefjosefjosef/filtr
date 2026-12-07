#!/usr/bin/env node
/**
 * Rotate the durable previous partner-registry snapshot (TEMP/cache only, never repo).
 * Usage:
 *   node scripts/iu-cj-durable-previous-registry-rotate-v1.mjs --registry <path> --dest <path-outside-repo>
 */
import fs from "node:fs";
import path from "node:path";
import { writeDurablePreviousRegistry } from "./iu-cj-affiliate-joined-ended-inventory-v1.mjs";

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : null;
}

const registryPath = argValue("--registry");
const dest = argValue("--dest");
if (!registryPath || !dest) {
  console.error("USAGE: --registry <path> --dest <path-outside-repo>");
  process.exit(2);
}
const registry = JSON.parse(fs.readFileSync(path.resolve(registryPath), "utf8"));
const result = writeDurablePreviousRegistry(registry, dest);
console.log(JSON.stringify({ IU_CJ_DURABLE_PREVIOUS_REGISTRY_ROTATE: result }, null, 2));
// Authoritative CJ registries must write. Non-authoritative / missing dest stays soft.
if (!result.ok && result.reason !== "not_cj_authoritative" && result.reason !== "missing_dest") {
  process.exit(1);
}
