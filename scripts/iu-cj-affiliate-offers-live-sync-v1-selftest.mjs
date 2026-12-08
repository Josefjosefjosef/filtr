#!/usr/bin/env node
/**
 * Phase 3V offers live-sync selftest (offline fixtures; no live CJ HTTP).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildOffersPublicFromStaging,
  EMPTY_NAV_SECTION_KEYS,
  ensureEmptyNavigationSections,
  ensureEmptyNavigationSectionsOnDoc,
  buildSectionByAdvertiser,
  sectionIdsFromMainButtons,
  resolveOfferSectionKeys,
  withMainButtonSection,
  resolveProductLocaleFields,
  feedLanguageIndex,
  withScopedFeedLocale,
  backfillPublicProductLocales,
  ensurePublicProductLocaleStatus,
  toPublicProductCard,
  runOffersLiveSync,
  sampleProductsForManagedPartners,
} from "./iu-cj-affiliate-offers-live-sync-v1.mjs";
import { emptyOffersDocument } from "./iu-cj-affiliate-offers-public-build-v1.mjs";

const PID = "101883843";
const goodUrl = `https://www.jdoqocy.com/click-${PID}-15735649`;

function expect(name, cond) {
  assert.equal(cond, true, name);
}

{
  const sectionByAdv = buildSectionByAdvertiser({
    managedPublic: {
      partners: [{ advertiserId: "100", sectionId: "aff-moda", active: true }],
    },
    policy: { partners: [{ advertiserId: "200", sectionId: "aff-boty" }] },
    sectionMap: { "300": "aff-jidlo", _note: "ignore" },
  });
  expect("map_managed", sectionByAdv["100"] === "aff-moda");
  expect("map_policy", sectionByAdv["200"] === "aff-boty");
  expect("map_section", sectionByAdv["300"] === "aff-jidlo");
}

// V28: main-button partners missing from managed-public must still map for offers.
{
  const fromMain = sectionIdsFromMainButtons({
    buttons: [
      { advertiserId: "6892836", sectionId: "aff-boty", title: "Skinners Europe" },
      { advertiserId: "7917498", sectionId: "aff-sport-outdoor", title: "E-armyshop.cz" },
    ],
  });
  expect("main_buttons_skinners", fromMain["6892836"] === "aff-boty");
  expect("main_buttons_armyshop", fromMain["7917498"] === "aff-sport-outdoor");

  const withoutMain = buildSectionByAdvertiser({
    managedPublic: { partners: [{ advertiserId: "100", sectionId: "aff-moda" }] },
    policy: { partners: [] },
    sectionMap: {},
  });
  expect("without_main_no_skinners", withoutMain["6892836"] == null);

  const withMain = buildSectionByAdvertiser({
    managedPublic: { partners: [{ advertiserId: "100", sectionId: "aff-moda" }] },
    policy: { partners: [] },
    sectionMap: {},
    mainButtons: {
      buttons: [{ advertiserId: "6892836", sectionId: "aff-boty", title: "Skinners Europe" }],
    },
  });
  expect("with_main_skinners_mapped", withMain["6892836"] === "aff-boty");
  expect("with_main_keeps_managed", withMain["100"] === "aff-moda");

  // Main buttons must not override an existing managed mapping.
  const noOverride = buildSectionByAdvertiser({
    managedPublic: { partners: [{ advertiserId: "6892836", sectionId: "aff-sport-outdoor" }] },
    policy: { partners: [] },
    sectionMap: {},
    mainButtons: {
      buttons: [{ advertiserId: "6892836", sectionId: "aff-boty" }],
    },
  });
  expect("main_does_not_override_managed", noOverride["6892836"] === "aff-sport-outdoor");

  expect(
    "main_button_section_appended",
    JSON.stringify(withMainButtonSection(["aff-sport-outdoor"], "6892836", { "6892836": "aff-boty" })) ===
      JSON.stringify(["aff-sport-outdoor", "aff-boty"])
  );
  expect(
    "main_button_section_deduped",
    JSON.stringify(withMainButtonSection(["aff-boty"], "6892836", { "6892836": "aff-boty" })) ===
      JSON.stringify(["aff-boty"])
  );

  const stagingSkinners = {
    apiOutage: false,
    advertisers: [{ advertiserId: "6892836", relationshipStatus: "joined" }],
    links: [
      {
        linkId: "16991292",
        advertiserId: "6892836",
        advertiserName: "Skinners Europe",
        linkName: "CZ: 15% SLEVA NA VŠE!",
        couponCode: "CJ15",
        clickUrl: goodUrl,
        description: "15% sleva",
        promotionType: "Coupon",
        targetedCountries: "CZ",
        promotionStartDate: "2026-01-01 00:00:00.0",
        promotionEndDate: "2027-12-31 23:59:00.0",
      },
    ],
  };
  const lost = buildOffersPublicFromStaging({
    staging: stagingSkinners,
    sectionByAdv: withoutMain,
    products: [],
    refDate: new Date("2026-11-02T12:00:00Z"),
  });
  expect("skinners_lost_without_main_map", (lost.doc?.stats?.coupons || 0) === 0);

  const recovered = buildOffersPublicFromStaging({
    staging: stagingSkinners,
    sectionByAdv: withMain,
    products: [],
    refDate: new Date("2026-11-02T12:00:00Z"),
  });
  expect("skinners_recovered_with_main_map", (recovered.doc?.stats?.coupons || 0) >= 1);

  const dual = buildOffersPublicFromStaging({
    staging: stagingSkinners,
    sectionByAdv: { "6892836": "aff-sport-outdoor" },
    mainButtonSectionByAdv: { "6892836": "aff-boty" },
    products: [
      {
        advertiserId: "6892836",
        productId: "sku-1",
        title: "Skinners trail sock",
        description: "outdoor trail",
        affiliateUrl: goodUrl,
        imageUrl: "https://example.com/sku-1.jpg",
        currentPrice: 10,
        currency: "CZK",
        publicationReady: true,
      },
    ],
    refDate: new Date("2026-11-02T12:00:00Z"),
  });
  const dualSections = (dual.doc?.sections || []).map((s) => s.sectionKey);
  expect("dual_keeps_managed_section", dualSections.includes("aff-sport-outdoor"));
  expect("dual_also_places_main_button_section", dualSections.includes("aff-boty"));
  const botyCoupons = (dual.doc?.sections || []).find((s) => s.sectionKey === "aff-boty")?.coupons || [];
  const botyProducts = (dual.doc?.sections || []).find((s) => s.sectionKey === "aff-boty")?.products || [];
  expect("dual_main_button_has_coupon", botyCoupons.some((c) => String(c.offerId || c.linkId || "") === "16991292" || String(c.couponCode) === "CJ15"));
  expect("dual_main_button_has_product", botyProducts.some((p) => String(p.productId) === "sku-1"));
}

{
  const staging = {
    apiOutage: false,
    advertisers: [{ advertiserId: "100", relationshipStatus: "joined" }],
    links: [
      {
        linkId: "9001",
        advertiserId: "100",
        advertiserName: "TestCo",
        linkName: "Save 10%",
        couponCode: "SAVE10",
        clickUrl: goodUrl,
        description: "Od 500 Kč",
        promotionType: "coupon",
        promotionStartDate: "2026-01-01 00:00:00.0",
        promotionEndDate: "2027-12-31 23:59:00.0",
        targetedCountries: "CZ",
      },
      {
        linkId: "9002",
        advertiserId: "100",
        advertiserName: "TestCo",
        linkName: "Sale no code",
        clickUrl: goodUrl,
        description: "Akce bez kódu",
        promotionType: "sale/discount",
        promotionStartDate: "2026-01-01 00:00:00.0",
        promotionEndDate: "2027-12-31 23:59:00.0",
        targetedCountries: "CZ",
      },
      {
        linkId: "9003",
        advertiserId: "999",
        advertiserName: "Unmapped",
        couponCode: "X",
        clickUrl: goodUrl,
        promotionType: "coupon",
        promotionEndDate: "2027-12-31 23:59:00.0",
        targetedCountries: "CZ",
      },
    ],
  };
  const built = buildOffersPublicFromStaging({
    staging,
    sectionByAdv: { "100": "aff-moda" },
    products: [
      {
        advertiserId: "100",
        productId: "p1",
        title: "Prod",
        imageUrl: "https://cdn.example.com/p.jpg",
        currentPrice: 199,
        currency: "CZK",
        affiliateUrl: goodUrl,
        publicationReady: true,
      },
    ],
    refDate: new Date("2026-10-28T12:00:00Z"),
  });
  expect("build_ok", built.ok === true);
  expect("coupon_ready", built.counts.coupons >= 1);
  expect("action_ready", built.counts.actions >= 1);
  expect("product_ready", built.counts.products === 1);
  expect(
    "empty_nav_present",
    EMPTY_NAV_SECTION_KEYS.every((key) =>
      built.doc.sections.some(
        (sec) =>
          sec.sectionKey === key &&
          sec.products.length === 0 &&
          sec.coupons.length === 0 &&
          sec.actions.length === 0 &&
          sec.advertiserId == null
      )
    )
  );
  expect("live_false", built.doc.liveEnabled === false);
  const coupon = built.doc.sections[0].coupons[0];
  expect("coupon_code", coupon.couponCode === "SAVE10");
  expect("coupon_ready_flag", coupon.publicationReady === true);
  expect("fixture_false", coupon.fixtureOnly === false);
}

{
  const outage = buildOffersPublicFromStaging({
    staging: { apiOutage: true, links: [{ linkId: "1" }] },
    sectionByAdv: {},
  });
  expect("outage_blocks", outage.ok === false && outage.reason === "API_OUTAGE_KEEP_LKG");
}

{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "iu-offers-live-"));
  const dataDir = path.join(tmp, "projects", "data");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(
    path.join(dataDir, "iu-affiliate-cj-staging-v1.json"),
    JSON.stringify({
      apiOutage: false,
      advertisers: [],
      links: [
        {
          linkId: "9100",
          advertiserId: "100",
          advertiserName: "Keep",
          couponCode: "KEEP",
          clickUrl: goodUrl,
          promotionType: "coupon",
          promotionEndDate: "2027-12-31 23:59:00.0",
          targetedCountries: "CZ",
        },
      ],
    })
  );
  fs.writeFileSync(
    path.join(dataDir, "iu-affiliate-cj-managed-public-v1.json"),
    JSON.stringify({
      partners: [{ advertiserId: "100", sectionId: "aff-moda", active: true, title: "Keep" }],
    })
  );
  fs.writeFileSync(
    path.join(dataDir, "iu-affiliate-slot-policy-v1.json"),
    JSON.stringify({ partners: [] })
  );
  fs.writeFileSync(path.join(dataDir, "iu-affiliate-cj-section-map-v1.json"), JSON.stringify({}));
  fs.writeFileSync(
    path.join(dataDir, "iu-affiliate-cj-offers-public-v1.json"),
    JSON.stringify({
      schema: "iu-affiliate-cj-offers-public-v1",
      liveEnabled: false,
      sections: [
        {
          sectionKey: "aff-moda",
          coupons: [{ offerId: "old", couponCode: "OLD", publicationReady: true }],
          actions: [],
          products: [],
        },
      ],
    })
  );

  const dry = await runOffersLiveSync({
    dataDir,
    env: {},
    sampleProducts: false,
  });
  expect("dry_ok", dry.ok === true && dry.wrote === false);
  expect("dry_counts", dry.counts.coupons >= 1);

  const armedLive = await runOffersLiveSync({
    dataDir,
    env: { IU_CJ_OFFERS_PROMOTE_ARMED: "1", IU_CJ_OFFERS_LIVE_ENABLED: "1" },
    sampleProducts: false,
  });
  expect("armed_write", armedLive.ok === true && armedLive.wrote === true);
  expect("armed_live", armedLive.liveEnabled === true);
  const written = JSON.parse(
    fs.readFileSync(path.join(dataDir, "iu-affiliate-cj-offers-public-v1.json"), "utf8")
  );
  expect("written_live", written.liveEnabled === true);
  expect("written_ready", (written.sections[0].coupons || [])[0].publicationReady === true);
  expect(
    "lkg_exists",
    fs.existsSync(path.join(dataDir, "iu-affiliate-cj-offers-public-lkg-v1.json"))
  );

  // Empty regression: wipe staging links but keep prior public → refuse
  fs.writeFileSync(
    path.join(dataDir, "iu-affiliate-cj-staging-v1.json"),
    JSON.stringify({ apiOutage: false, advertisers: [], links: [] })
  );
  const refused = await runOffersLiveSync({
    dataDir,
    env: { IU_CJ_OFFERS_PROMOTE_ARMED: "1", IU_CJ_OFFERS_LIVE_ENABLED: "1" },
    sampleProducts: false,
  });
  expect(
    "empty_refused",
    refused.ok === false &&
      (refused.reason === "STAGING_EMPTY" ||
        refused.reason === "STAGING_EMPTY_VERIFY_ONLY" ||
        refused.reason === "EMPTY_OFFERS_REGRESSION_KEEP_LKG" ||
        refused.reason === "ZERO_PUBLICATION_READY_REFUSED")
  );
  // V51: with LIVE LKG products, empty staging still writes durable verification ledgers.
  if (refused.reason === "STAGING_EMPTY_VERIFY_ONLY") {
    expect("verify_only_ledgers", refused.verificationLedgersWritten === true);
    expect(
      "verify_only_durable_file",
      fs.existsSync(path.join(dataDir, "iu-affiliate-cj-durable-price-history-v50.json"))
    );
    expect(
      "verify_only_reverify_file",
      fs.existsSync(path.join(dataDir, "iu-affiliate-cj-product-reverify-v50.json"))
    );
  }
}

{
  const keys = resolveOfferSectionKeys({
    primarySection: "aff-sport-outdoor",
    text: "Sleva na běžecké boty a tenisky",
  });
  expect("cross_primary", keys[0] === "aff-sport-outdoor");
  expect("cross_boty", keys.includes("aff-boty"));
}

{
  /* "Skin Food" must not falsely map to aff-jidlo. */
  const keys = resolveOfferSectionKeys({
    primarySection: "aff-kosmetika",
    text: "Weleda Skin Food s 20% slevou",
  });
  expect("no_false_jidlo_from_skin_food", !keys.includes("aff-jidlo"));
  expect("kosmetika_primary", keys.includes("aff-kosmetika"));
}

