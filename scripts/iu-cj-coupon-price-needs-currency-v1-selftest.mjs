#!/usr/bin/env node
import { buildInternalProductCard } from "./iu-cj-affiliate-phase2-catalog-coupon-product-cards-v1.mjs";

const failures = [];
function expect(id, cond) {
  if (!cond) failures.push(id);
}

const missing = buildInternalProductCard(
  { salePrice: 100, couponPercent: 10, couponPercentVerified: true, title: "A", productId: "p" },
  {}
);
expect("missing_currency_no_price", missing.priceAfterCoupon == null);
expect("missing_currency_blocked", missing.blockers.includes("missing_currency"));
expect("missing_not_publishable", missing.publishable === false && missing.publicationReady === false);

const priced = buildInternalProductCard(
  { salePrice: 100, currency: "CZK", couponPercent: 10, couponPercentVerified: true, title: "A", productId: "p" },
  {}
);
expect("known_currency_computes", priced.priceAfterCoupon === 90);
expect("known_still_not_publishable", priced.publishable === false);

const unverified = buildInternalProductCard(
  { salePrice: 100, currency: "CZK", couponPercent: 10, title: "A", productId: "p" },
  {}
);
expect("unverified_percent_no_price", unverified.priceAfterCoupon == null);

console.log(
  JSON.stringify({
    IU_CJ_COUPON_PRICE_NEEDS_CURRENCY_SELFTEST: failures.length === 0 ? "PASS" : "FAIL",
    failures,
  })
);
process.exitCode = failures.length === 0 ? 0 : 1;
