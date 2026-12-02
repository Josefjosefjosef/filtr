#!/usr/bin/env node
import assert from "node:assert/strict";
import { countManagedPublicActive } from "./iu-cj-affiliate-phase3k-coverage-equation-v1.mjs";

const active = countManagedPublicActive([
  { advertiserId: "1", active: true },
  { advertiserId: "2" },
  { advertiserId: "3", active: false },
  null,
]);
assert.equal(active, 1);
assert.equal(countManagedPublicActive(null), 0);

console.log(JSON.stringify({
  IU_CJ_PHASE3K_COVERAGE_EQUATION_SELFTEST: "PASS",
  active,
  liveRead: false,
}));
