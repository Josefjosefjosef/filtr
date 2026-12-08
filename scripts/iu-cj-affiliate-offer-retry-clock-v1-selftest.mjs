import assert from "node:assert/strict";
import { applyFreshnessToOffersDocument } from "./iu-cj-affiliate-phase3z-offers-freshness-v32.mjs";

const nowMs = Date.parse("2026-12-04T06:15:44.257Z");
const loaded = "2026-12-04T06:00:00.000Z";
const existing = "2026-12-04T09:00:00.000Z";
const doc = {
  sections: [
    {
      sectionKey: "aff-boty",
      coupons: [
        {
          offerId: "17310669",
          kind: "coupon",
          validFrom: "2026-06-23T22:00:00.000Z",
          validTo: "2026-12-30T23:00:00.000Z",
          publicationReady: true,
          offerLoadedAt: loaded,
        },
        {
          offerId: "keep",
          kind: "coupon",
          validFrom: "2026-06-23T22:00:00.000Z",
          validTo: "2026-12-30T23:00:00.000Z",
          publicationReady: true,
          nextCheckAt: existing,
          offerLoadedAt: loaded,
        },
      ],
      actions: [
        {
          offerId: "no-clock",
          kind: "action",
          validFrom: "2026-06-23T22:00:00.000Z",
          validTo: "2026-12-30T23:00:00.000Z",
          publicationReady: true,
        },
      ],
      products: [],
    },
  ],
};
const applied = applyFreshnessToOffersDocument(doc, { nowMs });
const rows = applied.doc.sections[0];
const scheduled = rows.coupons.find((row) => row.offerId === "17310669");
const kept = rows.coupons.find((row) => row.offerId === "keep");
const action = rows.actions[0];
assert.equal(scheduled.nextCheckAt, "2026-12-04T12:00:00.000Z");
assert.equal(scheduled.sourceUpdatedAt, null);
assert.notEqual(scheduled.freshnessStatus, "SOURCE_FRESH");
assert.equal(kept.nextCheckAt, existing);
assert.equal(action.nextCheckAt, "2026-12-04T12:15:44.257Z");
assert.equal(action.lastCheckedAt, "2026-12-04T06:15:44.257Z");
assert.equal(action.sourceUpdatedAt, null);
assert.notEqual(action.freshnessStatus, "SOURCE_FRESH");
process.stdout.write("IU_CJ_OFFER_RETRY_CLOCK_SELFTEST OK\n");
