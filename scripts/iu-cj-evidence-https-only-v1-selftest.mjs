#!/usr/bin/env node
import { httpGetText } from "./iu-cj-affiliate-phase3z-merchant-evidence-v9.mjs";

const failures = [];
function expect(name, cond) {
  if (!cond) failures.push(name);
}

let httpError = "";
try {
  await httpGetText("http://shop.example/deal");
} catch (error) {
  httpError = String(error && error.message ? error.message : error);
}
expect("http_rejected", httpError === "https_required");

let fileError = "";
try {
  await httpGetText("file:///etc/passwd");
} catch (error) {
  fileError = String(error && error.message ? error.message : error);
}
expect("file_rejected", fileError === "https_required");

const ok = failures.length === 0;
console.log(
  JSON.stringify({
    IU_CJ_EVIDENCE_HTTPS_ONLY_V1_SELFTEST: ok ? "PASS" : "FAIL",
    fail: failures.length,
    failures,
  }),
);
process.exit(ok ? 0 : 1);
