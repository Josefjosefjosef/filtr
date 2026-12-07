import assert from "node:assert/strict";
import { classifyMissingPublishedProduct } from "./iu-cj-affiliate-phase3z-publication-lkg-v51-8.mjs";

const nowMs = Date.parse("2026-12-04T06:15:44.257Z");
const prev = {
  key: "7923950|6881/38",
  advertiserId: "7923950",
  product: {
    advertiserId: "7923950",
    productId: "6881/38",
    affiliateUrl: "https://www.kqzyfj.com/click-1",
    lastCheckedAt: "2026-12-01T00:00:00.000Z",
  },
};

const incomplete = classifyMissingPublishedProduct(prev, {
  nowMs,
  fetchedAdvertisers: new Set(["7923950"]),
  incompleteAdvertisers: new Set(["7923950"]),
});
assert.equal(incomplete.carryForward, true);
assert.notEqual(incomplete.publicationClass, "CONFIRMED_REMOVED");
assert.notEqual(incomplete.classId, "RECOVERED");

const notFetched = classifyMissingPublishedProduct(prev, { nowMs });
assert.equal(notFetched.carryForward, true);
assert.notEqual(notFetched.publicationClass, "CONFIRMED_REMOVED");

const removed = classifyMissingPublishedProduct(prev, {
  nowMs,
  missByKey: new Map([[prev.key, { decision: "REMOVE_CONFIRMED" }]]),
});
assert.equal(removed.carryForward, false);
assert.equal(removed.publicationClass, "CONFIRMED_REMOVED");

process.stdout.write("IU_CJ_LKG_ABSENCE_NOT_RECOVERY_SELFTEST OK\n");