{
  /* Partner button stays in A; coupon evidence maps also to B; product to C. */
  const staging = {
    apiOutage: false,
    advertisers: [{ advertiserId: "555", relationshipStatus: "joined" }],
    links: [
      {
        linkId: "cross-c1",
        advertiserId: "555",
        advertiserName: "Decathlon",
        linkName: "Kupón pouze na boty a tenisky",
        couponCode: "BOTY15",
        clickUrl: goodUrl,
        description: "Platí na obuv",
        promotionType: "coupon",
        promotionEndDate: "2027-12-31 23:59:00.0",
        targetedCountries: "CZ",
      },
    ],
  };
  const built = buildOffersPublicFromStaging({
    staging,
    sectionByAdv: { "555": "aff-sport-outdoor" },
    products: [
      {
        advertiserId: "555",
        productId: "jacket-1",
        title: "Sportovní oblečení bunda running jacket",
        imageUrl: "https://cdn.example.com/j.jpg",
        currentPrice: 1299,
        currency: "CZK",
        affiliateUrl: goodUrl,
        publicationReady: true,
      },
    ],
    refDate: new Date("2026-10-28T12:00:00Z"),
  });
  expect("cross_build_ok", built.ok === true);
  const byKey = Object.fromEntries((built.doc.sections || []).map((s) => [s.sectionKey, s]));
  expect("partner_primary_section_present", Boolean(byKey["aff-sport-outdoor"]));
  expect("coupon_in_boty", (byKey["aff-boty"]?.coupons || []).some((c) => c.couponCode === "BOTY15"));
  expect(
    "coupon_also_primary",
    (byKey["aff-sport-outdoor"]?.coupons || []).some((c) => c.couponCode === "BOTY15")
  );
  expect(
    "product_in_sport_wear",
    (byKey["aff-sportovni-obleceni"]?.products || []).some((p) => p.productId === "jacket-1")
  );
  expect("no_dup_in_boty", (byKey["aff-boty"]?.coupons || []).filter((c) => c.couponCode === "BOTY15").length === 1);
  expect("cross_stat", (built.doc.stats?.crossCategoryOfferPlacements || 0) >= 1);
}

