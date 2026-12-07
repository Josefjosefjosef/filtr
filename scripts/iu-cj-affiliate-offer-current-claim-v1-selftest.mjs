import assert from "node:assert/strict";
import {
  auditSourceCurrentHonesty,
  classifyOfferCurrentClaim,
} from "./iu-cj-affiliate-phase3z-source-current-priority-refresh-v51-8.mjs";

const bare = classifyOfferCurrentClaim({
  freshnessStatus: "SOURCE_FRESH",
  freshnessReason: "within_window",
  sourceUpdatedAt: null,
});
assert.equal(bare.sourceCurrent, false);
assert.equal(bare.dishonest, true);
assert.equal(bare.reasons[0], "CLAIMED_CURRENT_WITHOUT_AUTHORITATIVE_SOURCE");

const proved = classifyOfferCurrentClaim({
  freshnessStatus: "SOURCE_FRESH",
  sourceUpdatedAt: "2026-12-04T06:00:00.000Z",
  sourceFreshLabelForbidden: false,
});
assert.equal(proved.sourceCurrent, true);
assert.equal(proved.dishonest, false);

const forbidden = classifyOfferCurrentClaim({
  freshnessStatus: "SOURCE_FRESH",
  sourceUpdatedAt: "2026-12-04T06:00:00.000Z",
  sourceFreshLabelForbidden: true,
});
assert.equal(forbidden.sourceCurrent, false);
assert.equal(forbidden.dishonest, true);

const doc = {
  sections: [
    {
      coupons: [{ freshnessStatus: "SOURCE_FRESH", sourceUpdatedAt: null }],
      actions: [{ freshnessStatus: "FETCH_RECENT_SOURCE_AGE_UNKNOWN" }],
      products: [],
    },
  ],
};
const audit = auditSourceCurrentHonesty(doc, { nowMs: Date.parse("2026-12-04T09:24:37.779Z") });
assert.equal(audit.counts.offers, 2);
assert.equal(audit.counts.offerDishonest, 1);
assert.equal(audit.counts.offerSourceCurrent, 0);
assert.equal(audit.honest, false);
assert.equal(audit.readOnly, true);
process.stdout.write("IU_CJ_OFFER_CURRENT_CLAIM_SELFTEST OK\n");
