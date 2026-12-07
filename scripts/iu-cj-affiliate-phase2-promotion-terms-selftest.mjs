#!/usr/bin/env node
import { extractPromotionSignals } from "./iu-cj-affiliate-phase2-promotion-terms.mjs";

const failures = [];
function expect(name, cond) {
  if (!cond) failures.push(name);
}

const ref = new Date("2026-10-17T12:00:00.000Z");
const base = {
  description: "Sleva 10 procent na vybraný sortiment pro zákazníky.",
  promotionStartDate: "2026-01-01 00:00:00.0",
  promotionEndDate: "2026-12-31 00:00:00.0",
};

function marketOf(targetedCountries) {
  return extractPromotionSignals({ ...base, targetedCountries }, ref).targetedCountries;
}

expect("null_market_is_unknown", marketOf("null") === null);
expect("na_market_is_unknown", marketOf("NA") === null);
expect("currency_is_unknown", marketOf("CZK") === null);
expect("language_is_unknown", marketOf("CS") === null);
expect("cz_stays", marketOf("CZ") === "CZ");
expect("cz_sk_stays", marketOf("CZ, SK") === "CZ, SK");
expect("currency_in_list_is_dropped", marketOf("CZ, EUR") === "CZ");
expect("currency_list_is_unknown", marketOf("EUR, CZK") === null);
expect("de_stays", marketOf("DE") === "DE");
expect("czech_republic_stays", marketOf("CZECH REPUBLIC") === "CZECH REPUBLIC");

if (failures.length) {
  console.log(JSON.stringify({ IU_CJ_PROMOTION_TERMS_SELFTEST: "FAIL", failures }));
  process.exit(1);
}
console.log(JSON.stringify({ IU_CJ_PROMOTION_TERMS_SELFTEST: "OK", checks: 10 }));
