#!/usr/bin/env node
import { inventoryLegacyButtons } from "./iu-cj-affiliate-phase3z-legacy-buttons-inventory-v13.mjs";

const failures = [];
function expect(id, cond) {
  if (!cond) failures.push(id);
}

const cj = "https://www.anrdoezrs.net/click-101883843-1";
const other = "https://example.com/shop";

function one(partner, policy) {
  const inv = inventoryLegacyButtons({
    catalogJsText: "window.IU_AFFILIATE_CATALOG = [];",
    registry: { partners: [] },
    managedPublic: { partners: [partner] },
    slotPolicy: { partners: policy || [] },
  });
  expect("swap_disarmed", inv.publicButtonSwapArmed === false);
  return inv.managed[0];
}

const missing = one({ advertiserId: "1", url: cj, title: "Missing" });
expect("missing_not_rendered", missing.active === false && missing.publiclyRendered === false);
expect("missing_cj_still_removed", missing.removalAfterSwap === true);

const explicitOff = one({ advertiserId: "2", url: cj, title: "Off", active: false });
expect("false_not_rendered", explicitOff.publiclyRendered === false);

const paid = one(
  { advertiserId: "3", url: cj, title: "Paid", active: true },
  [{ advertiserId: "3", management: "PAID_RESERVED" }]
);
expect("paid_not_removed", paid.publiclyRendered === true && paid.removalAfterSwap === false);

const manual = one(
  { advertiserId: "4", url: cj, title: "Manual", active: true },
  [{ advertiserId: "4", management: "MANUAL_PROTECTED" }]
);
expect("manual_not_removed", manual.removalAfterSwap === false);

const plain = one({ advertiserId: "5", url: cj, title: "Plain", active: true });
expect("plain_removed", plain.publiclyRendered === true && plain.removalAfterSwap === true);

const nonCj = one({ advertiserId: "6", url: other, title: "Other", active: true });
expect("non_cj_kept", nonCj.isCjTracking === false && nonCj.removalAfterSwap === false);

console.log(
  JSON.stringify({
    IU_CJ_MANAGED_BUTTON_EXPLICIT_ACTIVE_SELFTEST: failures.length === 0 ? "PASS" : "FAIL",
    failures,
    swapNotExecuted: true,
  })
);
process.exitCode = failures.length === 0 ? 0 : 1;