{
  /* ENDED partner: no offers kept when advertiser absent from section map and staging. */
  const ended = buildOffersPublicFromStaging({
    staging: {
      apiOutage: false,
      advertisers: [],
      links: [
        {
          linkId: "ended-1",
          advertiserId: "777",
          advertiserName: "Gone",
          couponCode: "GONE",
          clickUrl: goodUrl,
          promotionType: "coupon",
          promotionEndDate: "2027-12-31 23:59:00.0",
        },
      ],
    },
    sectionByAdv: {},
    refDate: new Date("2026-10-28T12:00:00Z"),
  });
  expect("ended_unmapped_rejected", ended.ok === true);
  expect(
    "ended_no_offer_rows",
    (ended.doc.sections || []).every(
      (sec) => sec.products.length + sec.coupons.length + sec.actions.length === 0
    )
  );
  expect(
    "ended_keeps_empty_nav",
    EMPTY_NAV_SECTION_KEYS.every((key) =>
      (ended.doc.sections || []).some((sec) => sec.sectionKey === key)
    )
  );
}

{
  /* Phase 3Y: reject zero-price products; reject future / non-CZ market offers. */
  const gated = buildOffersPublicFromStaging({
    staging: {
      apiOutage: false,
      advertisers: [{ advertiserId: "100", relationshipStatus: "joined" }],
      links: [
        {
          linkId: "fut-1",
          advertiserId: "100",
          advertiserName: "TestCo",
          couponCode: "SOON",
          clickUrl: goodUrl,
          description: "Od 500 Kč",
          promotionType: "coupon",
          promotionStartDate: "2026-11-05 23:00:00.0",
          promotionEndDate: "2026-11-06 23:00:00.0",
          targetedCountries: "CZ",
        },
        {
          linkId: "hu-1",
          advertiserId: "100",
          advertiserName: "TestCo",
          couponCode: "HU15",
          clickUrl: goodUrl,
          description: "Od 500 Kč",
          promotionType: "coupon",
          promotionStartDate: "2026-01-01 00:00:00.0",
          promotionEndDate: "2027-12-31 23:59:00.0",
          targetedCountries: "HU",
        },
        {
          linkId: "cz-1",
          advertiserId: "100",
          advertiserName: "TestCo",
          couponCode: "CZ15",
          clickUrl: goodUrl,
          description: "Od 500 Kč",
          promotionType: "coupon",
          promotionStartDate: "2026-01-01 00:00:00.0",
          promotionEndDate: "2027-12-31 23:59:00.0",
          targetedCountries: "CZ",
        },
      ],
    },
    sectionByAdv: { "100": "aff-moda" },
    products: [
      {
        advertiserId: "100",
        productId: "166769",
        title: "Zero price",
        imageUrl: "https://cdn.example.com/z.jpg",
        currentPrice: "0.00",
        currency: "CZK",
        affiliateUrl: goodUrl,
        publicationReady: true,
      },
      {
        advertiserId: "100",
        productId: "ok-1",
        title: "Ok price",
        imageUrl: "https://cdn.example.com/ok.jpg",
        currentPrice: "199.00",
        currency: "CZK",
        affiliateUrl: goodUrl,
        publicationReady: true,
      },
    ],
    refDate: new Date("2026-10-29T08:00:00Z"),
  });
  expect("gate_build_ok", gated.ok === true);
  expect("future_rejected", (gated.rejectReasons?.time_window || 0) + (gated.rejectReasons?.future_start || 0) >= 1);
  expect("foreign_rejected", (gated.rejectReasons?.market_not_targeting_cz || 0) >= 1);
  expect("cz_coupon_kept", gated.counts.coupons === 1);
  expect("zero_price_rejected", gated.counts.products === 1);
  const prod = (gated.doc.sections || []).flatMap((s) => s.products || []);
  expect("zero_not_present", !prod.some((p) => String(p.productId) === "166769"));
  expect("ok_price_present", prod.some((p) => String(p.productId) === "ok-1"));
}

