#!/usr/bin/env node
/**
 * Phase 3B offers public build selftest (fixture only — not live CJ verification).
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import {
  OFFERS_SCHEMA,
  buildOffersFromFixtureXml,
  buildOffersDocumentFromCatalogBatch,
  emptyOffersDocument,
  promoteOffersPublicAtomic,
  rollbackOffersPublicFromLkg,
  validateOffersPublicPayload,
  publicProductFromEvidence,
  explicitProductCountry,
  explicitProductLanguage,
} from "./iu-cj-affiliate-offers-public-build-v1.mjs";
import { normalizeCjLinkSearchXmlToCatalog } from "./iu-cj-affiliate-phase2-cj-link-search-catalog-normalize-v1.mjs";
import { isCjTrackingUrl } from "./iu-cj-affiliate-catalog-sync-publish-gate-v1.mjs";

const failures = [];
function expect(id, cond, detail) {
  if (!cond) failures.push(detail ? { id, detail } : id);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const built = buildOffersFromFixtureXml({});
expect("fixture_build_ok", built.ok === true);
expect("schema", built.doc.schema === OFFERS_SCHEMA);
expect("live_disarmed", built.doc.liveEnabled === false);
expect("source_fixture", built.doc.sourceKind === "fixture_synthetic_anonymized");
expect("zero_live_http", built.doc.CJ_LIVE_HTTP_CALLS === 0);
expect("has_sections_or_empty_ok", Array.isArray(built.doc.sections));
expect("no_publication_ready", built.doc.stats.publicationReady === 0);
expect(
  "all_cards_not_ready",
  built.doc.sections.every((s) =>
    [...(s.coupons || []), ...(s.actions || []), ...(s.products || [])].every(
      (c) => c.publicationReady !== true && c.publishable !== true
    )
  )
);

const v = validateOffersPublicPayload(built.doc, { allowLive: false });
expect("validate_fixture", v.ok === true, v.errors);

const liveBad = { ...built.doc, liveEnabled: true };
const vLive = validateOffersPublicPayload(liveBad, { allowLive: false });
expect("reject_live_without_allow", vLive.ok === false);

const httpFail = normalizeCjLinkSearchXmlToCatalog("<x/>", {
  httpStatus: 500,
  observedAt: "2026-10-24T12:00:00.000Z",
});
const failBuilt = buildOffersDocumentFromCatalogBatch(httpFail, {});
expect("http_error_not_ok", failBuilt.ok === false);
expect("http_error_doc_not_false_ok", failBuilt.doc.ok === false);
expect("http_error_source", failBuilt.doc.sourceKind === "error");

const noPhoto = publicProductFromEvidence(
  { productId: "P1", title: "Test", price: 10, currency: "CZK" },
  {
    couponCode: "X",
    affiliateUrl: "https://www.kqzyfj.com/click-101883843-1",
    partnerMapping: {},
  }
);
expect("no_photo_null_image", noPhoto.imageUrl === null);
expect("no_photo_blocker", noPhoto.blockers.includes("missing_or_invalid_photo"));
expect("no_invented_discount", noPhoto.discountLabel === null);
expect("currency_is_not_country", noPhoto.country === null);
expect("explicit_cz", explicitProductCountry("cz") === "CZ");
expect("list_is_not_one_country", explicitProductCountry("CZ, SK") === null);
expect("region_is_not_country", explicitProductCountry("EU") === null);
expect("currency_code_is_not_country", explicitProductCountry("CZK") === null);
expect("czech_language_is_not_country", explicitProductCountry("cs") === null);
expect("english_is_not_country", explicitProductCountry("en") === null);
expect("german_country_stays", explicitProductCountry("de") === "DE");
expect("placeholder_na_is_not_namibia", explicitProductCountry("NA") === null);
expect("placeholder_na_lower_is_not_namibia", explicitProductCountry("na") === null);
expect("explicit_language_cs", explicitProductLanguage("CS") === "cs");
expect("currency_is_not_language", explicitProductLanguage("EUR") === null);

const targetsOnly = publicProductFromEvidence(
  { productId: "P2", title: "Test", price: 10, currency: "EUR", targetedCountries: "CZ" },
  { affiliateUrl: "https://www.kqzyfj.com/click-101883843-1", partnerMapping: {} }
);
expect("targets_do_not_invent_country", targetsOnly.country === null && targetsOnly.currency === "EUR");
const manyCountries = publicProductFromEvidence(
  { productId: "P3", title: "Test", price: 10, currency: "EUR", targetedCountries: "DE, AT" },
  { affiliateUrl: "https://www.kqzyfj.com/click-101883843-1", partnerMapping: {} }
);
expect("many_targets_stay_blank", manyCountries.country === null);
const languageNotCountry = publicProductFromEvidence(
  { productId: "P4", title: "Test", price: 10, currency: "EUR", language: "cs", targetedCountries: "cs" },
  { affiliateUrl: "https://www.kqzyfj.com/click-101883843-1", partnerMapping: {} }
);
expect(
  "language_stays_off_country",
  languageNotCountry.language === "cs" && languageNotCountry.country === null && languageNotCountry.currency === "EUR"
);
const explicitCountry = publicProductFromEvidence(
  { productId: "P5", title: "Test", price: 10, currency: "EUR", country: "CZ", targetedCountries: "DE" },
  { affiliateUrl: "https://www.kqzyfj.com/click-101883843-1", partnerMapping: {} }
);
expect(
  "explicit_country_kept_targets_ignored",
  explicitCountry.country === "CZ" && explicitCountry.currency === "EUR"
);

expect(
  "cj_url_gate",
  isCjTrackingUrl("https://www.kqzyfj.com/click-101883843-123") === true
);
expect(
  "merchant_url_not_cj",
  isCjTrackingUrl("https://www.autohotarek.cz/") === false
);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "iu-offers-"));
const dataDir = path.join(tmpDir, "projects", "data");
fs.mkdirSync(dataDir, { recursive: true });
const dry = promoteOffersPublicAtomic({
  dataDir,
  payload: emptyOffersDocument({ sourceKind: "empty_disarmed" }),
  env: {},
});
expect("promote_disarmed", dry.ok === true && dry.wrote === false && dry.reason === "PROMOTE_DISARMED");

const armed = promoteOffersPublicAtomic({
  dataDir,
  payload: emptyOffersDocument({ sourceKind: "empty_disarmed" }),
  env: { IU_CJ_OFFERS_PROMOTE_ARMED: "1" },
});
expect("promote_armed_write", armed.ok === true && armed.wrote === true);
expect("public_exists", fs.existsSync(path.join(dataDir, "iu-affiliate-cj-offers-public-v1.json")));

const next = emptyOffersDocument({ sourceKind: "empty_disarmed", updatedAt: "2099-01-01T00:00:00.000Z" });
const armed2 = promoteOffersPublicAtomic({
  dataDir,
  payload: next,
  env: { IU_CJ_OFFERS_PROMOTE_ARMED: "1" },
});
expect("lkg_created", armed2.ok && fs.existsSync(path.join(dataDir, "iu-affiliate-cj-offers-public-lkg-v1.json")));
const rb = rollbackOffersPublicFromLkg(dataDir);
expect("rollback_ok", rb.ok === true);

const shipped = path.join(ROOT, "projects", "data", "iu-affiliate-cj-offers-public-v1.json");
expect("shipped_stub_exists", fs.existsSync(shipped));
const stub = JSON.parse(fs.readFileSync(shipped, "utf8"));
expect("shipped_schema", stub.schema === OFFERS_SCHEMA);
expect("shipped_ok_flag", stub.ok !== false);
/* Phase 3W: production may ship liveEnabled=true with publicationReady>0 after armed promote. */
if (stub.liveEnabled === true) {
  expect("shipped_live_has_ready", (stub.stats?.publicationReady || 0) > 0);
  expect("shipped_live_has_sections", Array.isArray(stub.sections) && stub.sections.length > 0);
} else {
  expect("shipped_disarmed", stub.liveEnabled === false);
  expect("shipped_no_ready", (stub.stats?.publicationReady || 0) === 0);
}

