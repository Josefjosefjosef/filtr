#!/usr/bin/env node
import {
  buildProductIdentityLedger,
  explicitRecordedLanguage,
} from "./iu-cj-affiliate-phase3z-product-identity-v50.mjs";

const ledger = buildProductIdentityLedger({
  fetchedRows: [
    { advertiserId: "1", productId: "P", productVariant: "v" },
    { advertiserId: "1", productId: "P", productVariant: "w" },
    { advertiserId: "1", productId: "P", productVariant: "v" },
  ],
  publishedDoc: {
    sections: [
      {
        products: [
          { advertiserId: "1", productId: "P", productVariant: "v" },
          { advertiserId: "1", productId: "P", productVariant: "w" },
        ],
      },
    ],
  },
  runId: "identity-variant",
});

const keys = ledger.rows.map((row) => row.compoundIdentity).sort();
if (ledger.accounting.uniqueIdentitiesInRun !== 2) {
  console.error("unique");
  process.exit(1);
}
if (keys.join(",") !== "1|P|v,1|P|w") {
  console.error(keys.join(","));
  process.exit(1);
}
const again = ledger.rows.find((row) => row.compoundIdentity === "1|P|v");
if (!again || again.occurrenceCount !== 2 || again.published !== true) {
  console.error("occurrence");
  process.exit(1);
}
if (explicitRecordedLanguage("cs") !== "cs") {
  console.error("cs");
  process.exit(1);
}
if (explicitRecordedLanguage("CZK") !== null || explicitRecordedLanguage("cs, sk") !== null) {
  console.error("not-language");
  process.exit(1);
}
const langLedger = buildProductIdentityLedger({
  fetchedRows: [
    { advertiserId: "9", productId: "L", currency: "EUR", language: "cs" },
    { advertiserId: "9", productId: "M", currency: "CZK", language: "CZK" },
  ],
  runId: "identity-language",
});
const czech = langLedger.rows.find((row) => row.productId === "L");
const currency = langLedger.rows.find((row) => row.productId === "M");
if (!czech || czech.languages.join(",") !== "cs" || czech.currencies.join(",") !== "EUR") {
  console.error("kept-language");
  process.exit(1);
}
if (!currency || currency.languages.length !== 0 || currency.currencies.join(",") !== "CZK") {
  console.error("dropped-currency-language");
  process.exit(1);
}

console.log(JSON.stringify({
  PRODUCT_IDENTITY_VARIANT_SELFTEST: "PASS",
  unique: ledger.accounting.uniqueIdentitiesInRun,
  keys,
}));
