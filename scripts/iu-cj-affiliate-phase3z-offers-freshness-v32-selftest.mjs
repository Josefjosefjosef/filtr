#!/usr/bin/env node
import {
  FRESHNESS_STATUS,
  SOURCE_UPDATED_AT_STATUS,
  applyFreshnessToOffersDocument,
  classifyProductFreshness,
  collectPublishedProductKeys,
  isOfferExpiredAt,
  mergeRefreshedProductIntoCard,
  productCurrencyClocks,
  resolveSourceUpdatedAtProvenance,
  stampProductFetchClocks,
  FRESHNESS_POLICY_V32,
} from "./iu-cj-affiliate-phase3z-offers-freshness-v32.mjs";

const failures = [];
function expect(id, cond) {
  if (!cond) failures.push(id);
}

const now = Date.parse("2026-11-03T12:00:00Z");

expect("expired_coupon", isOfferExpiredAt({ validTo: "2026-11-01T00:00:00Z" }, now).expired === true);
expect("future_coupon", isOfferExpiredAt({ validTo: "2099-01-01T00:00:00Z" }, now).expired === false);
expect(
  "not_yet_active_is_not_expired",
  isOfferExpiredAt({ validFrom: "2026-12-01T00:00:00Z", validTo: "2026-12-31T00:00:00Z" }, now).notYetActive === true &&
    isOfferExpiredAt({ validFrom: "2026-12-01T00:00:00Z", validTo: "2026-12-31T00:00:00Z" }, now).expired === false
);
expect(
  "unknown_validity_not_unlimited",
  isOfferExpiredAt({ couponCode: "X" }, now).unknownValidity === true
);

const recent = classifyProductFreshness(
  { lastSuccessfulRefreshAt: "2026-11-03T11:00:00Z", sourceUpdatedAtStatus: "NOT_PROVIDED" },
  now
);
expect(
  "fetch_recent_unknown",
  recent.freshnessStatus === FRESHNESS_STATUS.FETCH_RECENT_SOURCE_AGE_UNKNOWN
);
expect("next_check_present", typeof recent.nextCheckAt === "string" && recent.nextCheckAt.length > 10);
const clocks = productCurrencyClocks(
  { lastSuccessfulRefreshAt: "2026-11-03T11:00:00Z", sourceUpdatedAtStatus: "NOT_PROVIDED" },
  now
);
expect(
  "source_timestamp_unavailable_label",
  clocks.sourceUpdatedAtStatus === "SOURCE_TIMESTAMP_UNAVAILABLE" && clocks.sourceTrusted === false
);
expect("next_check_clock", typeof clocks.nextCheckAt === "string");
expect("missing_publication_ready_not_eligible", clocks.publicationEligible === false);
const explicitReady = productCurrencyClocks(
  {
    lastSuccessfulRefreshAt: "2026-11-03T11:00:00Z",
    publicationReady: true,
  },
  now
);
expect("explicit_publication_ready_eligible", explicitReady.publicationEligible === true);
const blockedReady = productCurrencyClocks(
  {
    lastSuccessfulRefreshAt: "2026-11-03T11:00:00Z",
    publicationReady: true,
    publicationEligibility: "PUBLICATION_BLOCKED",
  },
  now
);
expect("blocked_ready_not_eligible", blockedReady.publicationEligible === false);
for (const value of [false, null, "", "true", "false", 0, 1]) {
  const probed = productCurrencyClocks(
    {
      lastSuccessfulRefreshAt: "2026-11-03T11:00:00Z",
      publicationReady: value,
    },
    now
  );
  expect("publication_ready_probe_" + String(value), probed.publicationEligible === false);
}

const sourceFresh = classifyProductFreshness(
  {
    lastSuccessfulRefreshAt: "2026-11-03T11:00:00Z",
    sourceUpdatedAt: "2026-11-03T10:30:00Z",
    sourceUpdatedAtStatus: SOURCE_UPDATED_AT_STATUS.PROVIDED,
  },
  now
);
expect("source_fresh", sourceFresh.freshnessStatus === FRESHNESS_STATUS.SOURCE_FRESH);

