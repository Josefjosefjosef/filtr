import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isCjTrackingUrl } from "./iu-cj-affiliate-catalog-sync-publish-gate-v1.mjs";
import { CJ_TRACKING_URL_SOURCE, isStrictCjTrackingUrl } from "./iu-cj-strict-tracking-url-source-v1.mjs";
import { patchCatalogJsRuntime } from "./iu-cj-affiliate-phase3z-v16-apply-public-swap.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const samples = [
  ["https://www.anrdoezrs.net/click-101883843-15802025", true],
  ["https://www.anrdoezrs.com/click-1-2", true],
  ["https://www.jdoqocy.com/click-9-9", true],
  ["https://www.dpbolvw.net/click-1-2", true],
  ["https://www.kqzyfj.com/click-1-2", true],
  ["https://www.tkqlhce.net/click-1-2", true],
  ["https://anrdoezrs.net/click-1-2", false],
  ["http://www.anrdoezrs.net/click-1-2", false],
  ["https://www.anrdoezrs.net/", false],
  ["https://www.ftjcfx.com/click-1-2", false],
  ["https://www.qksrv.net/click-1-2", false],
  ["https://evil.example/click-1-2?host=anrdoezrs", false],
  ["https://www.anrdoezrs.net.evil.com/click-1-2", false],
];
let failed = 0;
if (!CJ_TRACKING_URL_SOURCE.includes("anrdoezrs")) failed += 1;
for (const sample of samples) {
  const url = sample[0];
  const expected = sample[1];
  const strict = isStrictCjTrackingUrl(url);
  const gate = isCjTrackingUrl(url);
  if (strict !== expected || gate !== expected) {
    failed += 1;
    process.stdout.write("FAIL " + url + " strict=" + String(strict) + " gate=" + String(gate) + "\n");
  }
}
const fixture = [
  'var IU_AFF_MANAGED_PUBLIC_PATH = "/projects/data/iu-affiliate-cj-managed-public-v1.json";',
  "window.iuAffiliateApplyManagedPublicOverlay = applyManagedPublicOverlay;",
].join("\n");
const patched = patchCatalogJsRuntime(fixture);
const patchedBad = /ftjcfx|lduhtrp|tqlkg|pjatrk/.test(patched);
const patchedStrict = patched.includes("www\\.(anrdoezrs|jdoqocy|dpbolvw|kqzyfj|tkqlhce)");
const probes = [
  "iu-cj-affiliate-phase3z-browser-dom-v51-4-prod.mjs",
  "iu-cj-affiliate-phase3z-browser-dom-v51-5-prod.mjs",
];
let probeBad = false;
for (const name of probes) {
  const text = fs.readFileSync(path.join(root, name), "utf8");
  const passed = text.split("CJ_TRACKING_URL_SOURCE").length - 1;
  if (passed < 3) probeBad = true;
  if (/ftjcfx|pjatrk|click-101883843/.test(text)) probeBad = true;
}
if (failed || patchedBad || !patchedStrict || probeBad) {
  process.stdout.write(
    JSON.stringify({
      IU_CJ_STRICT_TRACKING_URL_SOURCE_SELFTEST: "FAIL",
      failed,
      patchedBad,
      patchedStrict,
      probeBad,
    }) + "\n"
  );
  process.exit(1);
}
process.stdout.write(
  JSON.stringify({
    IU_CJ_STRICT_TRACKING_URL_SOURCE_SELFTEST: "PASS",
    cases: samples.length,
    swapGeneratorStrict: true,
    probesStrict: true,
    swapNotExecuted: true,
  }) + "\n"
);
