#!/usr/bin/env node
import { extractLinkIdFromUrl } from "./iu-cj-affiliate-catalog-sync-publish-gate-v1.mjs";
import { extractCjLinkIdFromClickUrl } from "./iu-cj-affiliate-phase1-lib.mjs";
import { parseAffiliateCatalogOrdered } from "./iu-cj-affiliate-phase2-partner-slot-inventory-v1.mjs";

const failures = [];
function expect(id, cond) {
  if (!cond) failures.push(id);
}

const strict = "https://www.anrdoezrs.net/click-101883843-15862733";
const wide = "https://www.qksrv.net/click-101883843-15862733";
const shop = "https://example.com/click-101883843-15862733";
const insecure = "http://www.anrdoezrs.net/click-101883843-15862733";

expect("strict_gate", extractLinkIdFromUrl(strict)?.linkId === "15862733");
expect("wide_gate", extractLinkIdFromUrl(wide) == null);
expect("shop_gate", extractLinkIdFromUrl(shop) == null);
expect("http_gate", extractLinkIdFromUrl(insecure) == null);
expect("strict_phase1", extractCjLinkIdFromClickUrl(strict) === "15862733");
expect("wide_phase1", extractCjLinkIdFromClickUrl(wide) === "");

const parsed = parseAffiliateCatalogOrdered(`
  { id: "aff-x", title: "X", items: [
    affPartner("Good", "${strict}"),
    affPartner("Wide", "${wide}"),
    affPartner("Shop", "https://example.com/shop")
  ]}
`);
const items = parsed.sections[0].items;
expect("strict_ready", items[0].affiliateUrlReady === true && items[0].cjLinkId === "15862733");
expect("wide_not_ready", items[1].affiliateUrlReady === false && items[1].cjLinkId === "");
expect("shop_not_ready", items[2].affiliateUrlReady === false && items[2].cjLinkId === "");

console.log(
  JSON.stringify({
    IU_CJ_LINK_ID_REQUIRES_STRICT_HOST_SELFTEST: failures.length === 0 ? "PASS" : "FAIL",
    failures,
  })
);
process.exitCode = failures.length === 0 ? 0 : 1;
