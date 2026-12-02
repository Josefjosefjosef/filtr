#!/usr/bin/env node
import assert from "node:assert/strict";
import { stagingFetchComplete } from "./iu-cj-affiliate-catalog-sync-fetch-v1.mjs";

assert.equal(stagingFetchComplete({}, false), false);
assert.equal(stagingFetchComplete({ fetchComplete: true }, false), true);
assert.equal(stagingFetchComplete({ fetchComplete: true }, true), false);
assert.equal(stagingFetchComplete({ fetchComplete: false }, false), false);

console.log(JSON.stringify({
  IU_CJ_CATALOG_SYNC_FETCH_SELFTEST: "PASS",
  missingFetchComplete: false,
  liveHttp: false,
}));