{
  // V30: partnerLimit 0 = all active partners; pageSize uses documented CJ max (not artificial 10).
  const partners = [];
  for (let i = 1; i <= 90; i++) partners.push({ advertiserId: String(1000 + i), active: true, title: "P" + i });
  const noCred = await sampleProductsForManagedPartners({
    partners,
    partnerLimit: 0,
    pageSize: 100,
    env: {},
  });
  expect("product_fetch_no_cred_skip", noCred.meta.skippedNoCredentials === true);
  expect("product_fetch_no_artificial_80", noCred.meta.partnerCapApplied === false);
  expect("product_fetch_page_size_100", noCred.meta.pageSize === 100);
  expect("product_fetch_ten_cap_removed", noCred.meta.artificialTenCapRemoved === true);
  expect("product_fetch_api_max_10k", noCred.meta.apiMaxPerQuery === 10000);
  expect("product_fetch_active_all", noCred.meta.activePartners === 90);

  const capped = await sampleProductsForManagedPartners({
    partners,
    partnerLimit: 80,
    pageSize: 3,
    env: {},
  });
  expect("product_fetch_cap_flag", capped.meta.partnerCapApplied === true);
  expect("product_fetch_cap_value", capped.meta.partnerLimit === 80);
  expect("product_fetch_page_size_3", capped.meta.pageSize === 3);
}