const stale = classifyProductFreshness(
  { lastSuccessfulRefreshAt: "2026-11-03T06:00:00Z" },
  now
);
expect("stale_status", stale.freshnessStatus === FRESHNESS_STATUS.STALE);

const hide = classifyProductFreshness(
  { lastSuccessfulRefreshAt: "2026-10-01T00:00:00Z" },
  now
);
expect("hide_stale", hide.freshnessStatus === FRESHNESS_STATUS.HIDDEN_STALE && hide.hidePublicPrice === true);

const legacy = resolveSourceUpdatedAtProvenance({
  sourceUpdatedAt: "2026-11-03T11:00:00Z",
  lastCheckedAt: "2026-11-03T11:00:00Z",
});
expect(
  "legacy_fetch_as_source_cleared",
  legacy.sourceUpdatedAtStatus === SOURCE_UPDATED_AT_STATUS.LEGACY_FETCH_AS_SOURCE &&
    legacy.sourceUpdatedAt == null
);

const stamped = stampProductFetchClocks({ productId: "p1", currentPrice: 10 }, "2026-11-03T12:00:00Z");
expect(
  "stamp_no_invented_source",
  stamped.sourceUpdatedAt == null &&
    stamped.sourceUpdatedAtStatus === SOURCE_UPDATED_AT_STATUS.NOT_PROVIDED &&
    stamped.fetchedAt === "2026-11-03T12:00:00Z" &&
    stamped.freshnessStatus === FRESHNESS_STATUS.FETCH_RECENT_SOURCE_AGE_UNKNOWN &&
    stamped.sourceFreshLabelForbidden === true
);

const stampedSource = stampProductFetchClocks(
  { productId: "p1", currentPrice: 10 },
  "2026-11-03T12:00:00Z",
  {
    sourceUpdatedAt: "2026-11-03T11:00:00Z",
    sourceUpdatedAtStatus: SOURCE_UPDATED_AT_STATUS.PROVIDED,
    acceptUntaggedSource: true,
  }
);
expect(
  "stamp_with_source_allows_label",
  stampedSource.freshnessStatus === FRESHNESS_STATUS.SOURCE_FRESH &&
    stampedSource.sourceFreshLabelForbidden === false
);

