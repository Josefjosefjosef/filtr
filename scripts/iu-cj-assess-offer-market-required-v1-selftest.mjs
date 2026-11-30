import assert from "node:assert/strict";
import { assessOffer } from "./iu-cj-affiliate-phase2-lib.mjs";

const ref = new Date("2026-06-15T12:00:00Z");
const base = {
  promotionStartDate: "2026-01-01 00:00:00.0",
  promotionEndDate: "2026-12-31 23:59:59.0",
  couponCode: "CZ10",
  description: "10% sleva na vybrané zboží",
  promotionType: "Coupon",
};

const missing = assessOffer({ ...base }, ref);
assert.equal(missing.publishReady, false);
assert.equal(missing.publishBlockers.includes("market_targeting_unknown"), true);

const literalNull = assessOffer({ ...base, targetedCountries: "null" }, ref);
assert.equal(literalNull.publishReady, false);
assert.equal(literalNull.publishBlockers.includes("market_targeting_unknown"), true);

const us = assessOffer({ ...base, targetedCountries: "US" }, ref);
assert.equal(us.publishReady, false);
assert.equal(us.publishBlockers.includes("market_not_targeting_cz"), true);

const cz = assessOffer({ ...base, targetedCountries: "CZ" }, ref);
assert.equal(cz.publishReady, true);
assert.equal(cz.publishBlockers.includes("market_targeting_unknown"), false);
assert.equal(cz.publishBlockers.includes("market_not_targeting_cz"), false);

console.log(JSON.stringify({
  IU_CJ_ASSESS_OFFER_MARKET_REQUIRED_V1_SELFTEST: "PASS",
  missingReady: missing.publishReady,
  literalNullReady: literalNull.publishReady,
  usReady: us.publishReady,
  czReady: cz.publishReady,
}));