{
  // V30.1: product wipe guard — prior LIVE products must not be overwritten by fetch errors.
  const prev = emptyOffersDocument({ websitePid: PID });
  prev.liveEnabled = true;
  prev.sections = [
    {
      sectionKey: "aff-elektro",
      coupons: [],
      actions: [],
      products: [
        {
          productId: "p1",
          advertiserId: "1",
          publicationReady: true,
          title: "x",
          currentPrice: "1",
          currency: "CZK",
          imageUrl: "https://example.com/a.png",
          affiliateUrl: "https://www.kqzyfj.com/click-101883843-1",
        },
      ],
    },
  ];
  const staging = {
    apiOutage: false,
    advertisers: [{ advertiserId: "1", accountStatus: "joined" }],
    links: [
      {
        advertiserId: "1",
        linkId: "9",
        linkType: "banner",
        promotionType: "coupon",
        couponCode: "SAVE",
        linkName: "c",
        description: "d",
        clickUrl: "https://www.kqzyfj.com/click-101883843-9",
        targetedCountries: "CZ",
      },
    ],
  };
  // Use build path via runOffersLiveSync with empty products + error meta
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "iu-v30-prodguard-"));
  fs.writeFileSync(path.join(dir, "iu-affiliate-cj-staging-v1.json"), JSON.stringify(staging));
  fs.writeFileSync(path.join(dir, "iu-affiliate-cj-managed-public-v1.json"), JSON.stringify({ partners: [] }));
  fs.writeFileSync(path.join(dir, "iu-affiliate-slot-policy-v1.json"), JSON.stringify({ partners: [] }));
  fs.writeFileSync(path.join(dir, "iu-affiliate-cj-section-map-v1.json"), JSON.stringify({ "1": "aff-elektro" }));
  fs.writeFileSync(path.join(dir, "iu-affiliate-cj-offers-public-v1.json"), JSON.stringify(prev));
  const guarded = await runOffersLiveSync({
    dataDir: dir,
    sampleProducts: false,
    products: [],
    productMeta: { partnersError: 5, sourceProductsFetched: 0, artificialTenCapRemoved: true },
    env: {
      IU_CJ_OFFERS_PROMOTE_ARMED: "1",
      IU_CJ_OFFERS_LIVE_ENABLED: "0",
      IU_CJ_OFFERS_SAMPLE_PRODUCTS: "0",
    },
  });
  expect("product_wipe_blocked", guarded.ok === false && guarded.reason === "PRODUCT_FETCH_REGRESSION_KEEP_LKG");
  expect("product_wipe_not_wrote", guarded.wrote === false);
}

