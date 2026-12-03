#!/usr/bin/env node
import assert from "node:assert/strict";
import {
  stagingFetchComplete,
  resolveAdvertiserLookupWithLkg,
  resolveLinkSearchWithLkg,
} from "./iu-cj-affiliate-catalog-sync-fetch-v1.mjs";

assert.equal(stagingFetchComplete({}, false), false);
assert.equal(stagingFetchComplete({ fetchComplete: true }, false), true);
assert.equal(stagingFetchComplete({ fetchComplete: true }, true), false);
assert.equal(stagingFetchComplete({ fetchComplete: false }, false), false);

const carried = resolveAdvertiserLookupWithLkg({
  liveOk: false,
  liveReason: "network_error",
  priorAdvertisers: [{ advertiserId: "42" }],
});
assert.equal(carried.apiOutage, false);
assert.equal(carried.advertiserSource, "prior_staging_lkg");
assert.equal(carried.advertisers[0].advertiserId, "42");

const linksCarried = resolveLinkSearchWithLkg({
  couponOk: false,
  textOk: false,
  couponReason: "http_503",
  textReason: "http_503",
  priorLinks: [{ linkId: "99" }],
});
assert.equal(linksCarried.apiOutage, false);
assert.equal(linksCarried.linkSource, "prior_staging_lkg");
assert.equal(linksCarried.links[0].linkId, "99");

console.log(JSON.stringify({
  IU_CJ_CATALOG_SYNC_FETCH_SELFTEST: "PASS",
  missingFetchComplete: false,
  liveHttp: false,
  advertiserLkgCarry: true,
  linkLkgCarry: true,
}));
