#!/usr/bin/env node
/**
 * V30 offline: Product Feed Search pagination builders/parsers (no PAT / no HTTP).
 */
import {
  CJ_PRODUCT_SEARCH_MAX_LIMIT,
  CJ_PRODUCT_SEARCH_PAGE_SIZE_DEFAULT,
  buildPublisherProductsQuery,
  buildShoppingProductFeedsQuery,
  clampProductSearchLimit,
  mapGraphqlProductRow,
  parseShoppingProductsGraphqlResponse,
  rowWithSingleScopedFeed,
} from "./iu-cj-affiliate-phase2-product-api.mjs";

const failures = [];
function expect(id, cond) {
  if (!cond) failures.push(id);
}

expect("clamp_above_max", clampProductSearchLimit(99999) === CJ_PRODUCT_SEARCH_MAX_LIMIT);
expect("clamp_default_page", clampProductSearchLimit(null) === CJ_PRODUCT_SEARCH_PAGE_SIZE_DEFAULT);
expect("no_artificial_ten", clampProductSearchLimit(100) === 100);
expect("allows_1000", clampProductSearchLimit(1000) === 1000);
expect("allows_10000", clampProductSearchLimit(10000) === 10000);

const qFirst = buildPublisherProductsQuery("111", "222", "101883843", 100, {});
expect("query_limit_100", /limit:\s*100/.test(qFirst));
expect("query_first_omits_offset", !/offset:/.test(qFirst));
expect("query_totalCount_resultList", /totalCount/.test(qFirst) && /resultList/.test(qFirst));
expect("query_no_response_page_field", !/\{\s*totalCount count limit page/.test(qFirst));
expect("query_no_ten_cap", !/limit:\s*10\b/.test(qFirst) || /limit:\s*100/.test(qFirst));

const qOff = buildPublisherProductsQuery("111", "222", "101883843", 100, { offset: 101 });
expect("query_offset_when_gt_zero", /offset:\s*101/.test(qOff));

const qIds = buildPublisherProductsQuery("111", "222", "101883843", 25, {
  productIds: ["SKU-A", "SKU-B"],
});
expect("query_productIds_documented", /productIds:\s*\["SKU-A",\s*"SKU-B"\]/.test(qIds));
expect("query_productIds_keeps_partner", /partnerIds:\s*\["222"\]/.test(qIds));

const qPage = buildPublisherProductsQuery("111", "222", "101883843", 10000, { page: "tok123" });
expect("page_token_mode", /page:\s*"tok123"/.test(qPage) && !/offset:/.test(qPage));
expect("page_limit_10k", /limit:\s*10000/.test(qPage));

const feedsQ = buildShoppingProductFeedsQuery("111", "222", 50);
expect("feeds_limit_50", /limit:\s*50/.test(feedsQ));
expect("feeds_country", /advertiserCountry/.test(feedsQ));

const parsed = parseShoppingProductsGraphqlResponse({
  ok: true,
  status: 200,
  gqlErrors: [],
  json: {
    data: {
      shoppingProducts: {
        totalCount: 25,
        count: 10,
        limit: 10,
        page: "NEXT",
        resultList: [{ id: "1" }, { id: "2" }],
      },
    },
  },
});
expect("parse_ok", parsed.ok === true && parsed.kind === "success");
expect("parse_total", parsed.totalCount === 25);
expect("parse_count", parsed.count === 10);
expect("parse_page_token", parsed.page === "NEXT");

const oldTen = buildPublisherProductsQuery("1", "2", "3", 999);
expect("legacy_high_limit_not_capped_at_10", /limit:\s*999/.test(oldTen) || /limit:\s*1000/.test(oldTen) || /limit:\s*10000/.test(oldTen));
expect("high_limit_clamped_to_max_only", clampProductSearchLimit(999) === 999);

const stamped = rowWithSingleScopedFeed({ id: "p1", price: { amount: "10", currency: "EUR" } }, ["feed-9"]);
expect("single_feed_stamped", stamped.adId === "feed-9" && stamped.id === "p1");
const mapped = mapGraphqlProductRow(stamped, "101883843");
expect("mapped_feed_from_stamp", mapped.feedId === "feed-9" && mapped.feedIdStatus === "PROVIDED");
expect("stamp_is_not_country", mapped.currency === "EUR" && mapped.country == null);
const many = rowWithSingleScopedFeed({ id: "p1" }, ["a", "b"]);
expect("many_feeds_unstamped", many.adId == null);
const none = rowWithSingleScopedFeed({ id: "p1" }, undefined);
expect("no_feeds_unstamped", none.adId == null);
const kept = rowWithSingleScopedFeed({ id: "p1", adId: "existing" }, ["feed-9"]);
expect("existing_adid_kept", kept.adId === "existing");
expect("product_query_omits_adid_field", !/resultList \{[^}]*\badId\b/.test(qFirst));
expect("product_query_omits_locale_fields", !/\blanguage\b/.test(qFirst) && !/advertiserCountry/.test(qFirst));
const localized = mapGraphqlProductRow(
  {
    id: "p9",
    advertiserId: "1",
    language: "cs",
    country: "cs",
    advertiserCountry: "DE",
    price: { amount: "10", currency: "EUR" },
  },
  "101883843"
);
expect(
  "language_not_country",
  localized.language === "cs" && localized.country == null && localized.currency === "EUR"
);
const priced = mapGraphqlProductRow(
  {
    id: "p10",
    language: "EUR",
    targetedCountries: "CZ",
    price: { amount: "3", currency: "CZK" },
  },
  "101883843"
);
expect(
  "currency_not_language_targets_not_country",
  priced.language == null && priced.country == null && priced.currency === "CZK"
);
const explicitCountry = mapGraphqlProductRow(
  {
    id: "p10b",
    country: "CZ",
    targetedCountries: "DE",
    price: { amount: "3", currency: "CZK" },
  },
  "101883843"
);
expect(
  "explicit_country_kept_targets_ignored",
  explicitCountry.country === "CZ" && explicitCountry.currency === "CZK"
);
const naCountry = mapGraphqlProductRow(
  { id: "p11", country: "NA", price: { amount: "3", currency: "EUR" } },
  "101883843"
);
const naTarget = mapGraphqlProductRow(
  { id: "p12", targetedCountries: "NA", price: { amount: "3", currency: "EUR" } },
  "101883843"
);
expect(
  "na_is_not_country",
  naCountry.country == null &&
    naCountry.countryUnknownReason === "AMBIGUOUS_TOKEN_NA" &&
    naTarget.country == null &&
    naTarget.countryUnknownReason == null &&
    naCountry.currency === "EUR"
);

console.log(
  JSON.stringify({
    IU_CJ_PRODUCT_API_PAGINATION_SELFTEST: failures.length === 0 ? "PASS" : "FAIL",
    failures,
    documentedMax: CJ_PRODUCT_SEARCH_MAX_LIMIT,
  })
);
process.exitCode = failures.length === 0 ? 0 : 1;