{
  const idx = feedLanguageIndex([
    { adId: "10", language: "cs" },
    { adId: "10", language: "en" },
    { adId: "11", language: "CZK" },
    { adId: "12", language: "sk" },
  ]);
  expect("feed_lang_keeps_first", idx.get("10") === "cs");
  expect("feed_lang_rejects_currency", idx.get("11") == null);
  expect("feed_lang_keeps_sk", idx.get("12") === "sk");

  const fromFeed = resolveProductLocaleFields({ feedId: "10", language: null }, idx);
  expect("locale_from_feed", fromFeed.language === "cs" && fromFeed.country == null);
  expect("locale_from_feed_status", fromFeed.languageStatus === "PROVIDED" && fromFeed.languageAbsentReason == null);
  expect(
    "locale_from_feed_country_unknown",
    fromFeed.countryStatus === "UNKNOWN" &&
      fromFeed.countryAbsentReason === "CJ_SHOPPING_PRODUCTS_OMITS_COUNTRY"
  );

  const fromMapped = resolveProductLocaleFields({ language: "en", country: "DE", feedId: "10" }, idx);
  expect("locale_mapped_wins", fromMapped.language === "en" && fromMapped.country === "DE");
  expect("locale_mapped_country_provided", fromMapped.countryStatus === "PROVIDED");

  const noInvent = resolveProductLocaleFields(
    { language: "CZK", country: "CS", advertiserCountry: "CZ" },
    idx
  );
  expect("locale_no_currency_lang", noInvent.language == null);
  expect("locale_no_lang_as_country", noInvent.country == null);
  expect("locale_no_advertiser_country", noInvent.country == null);
  expect(
    "locale_no_feed_reason",
    noInvent.languageStatus === "NOT_PROVIDED" &&
      noInvent.languageAbsentReason === "NO_FEED_ID_FOR_LOCALE_LOOKUP"
  );

  const card = toPublicProductCard(
    {
      publicationReady: true,
      affiliateUrl: goodUrl,
      imageUrl: "https://example.com/p.jpg",
      currentPrice: 10,
      currency: "CZK",
      productId: "1",
      advertiserId: "9",
      feedId: "10",
      language: "cs",
      country: "PL",
      title: "t",
      description: "d",
    },
    "aff-moda"
  );
  expect("public_card_language", card && card.language === "cs");
  expect("public_card_country", card && card.country === "PL");

  const blank = toPublicProductCard(
    {
      publicationReady: true,
      affiliateUrl: goodUrl,
      imageUrl: "https://example.com/p.jpg",
      currentPrice: 10,
      currency: "EUR",
      productId: "2",
      advertiserId: "9",
      title: "t2",
      description: "d2",
    },
    "aff-moda"
  );
  expect("public_card_locale_blank", blank && blank.language == null && blank.country == null);
  expect(
    "public_card_locale_status",
    blank &&
      blank.languageStatus === "NOT_PROVIDED" &&
      blank.languageAbsentReason === "NO_FEED_ID_FOR_LOCALE_LOOKUP" &&
      blank.countryStatus === "UNKNOWN" &&
      blank.countryAbsentReason === "CJ_SHOPPING_PRODUCTS_OMITS_COUNTRY"
  );

  const scoped = withScopedFeedLocale(
    { feedId: null, language: null, country: null },
    ["10"],
    idx
  );
  expect("scoped_feed_stamps_id", scoped.feedId === "10" && scoped.feedIdStatus === "PROVIDED");
  expect("scoped_feed_stamps_lang", scoped.language === "cs" && scoped.country == null);
  const multi = withScopedFeedLocale({ feedId: null }, ["10", "11"], idx);
  expect("scoped_feed_rejects_multi", multi.feedId == null && multi.language == null);
  const fromCardIdx = toPublicProductCard(
    {
      publicationReady: true,
      affiliateUrl: goodUrl,
      imageUrl: "https://example.com/p.jpg",
      currentPrice: 10,
      currency: "CZK",
      productId: "3",
      advertiserId: "9",
      feedId: "10",
      title: "t3",
      description: "d3",
    },
    "aff-moda",
    idx
  );
  expect("public_card_feed_lang_index", fromCardIdx && fromCardIdx.language === "cs");

  const doc = {
    sections: [
      {
        sectionKey: "aff-moda",
        products: [
          { productId: "a", feedId: "10", language: null },
          { productId: "b", feedId: "10", language: "en" },
          { productId: "c", feedId: null, language: null },
          { productId: "d", feedId: "999", language: null },
        ],
      },
    ],
  };
  const filled = backfillPublicProductLocales(doc, idx);
  expect("backfill_filled_one", filled.filled === 1);
  expect("backfill_sets_lang", doc.sections[0].products[0].language === "cs");
  expect("backfill_keeps_explicit", doc.sections[0].products[1].language === "en");
  expect("backfill_skips_no_feed", doc.sections[0].products[2].language == null);
  expect("backfill_skips_unknown_feed", doc.sections[0].products[3].language == null);

  const stamped = ensurePublicProductLocaleStatus(doc, idx);
  expect("locale_status_stamped_all", stamped.stamped === 4);
  expect(
    "locale_status_provided_from_feed",
    doc.sections[0].products[0].languageStatus === "PROVIDED" &&
      doc.sections[0].products[0].languageAbsentReason == null
  );
  expect(
    "locale_status_keeps_explicit",
    doc.sections[0].products[1].languageStatus === "PROVIDED" &&
      doc.sections[0].products[1].language === "en"
  );
  expect(
    "locale_status_no_feed_reason",
    doc.sections[0].products[2].languageStatus === "NOT_PROVIDED" &&
      doc.sections[0].products[2].languageAbsentReason === "NO_FEED_ID_FOR_LOCALE_LOOKUP"
  );
  expect(
    "locale_status_unknown_feed_reason",
    doc.sections[0].products[3].languageStatus === "NOT_PROVIDED" &&
      doc.sections[0].products[3].languageAbsentReason === "FEED_LANGUAGE_NOT_IN_INVENTORY"
  );
  expect(
    "locale_status_country_unknown_honest",
    doc.sections[0].products.every(
      (row) =>
        row.country == null &&
        row.countryStatus === "UNKNOWN" &&
        row.countryAbsentReason === "CJ_SHOPPING_PRODUCTS_OMITS_COUNTRY"
    )
  );
}