const doc = {
  sections: [
    {
      sectionKey: "aff-moda",
      coupons: [
        { offerId: "c1", validTo: "2020-01-01", publicationReady: true },
        { offerId: "c2", validTo: "2099-01-01", publicationReady: true },
        { offerId: "c3", publicationReady: true },
        { offerId: "c4", validFrom: "2026-12-01T00:00:00Z", validTo: "2026-12-31T00:00:00Z", publicationReady: true, currency: "EUR" },
      ],
      actions: [{ offerId: "a1", validTo: "2099-06-01", publicationReady: true }],
      products: [
        {
          advertiserId: "1",
          productId: "p1",
          currentPrice: 100,
          lastSuccessfulRefreshAt: "2026-10-01T00:00:00Z",
          publicationReady: true,
        },
        {
          advertiserId: "1",
          productId: "p2",
          currentPrice: 50,
          lastSuccessfulRefreshAt: "2026-11-03T11:30:00Z",
          sourceUpdatedAt: "2026-11-03T11:30:00Z",
          lastCheckedAt: "2026-11-03T11:30:00Z",
          publicationReady: true,
        },
      ],
    },
  ],
};
const applied = applyFreshnessToOffersDocument(doc, { nowMs: now });
expect("coupon_expired_hidden", applied.stats.couponsExpiredHidden === 1);
expect("coupon_unknown_hidden", applied.stats.couponsUnknownValidityHidden === 1);
expect("coupon_not_yet_active", applied.stats.couponsNotYetActiveRetained === 1);
expect("coupon_kept", applied.doc.sections[0].coupons.length === 4);
const expiredCoupon = applied.doc.sections[0].coupons.find((row) => row.offerId === "c1");
const futureCoupon = applied.doc.sections[0].coupons.find((row) => row.offerId === "c4");
const activeCoupon = applied.doc.sections[0].coupons.find((row) => row.offerId === "c2");
expect("expired_row_unpublished", expiredCoupon.publicationReady === false && expiredCoupon.blockers[0] === "EXPIRED");
expect("expired_row_no_source_clock", expiredCoupon.lastSuccessfulVerificationAt == null);
expect("future_row_unpublished", futureCoupon.publicationReady === false && futureCoupon.validityStatus === "NOT_YET_ACTIVE");
expect("future_row_keeps_currency", futureCoupon.currency === "EUR");
expect("active_coupon_stays_ready", activeCoupon.publicationReady === true);
expect(
  "active_coupon_window_is_not_source_fresh",
  activeCoupon.freshnessStatus === FRESHNESS_STATUS.FETCH_RECENT_SOURCE_AGE_UNKNOWN &&
    activeCoupon.sourceFreshLabelForbidden === true &&
    activeCoupon.freshnessReason === "fetch_recent_source_age_unknown" &&
    activeCoupon.validityReason === "within_window" &&
    activeCoupon.validityStatus === "BOUNDED" &&
    activeCoupon.sourceUpdatedAt == null &&
    activeCoupon.nextCheckAt != null
);
const activeAction = applied.doc.sections[0].actions.find((row) => row.offerId === "a1");
expect(
  "active_action_window_is_not_source_fresh",
  activeAction.publicationReady === true &&
    activeAction.freshnessStatus === FRESHNESS_STATUS.FETCH_RECENT_SOURCE_AGE_UNKNOWN &&
    activeAction.sourceFreshLabelForbidden === true &&
    activeAction.nextCheckAt != null &&
    activeAction.sourceUpdatedAt == null
);
const fetchedOnly = applyFreshnessToOffersDocument({
  sections: [{
    coupons: [{
      offerId: "c-fetched",
      validTo: "2026-12-31T00:00:00Z",
      publicationReady: true,
      fetchedAt: "2026-12-03T20:30:00.000Z",
      lastCheckedAt: "2026-12-03T20:30:00.000Z",
    }],
    actions: [],
    products: [],
  }],
}, { nowMs: Date.parse("2026-12-03T21:00:00.000Z") });
expect(
  "fetched_coupon_without_source_time",
  fetchedOnly.doc.sections[0].coupons[0].publicationReady === true &&
    fetchedOnly.doc.sections[0].coupons[0].freshnessStatus === FRESHNESS_STATUS.FETCH_RECENT_SOURCE_AGE_UNKNOWN &&
    fetchedOnly.doc.sections[0].coupons[0].sourceFreshLabelForbidden === true &&
    fetchedOnly.doc.sections[0].coupons[0].sourceUpdatedAt == null &&
    fetchedOnly.doc.sections[0].coupons[0].validityReason === "within_window"
);
const sourced = applyFreshnessToOffersDocument({
  sections: [{
    coupons: [{
      offerId: "c-source",
      validFrom: "2026-12-03T18:00:00Z",
      validTo: "2026-12-31T00:00:00Z",
      publicationReady: true,
      sourceUpdatedAt: "2026-12-03T20:00:00.000Z",
      sourceUpdatedAtStatus: "PROVIDED",
    }],
    actions: [],
    products: [],
  }],
}, { nowMs: Date.parse("2026-12-03T21:00:00.000Z") });
expect(
  "authoritative_coupon_source_fresh",
  sourced.doc.sections[0].coupons[0].publicationReady === true &&
    sourced.doc.sections[0].coupons[0].freshnessStatus === FRESHNESS_STATUS.SOURCE_FRESH &&
    sourced.doc.sections[0].coupons[0].sourceFreshLabelForbidden === false &&
    sourced.doc.sections[0].coupons[0].sourceUpdatedAt === "2026-12-03T20:00:00.000Z"
);
const oldSource = applyFreshnessToOffersDocument({
  sections: [{
    coupons: [{
      offerId: "c-old",
      validTo: "2026-12-31T00:00:00Z",
      publicationReady: true,
      sourceUpdatedAt: "2026-12-03T10:00:00.000Z",
      sourceUpdatedAtStatus: "PROVIDED",
    }],
    actions: [],
    products: [],
  }],
}, { nowMs: Date.parse("2026-12-03T21:00:00.000Z") });
expect(
  "old_coupon_source_not_fresh",
  oldSource.doc.sections[0].coupons[0].freshnessStatus === FRESHNESS_STATUS.STALE &&
    oldSource.doc.sections[0].coupons[0].sourceFreshLabelForbidden === true &&
    oldSource.doc.sections[0].coupons[0].publicationReady === true
);
expect("stale_product_hidden", applied.stats.productsPriceHidden === 1);
expect("fresh_product_kept", applied.doc.sections[0].products.length === 1);
expect(
  "legacy_cleared_on_apply",
  applied.doc.sections[0].products[0].sourceUpdatedAt == null &&
    applied.doc.sections[0].products[0].freshnessStatus ===
      FRESHNESS_STATUS.FETCH_RECENT_SOURCE_AGE_UNKNOWN
);

