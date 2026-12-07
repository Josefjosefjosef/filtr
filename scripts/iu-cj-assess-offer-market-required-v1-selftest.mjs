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

const czSk = assessOffer({ ...base, targetedCountries: "CZ, SK" }, ref);
assert.equal(czSk.publishReady, true);
assert.equal(czSk.publishBlockers.includes("market_not_targeting_cz"), false);

const skOnly = assessOffer({ ...base, targetedCountries: "SK" }, ref);
assert.equal(skOnly.publishReady, false);
assert.equal(skOnly.publishBlockers.includes("market_not_targeting_cz"), true);

const czechRepublic = assessOffer({ ...base, targetedCountries: "CZECH REPUBLIC" }, ref);
assert.equal(czechRepublic.publishReady, true);

const currency = assessOffer({ ...base, targetedCountries: "CZK" }, ref);
assert.equal(currency.publishReady, false);
assert.equal(currency.publishBlockers.includes("market_targeting_unknown"), true);
assert.equal(currency.publishBlockers.includes("market_not_targeting_cz"), false);

const czEur = assessOffer({ ...base, targetedCountries: "CZ, EUR" }, ref);
assert.equal(czEur.publishReady, true);

const deEur = assessOffer({ ...base, targetedCountries: "DE, EUR" }, ref);
assert.equal(deEur.publishReady, false);
assert.equal(deEur.publishBlockers.includes("market_not_targeting_cz"), true);

const placeholderNa = assessOffer({ ...base, targetedCountries: "NA" }, ref);
assert.equal(placeholderNa.publishReady, false);
assert.equal(placeholderNa.publishBlockers.includes("market_targeting_unknown"), true);
assert.equal(placeholderNa.publishBlockers.includes("market_not_targeting_cz"), false);

const czNa = assessOffer({ ...base, targetedCountries: "CZ, NA" }, ref);
assert.equal(czNa.publishReady, true);

console.log(JSON.stringify({
  IU_CJ_ASSESS_OFFER_MARKET_REQUIRED_V1_SELFTEST: "PASS",
  missingReady: missing.publishReady,
  literalNullReady: literalNull.publishReady,
  usReady: us.publishReady,
  czReady: cz.publishReady,
  czSkReady: czSk.publishReady,
  skOnlyReady: skOnly.publishReady,
  czechRepublicReady: czechRepublic.publishReady,
  currencyReady: currency.publishReady,
}));