{
  const map = new Map();
  map.set("aff-moda", {
    sectionKey: "aff-moda",
    partnerSlug: null,
    partnerName: "Keep",
    advertiserId: "100",
    coupons: [{ couponCode: "KEEP" }],
    actions: [],
    products: [],
    seenOfferIds: new Set(),
    seenProductKeys: new Set(),
  });
  ensureEmptyNavigationSections(map);
  expect("empty_nav_keeps_existing", map.get("aff-moda").coupons.length === 1);
  for (const key of EMPTY_NAV_SECTION_KEYS) {
    const sec = map.get(key);
    expect(
      "empty_nav_" + key,
      Boolean(sec) && sec.products.length === 0 && sec.coupons.length === 0 && sec.actions.length === 0 && sec.advertiserId == null
    );
  }
  ensureEmptyNavigationSections(map);
  expect("empty_nav_no_duplicate", map.size === 1 + EMPTY_NAV_SECTION_KEYS.length);

  const doc = {
    sections: [
      {
        sectionKey: "aff-moda",
        partnerSlug: null,
        partnerName: null,
        advertiserId: "1",
        coupons: [],
        actions: [],
        products: [{ productId: "9" }],
      },
    ],
  };
  ensureEmptyNavigationSectionsOnDoc(doc);
  expect("empty_nav_doc_keeps_moda", doc.sections[0].sectionKey === "aff-moda");
  expect(
    "empty_nav_doc_adds_all",
    doc.sections.length === 1 + EMPTY_NAV_SECTION_KEYS.length
  );
  expect(
    "empty_nav_doc_finance_empty",
    doc.sections.some(
      (s) =>
        s.sectionKey === "aff-finance" &&
        s.products.length === 0 &&
        s.coupons.length === 0 &&
        s.actions.length === 0
    )
  );
  ensureEmptyNavigationSectionsOnDoc(doc);
  expect("empty_nav_doc_idempotent", doc.sections.length === 1 + EMPTY_NAV_SECTION_KEYS.length);
}

console.log(
  JSON.stringify({
    IU_CJ_OFFERS_LIVE_SYNC_V1_SELFTEST: "PASS",
    websitePid: PID,
  })
);
