import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadInventoryFromArtifacts,
  readDurablePreviousRegistry,
  writeDurablePreviousRegistry,
} from "./iu-cj-affiliate-joined-ended-inventory-v1.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const checks = [];
function check(name, cond) {
  checks.push(name + "=" + (cond === true ? "PASS" : "FAIL"));
}

const current = {
  stagingMeta: { sourceKind: "cj_api_xml" },
  generatedAt: "2026-11-30T00:00:00.000Z",
  partners: [
    { advertiserId: "1", relationshipStatus: "joined", affiliateUrl: "https://secret.example/1" },
    { advertiserId: "2", relationshipStatus: "joined" },
  ],
};
const previous = {
  stagingMeta: { sourceKind: "cj_api_xml" },
  generatedAt: "2026-11-29T00:00:00.000Z",
  partners: [
    { advertiserId: "1", relationshipStatus: "joined", note: "drop-me" },
    { advertiserId: "2", relationshipStatus: "joined" },
    { advertiserId: "6", relationshipStatus: "joined" },
  ],
};
const offersPublic = { sections: [], stats: { partners: 0, advertisersWithOffers: 0 } };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "iu-cj-prev-reg-"));
const durable = path.join(dir, "previous.json");
const currentPath = path.join(dir, "current.json");
const offersPath = path.join(dir, "offers.json");
fs.writeFileSync(currentPath, JSON.stringify(current));
fs.writeFileSync(offersPath, JSON.stringify(offersPublic));

const email = writeDurablePreviousRegistry(
  { stagingMeta: { sourceKind: "email" }, partners: previous.partners },
  durable
);
check("email_not_authoritative", email.ok === false && email.reason === "not_cj_authoritative");
check("email_wrote_nothing", fs.existsSync(durable) === false);

const inside = writeDurablePreviousRegistry(previous, path.join(root, "previous.json"));
check("repo_write_refused", inside.ok === false && inside.reason === "repo_write_refused");

const written = writeDurablePreviousRegistry(previous, durable);
const raw = fs.readFileSync(durable, "utf8");
check("durable_written", written.ok === true && written.partners === 3);
check("durable_omits_note", raw.includes("drop-me") === false && raw.includes("affiliateUrl") === false);

const loaded = loadInventoryFromArtifacts({
  IU_CJ_REGISTRY_PATH: currentPath,
  IU_CJ_OFFERS_PUBLIC_PATH: offersPath,
  IU_CJ_DURABLE_PREVIOUS_REGISTRY_PATH: durable,
});
check("diff_ends_absent_joined", loaded.lists.endedIds.join(",") === "6");
check("diff_count", loaded.ended.fromPreviousRegistryDiff === 1 && loaded.ended.diffSkippedReason === null);

const missing = loadInventoryFromArtifacts({
  IU_CJ_REGISTRY_PATH: currentPath,
  IU_CJ_OFFERS_PUBLIC_PATH: offersPath,
  IU_CJ_DURABLE_PREVIOUS_REGISTRY_PATH: path.join(dir, "absent.json"),
});
check("missing_is_not_unreadable", missing.ended.diffSkippedReason === "no_previous_registry" && missing.ended.fromPreviousRegistryDiff === 0);

fs.writeFileSync(durable, "{", "utf8");
const corrupt = loadInventoryFromArtifacts({
  IU_CJ_REGISTRY_PATH: currentPath,
  IU_CJ_OFFERS_PUBLIC_PATH: offersPath,
  IU_CJ_DURABLE_PREVIOUS_REGISTRY_PATH: durable,
});
check("corrupt_infers_nothing", corrupt.ended.diffSkippedReason === "previous_registry_unreadable" && corrupt.ended.fromPreviousRegistryDiff === 0);
check("corrupt_read", readDurablePreviousRegistry(durable).reason === "unreadable");

const failed = checks.filter((line) => line.endsWith("=FAIL"));
process.stdout.write(checks.join("\n") + "\n");
process.stdout.write(
  JSON.stringify({
    IU_CJ_DURABLE_PREVIOUS_REGISTRY_SELFTEST: failed.length ? "FAIL" : "PASS",
    cases: checks.length,
  }) + "\n"
);
process.exitCode = failed.length ? 1 : 0;