const keys = collectPublishedProductKeys(doc);
expect("keys_two", keys.length === 2);

const merged = mergeRefreshedProductIntoCard(
  {
    productId: "p2",
    currentPrice: 50,
    currency: "CZK",
    sourceUpdatedAt: "2026-11-03T10:00:00Z",
    sourceUpdatedAtStatus: SOURCE_UPDATED_AT_STATUS.PROVIDED,
    availability: "In Stock",
  },
  {
    currentPrice: 45,
    currency: "CZK",
    sourceUpdatedAt: "2026-11-03T11:00:00Z",
    sourceUpdatedAtStatus: SOURCE_UPDATED_AT_STATUS.PROVIDED,
    availability: "In Stock",
  },
  "2026-11-03T12:00:00Z"
);
expect("price_changed", merged.priceChanged === true && merged.card.currentPrice === 45);
expect(
  "price_history_trail",
  merged.card.previousPrice === 50 &&
    merged.card.priceChangedAt === "2026-11-03T12:00:00Z" &&
    merged.card.verifiedAt === "2026-11-03T12:00:00Z"
);
expect(
  "merged_keeps_authoritative_source",
  merged.card.sourceUpdatedAtStatus === SOURCE_UPDATED_AT_STATUS.PROVIDED &&
    merged.card.sourceUpdatedAt === "2026-11-03T11:00:00.000Z"
);

const keepNewer = mergeRefreshedProductIntoCard(
  {
    currentPrice: 50,
    sourceUpdatedAt: "2026-11-03T12:00:00Z",
    sourceUpdatedAtStatus: SOURCE_UPDATED_AT_STATUS.PROVIDED,
  },
  {
    currentPrice: 40,
    sourceUpdatedAt: "2026-11-03T11:00:00Z",
    sourceUpdatedAtStatus: SOURCE_UPDATED_AT_STATUS.PROVIDED,
  },
  "2026-11-03T12:05:00Z"
);
expect("reject_older_source", keepNewer.skipped === "older_source");

