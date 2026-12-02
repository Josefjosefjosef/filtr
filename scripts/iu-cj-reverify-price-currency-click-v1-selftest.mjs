import assert from "node:assert/strict";
import { mappedProductRefreshComplete } from "./iu-cj-affiliate-phase3z-miss-reverify-v38.mjs";

const click = "https://www.anrdoezrs.net/click-101883843-1-1";
const complete = mappedProductRefreshComplete({ price: "199", currency: "CZK" }, click);
const missingCurrency = mappedProductRefreshComplete({ price: "199" }, click);
const plainUrl = mappedProductRefreshComplete({ price: "199", currency: "CZK" }, "https://example.com/item");
const emptyPrice = mappedProductRefreshComplete({ price: "", currency: "CZK" }, click);
const zeroPrice = mappedProductRefreshComplete({ price: "0", currency: "CZK" }, click);

assert.equal(complete, true);
assert.equal(missingCurrency, false);
assert.equal(plainUrl, false);
assert.equal(emptyPrice, false);
assert.equal(zeroPrice, true);

console.log(JSON.stringify({
  IU_CJ_REVERIFY_PRICE_CURRENCY_CLICK_V1_SELFTEST: "PASS",
  complete,
  missingCurrency,
  plainUrl,
  emptyPrice,
  zeroPrice,
  liveHttp: false,
}));