const policy = JSON.parse(
  fs.readFileSync(path.join(ROOT, "projects", "data", "iu-affiliate-slot-policy-v1.json"), "utf8")
);
const counted = (policy.partners || []).filter((p) => p.management === "MANUAL_PROTECTED").length;
expect("manual_protected_43", counted === 43, { counted });

const sameProductTwoAdvertisers = buildOffersDocumentFromCatalogBatch(
  {
    ok: true,
    records: [
      { offerId: "o1", partnerId: "111", partnerMapping: { sectionKey: "aff-nabytek" } },
      { offerId: "o2", partnerId: "222", partnerMapping: { sectionKey: "aff-nabytek" } },
      { offerId: "o3", partnerId: "111", partnerMapping: { sectionKey: "aff-nabytek" } },
    ],
  },
  {
    productEvidenceByOfferId: {
      o1: [{ productId: "SAME", productVariant: "v", title: "A", price: 10, currency: "EUR" }],
      o2: [{ productId: "SAME", productVariant: "v", title: "B", price: 12, currency: "EUR" }],
      o3: [{ productId: "SAME", productVariant: "v", title: "A2", price: 11, currency: "EUR" }],
    },
  }
);
const identityProducts = (sameProductTwoAdvertisers.doc.sections[0] || {}).products || [];
expect("two_advertisers_same_product_kept", identityProducts.length === 2);
expect(
  "advertiser_ids_kept",
  identityProducts.map((row) => row.advertiserId).sort().join(",") === "111,222"
);
expect("eur_not_converted", identityProducts.every((row) => row.currency === "EUR"));
expect("identity_rows_not_publication_ready", identityProducts.every((row) => row.publicationReady === false));

const sameOfferTwoAdvertisers = buildOffersDocumentFromCatalogBatch(
  {
    ok: true,
    records: [
      {
        offerId: "same-offer",
        partnerId: "111",
        recordKind: "action_without_code",
        partnerMapping: { sectionKey: "aff-nabytek" },
      },
      {
        offerId: "same-offer",
        partnerId: "222",
        recordKind: "action_without_code",
        partnerMapping: { sectionKey: "aff-nabytek" },
      },
      {
        offerId: "same-offer",
        partnerId: "111",
        recordKind: "action_without_code",
        partnerMapping: { sectionKey: "aff-nabytek" },
      },
    ],
  },
  {}
);
const identityActions = (sameOfferTwoAdvertisers.doc.sections[0] || {}).actions || [];
expect("same_offer_two_advertisers_kept", identityActions.length === 2);
expect(
  "same_offer_advertiser_ids",
  identityActions.map((row) => String(row.advertiserId)).sort().join(",") === "111,222"
);
expect(
  "same_offer_actions_not_ready",
  identityActions.every((row) => row.publicationReady === false && row.publishable === false)
);

const ok = failures.length === 0;
console.log(
  JSON.stringify({
    IU_CJ_OFFERS_PUBLIC_BUILD_SELFTEST: ok ? "OK" : "FAIL",
    failures,
    fixtureStats: built.doc?.stats || null,
    manualProtectedCount: counted,
    fixtureKind: "SYNTHETIC_ANONYMIZED_NOT_LIVE_CJ",
  })
);
process.exit(ok ? 0 : 1);
