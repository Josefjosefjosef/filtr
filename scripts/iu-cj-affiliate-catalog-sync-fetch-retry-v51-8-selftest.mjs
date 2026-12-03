#!/usr/bin/env node
/**
 * V51.8 — fetch-staging retry + partial link-stream fail-closed selftest.
 * No live CJ HTTP; exercises retry classification + outage decision rules.
 */
import assert from "node:assert/strict";
import {
  resolveAdvertiserLookupWithLkg,
  resolveLinkSearchWithLkg,
} from "./iu-cj-affiliate-catalog-sync-fetch-v1.mjs";

function isRetryableFetchFailure(res) {
  if (!res) return true;
  if (res.networkError) return true;
  const status = Number(res.status) || 0;
  if (status === 429) return true;
  if (status >= 500 && status <= 599) return true;
  if (status === 0) return true;
  return false;
}

function decideApiOutage({ advertiserOk, couponOk, textOk, linksLen, couponMatched, textMatched }) {
  let apiOutage = false;
  const incompleteStreams = [];
  if (!advertiserOk) apiOutage = true;
  if (!couponOk) incompleteStreams.push("link_search_coupon");
  if (!textOk) incompleteStreams.push("link_search_text");
  if (!couponOk && !textOk) apiOutage = true;
  if (
    linksLen === 0 &&
    ((couponOk && (couponMatched || 0) > 0) || (textOk && (textMatched || 0) > 0))
  ) {
    apiOutage = true;
  }
  return {
    apiOutage,
    incompleteStreams,
    fetchComplete: incompleteStreams.length === 0 && !apiOutage,
  };
}

assert.equal(isRetryableFetchFailure({ networkError: true, status: 0 }), true);
assert.equal(isRetryableFetchFailure({ networkError: false, status: 429 }), true);
assert.equal(isRetryableFetchFailure({ networkError: false, status: 503 }), true);
assert.equal(isRetryableFetchFailure({ networkError: false, status: 400 }), false);
assert.equal(isRetryableFetchFailure({ networkError: false, status: 401 }), false);

// Historical 43855141956 shape: advertisers + one link stream OK → not full outage.
const partial = decideApiOutage({
  advertiserOk: true,
  couponOk: false,
  textOk: true,
  linksLen: 715,
  couponMatched: 0,
  textMatched: 800,
});
assert.equal(partial.apiOutage, false, "partial single-stream failure is not apiOutage");
assert.equal(partial.fetchComplete, false, "incompleteStreams keep fetchComplete=false");
assert.ok(partial.incompleteStreams.includes("link_search_coupon"));

const bothFail = decideApiOutage({
  advertiserOk: true,
  couponOk: false,
  textOk: false,
  linksLen: 0,
  couponMatched: 0,
  textMatched: 0,
});
assert.equal(bothFail.apiOutage, true, "both link streams fail → apiOutage");

const advFail = decideApiOutage({
  advertiserOk: false,
  couponOk: true,
  textOk: true,
  linksLen: 10,
  couponMatched: 10,
  textMatched: 10,
});
assert.equal(advFail.apiOutage, true, "advertiser lookup fail without LKG → apiOutage");

const noLkg = resolveAdvertiserLookupWithLkg({
  liveOk: false,
  liveReason: "http_503",
  liveRecords: [],
  priorAdvertisers: [],
});
assert.equal(noLkg.apiOutage, true, "no prior advertisers → still apiOutage");
assert.equal(noLkg.advertiserSource, "none");
assert.equal(noLkg.advertisers.length, 0);

const withLkg = resolveAdvertiserLookupWithLkg({
  liveOk: false,
  liveReason: "http_503",
  liveRecords: [],
  priorAdvertisers: [{ advertiserId: "111" }, { advertiserId: "222" }],
});
assert.equal(withLkg.apiOutage, false, "prior staging advertisers clear apiOutage");
assert.equal(withLkg.advertiserSource, "prior_staging_lkg");
assert.equal(withLkg.advertiserLiveOk, false);
assert.equal(withLkg.advertisers.length, 2);
assert.ok(String(withLkg.incompleteStream || "").startsWith("advertiser_lookup_lkg:"));

const liveOk = resolveAdvertiserLookupWithLkg({
  liveOk: true,
  liveReason: "complete",
  liveRecords: [{ advertiserId: "999" }],
  priorAdvertisers: [{ advertiserId: "111" }],
});
assert.equal(liveOk.apiOutage, false);
assert.equal(liveOk.advertiserSource, "live_lookup");
assert.equal(liveOk.advertiserLiveOk, true);
assert.equal(liveOk.advertisers[0].advertiserId, "999");
assert.equal(liveOk.incompleteStream, null);

// Catchup 47029319014 shape: advertisers live OK, both link streams fail, prior links exist.
const linksNoLkg = resolveLinkSearchWithLkg({
  couponOk: false,
  textOk: false,
  couponReason: "http_503",
  textReason: "http_503",
  liveLinks: [],
  priorLinks: [],
});
assert.equal(linksNoLkg.apiOutage, true, "both link streams fail without LKG → apiOutage");
assert.equal(linksNoLkg.linkSource, "none");

const linksWithLkg = resolveLinkSearchWithLkg({
  couponOk: false,
  textOk: false,
  couponReason: "http_503",
  textReason: "network_error",
  liveLinks: [],
  priorLinks: [{ linkId: "L1" }, { linkId: "L2" }],
});
assert.equal(linksWithLkg.apiOutage, false, "prior staging links clear apiOutage");
assert.equal(linksWithLkg.linkSource, "prior_staging_lkg");
assert.equal(linksWithLkg.linkLiveOk, false);
assert.equal(linksWithLkg.links.length, 2);
assert.ok(String(linksWithLkg.incompleteStream || "").startsWith("link_search_lkg:"));

const linksPartialLive = resolveLinkSearchWithLkg({
  couponOk: false,
  textOk: true,
  couponReason: "http_503",
  textReason: "complete",
  liveLinks: [{ linkId: "T1" }],
  priorLinks: [{ linkId: "OLD" }],
});
assert.equal(linksPartialLive.apiOutage, false);
assert.equal(linksPartialLive.linkSource, "live_link_search");
assert.equal(linksPartialLive.linkLiveOk, true);
assert.equal(linksPartialLive.links[0].linkId, "T1");

console.log(
  JSON.stringify({
    IU_CJ_FETCH_RETRY_PARTIAL_OUTAGE_SELFTEST: "PASS",
    partialApiOutage: partial.apiOutage,
    partialFetchComplete: partial.fetchComplete,
    advertiserLkgClearsOutage: withLkg.apiOutage === false,
    advertiserNoLkgOutage: noLkg.apiOutage === true,
    linkLkgClearsOutage: linksWithLkg.apiOutage === false,
    linkNoLkgOutage: linksNoLkg.apiOutage === true,
  })
);