const mergeNoSource = mergeRefreshedProductIntoCard(
  { currentPrice: 50, sourceUpdatedAtStatus: SOURCE_UPDATED_AT_STATUS.NOT_PROVIDED },
  { currentPrice: 48, sourceUpdatedAtStatus: SOURCE_UPDATED_AT_STATUS.NOT_PROVIDED },
  "2026-11-03T12:00:00Z"
);
expect(
  "merge_without_inventing_source",
  mergeNoSource.card.sourceUpdatedAt == null &&
    mergeNoSource.card.freshnessStatus === FRESHNESS_STATUS.FETCH_RECENT_SOURCE_AGE_UNKNOWN
);
const localeMerge = mergeRefreshedProductIntoCard(
  { currentPrice: 10, currency: "EUR", language: "en", country: "DE" },
  {
    currentPrice: 10,
    currency: "EUR",
    language: "cs",
    country: "cs",
    advertiserCountry: "PL",
    targetedCountries: "CZ",
    sourceUpdatedAtStatus: SOURCE_UPDATED_AT_STATUS.NOT_PROVIDED,
  },
  "2026-11-03T12:00:00Z"
);
expect(
  "refresh_keeps_explicit_locale",
  localeMerge.card.language === "cs" &&
    localeMerge.card.country === "DE" &&
    localeMerge.card.currency === "EUR"
);
const targetsOnly = mergeRefreshedProductIntoCard(
  { currentPrice: 10, currency: "EUR" },
  {
    currentPrice: 10,
    currency: "EUR",
    targetedCountries: "CZ",
    advertiserCountry: "PL",
    sourceUpdatedAtStatus: SOURCE_UPDATED_AT_STATUS.NOT_PROVIDED,
  },
  "2026-11-03T12:00:00Z"
);
expect(
  "refresh_targets_do_not_invent_country",
  targetsOnly.card.country == null && targetsOnly.card.currency === "EUR"
);
const currencyLanguage = mergeRefreshedProductIntoCard(
  { currentPrice: 10, currency: "CZK" },
  { currentPrice: 10, currency: "CZK", language: "CZK", sourceUpdatedAtStatus: SOURCE_UPDATED_AT_STATUS.NOT_PROVIDED },
  "2026-11-03T12:00:00Z"
);
expect("refresh_currency_is_not_language", currencyLanguage.card.language == null && currencyLanguage.card.currency === "CZK");
const naRefresh = mergeRefreshedProductIntoCard(
  { currentPrice: 10, currency: "EUR" },
  {
    currentPrice: 10,
    currency: "EUR",
    country: "NA",
    targetedCountries: "NA",
    sourceUpdatedAtStatus: SOURCE_UPDATED_AT_STATUS.NOT_PROVIDED,
  },
  "2026-11-03T12:00:00Z"
);
const naKeepsCountry = mergeRefreshedProductIntoCard(
  { currentPrice: 10, currency: "EUR", country: "DE" },
  {
    currentPrice: 10,
    currency: "EUR",
    country: "NA",
    targetedCountries: "NA",
    sourceUpdatedAtStatus: SOURCE_UPDATED_AT_STATUS.NOT_PROVIDED,
  },
  "2026-11-03T12:00:00Z"
);
expect(
  "refresh_na_is_not_country",
  naRefresh.card.country == null && naRefresh.card.countryUnknownReason === "AMBIGUOUS_TOKEN_NA" && naKeepsCountry.card.country === "DE" && naKeepsCountry.card.countryUnknownReason !== "AMBIGUOUS_TOKEN_NA" && naRefresh.card.currency === "EUR"
);

const keepKnownFeed = mergeRefreshedProductIntoCard(
  { currentPrice: 10, currency: "EUR", feedId: "feed-9", feedIdStatus: "PROVIDED", language: "de" },
  { currentPrice: 10, currency: "EUR", feedId: null, feedIdStatus: "NOT_PROVIDED", language: null, sourceUpdatedAtStatus: SOURCE_UPDATED_AT_STATUS.NOT_PROVIDED },
  "2026-11-03T12:00:00Z"
);
expect(
  "refresh_without_feed_keeps_known_feed",
  keepKnownFeed.card.feedId === "feed-9" && keepKnownFeed.card.feedIdStatus === "PROVIDED" && keepKnownFeed.card.language === "de"
);
expect("policy_defined", FRESHNESS_POLICY_V32.productPriceAvailabilityMs > 0);

console.log(
  JSON.stringify({
    IU_CJ_OFFERS_FRESHNESS_V32_SELFTEST: failures.length === 0 ? "PASS" : "FAIL",
    failures,
  })
);
process.exitCode = failures.length === 0 ? 0 : 1;
