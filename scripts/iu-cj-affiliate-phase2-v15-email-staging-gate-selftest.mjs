#!/usr/bin/env node
import assert from "node:assert/strict";
import { buildEmailDerivedBannerRow } from "./iu-cj-affiliate-phase2-v15-email-staging-gate.mjs";

const staging = { affiliateCategories: ["coupon"], partnerIdentity: { advertiserId: "101" } };

const inventedCz = buildEmailDerivedBannerRow(
  {
    subject: "Promo",
    bodyText: "Available in CZ and CZK only. LINK ID: 55",
    bodyHtmlStripped: "",
  },
  staging,
  {}
);
assert.equal(inventedCz.marketTargeting, null);
assert.equal(inventedCz.languageHint, null);
assert.equal(inventedCz.linkId, "55");

const diacritics = buildEmailDerivedBannerRow(
  {
    subject: "Akce",
    bodyText: "Výhodná nabídka pro české zákazníky",
    bodyHtmlStripped: "",
  },
  staging,
  {}
);
assert.equal(diacritics.marketTargeting, null);
assert.equal(diacritics.languageHint, null);

const explicit = buildEmailDerivedBannerRow(
  {
    subject: "Promo",
    bodyText: "no market words",
    bodyHtmlStripped: "",
  },
  staging,
  { marketTargeting: "CZ, SK", languageHint: "cs" }
);
assert.equal(explicit.marketTargeting, "CZ, SK");
assert.equal(explicit.languageHint, "cs");

const blankOptions = buildEmailDerivedBannerRow(
  {
    subject: "Promo",
    bodyText: "CZ market",
    bodyHtmlStripped: "",
  },
  staging,
  { marketTargeting: "  ", languageHint: "" }
);
assert.equal(blankOptions.marketTargeting, null);
assert.equal(blankOptions.languageHint, null);

process.stdout.write("IU_CJ_EMAIL_STAGING_GATE_SELFTEST OK\n");
