#!/usr/bin/env node
import { assertFetchAllowed } from "./iu-cj-affiliate-phase2-offer-landing-lib.mjs";

const failures = [];
function expect(name, cond) {
  if (!cond) failures.push(name);
}

const httpPublic = await assertFetchAllowed("http://shop.example/deal");
expect("http_public_blocked", httpPublic.ok === false && httpPublic.reason === "https_required");

const httpLoopback = await assertFetchAllowed("http://127.0.0.1/");
expect("http_loopback_blocked", httpLoopback.ok === false);

const httpsLoopback = await assertFetchAllowed("https://127.0.0.1/");
expect(
  "https_loopback_private",
  httpsLoopback.ok === false && httpsLoopback.reason === "private_or_blocked_host",
);

const fileUrl = await assertFetchAllowed("file:///etc/passwd");
expect("file_protocol_blocked", fileUrl.ok === false && fileUrl.reason === "unsupported_protocol");

const ok = failures.length === 0;
console.log(
  JSON.stringify({
    IU_CJ_LANDING_HTTPS_ONLY_V1_SELFTEST: ok ? "PASS" : "FAIL",
    fail: failures.length,
    failures,
  }),
);
process.exit(ok ? 0 : 1);
