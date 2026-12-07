#!/usr/bin/env node
/** CJ publisher product search via documented GraphQL (ads.api.cj.com/query). */
import {
  buildCjAuthorizationHeader,
  serializeFetchFailure,
  throttleCj,
  validatePatForCjImport,
} from "./iu-cj-affiliate-phase1-lib.mjs";
import { normalizeCjProductText } from "./iu-cj-affiliate-utf8-title-normalize-v51-8.mjs";
import { isCjTrackingUrl } from "./iu-cj-affiliate-catalog-sync-publish-gate-v1.mjs";

export const CJ_GRAPHQL_PRODUCT_URL = "https://ads.api.cj.com/query";
/** Legacy REST host; DNS ENOTFOUND in current CJ infra — do not use for new probes. */
export const CJ_LEGACY_PRODUCT_SEARCH_HOST = "product-search.api.cj.com";

/**
 * CJ click paths observed in production:
 * - /click-{websitePid}-{linkId}
 * - /click-{websitePid}-{advertiserId}-{linkId} (Link Search live XML)
 * Optional query/path suffix after the numeric id trail is allowed.
 */
const CLICK_URL_RE = /^https?:\/\/[^/]+\/click-(\d+)-(\d+)(?:-(\d+))?(?:[/?]|$)/i;

export function isTrustedCjClickHost(clickUrl) {
  return isCjTrackingUrl(clickUrl);
}

export function parseAffiliateClickUrl(clickUrl, expectedWebsitePid) {
  const raw = String(clickUrl || "").trim();
  if (!raw) {
    return {
      present: false,
      documentedFormat: false,
      trustedClickHost: false,
      websitePidInUrl: null,
      advertiserIdInUrl: null,
      linkIdInUrl: null,
      matchesExpectedWebsitePid: false,
    };
  }
  const m = raw.match(CLICK_URL_RE);
  const trustedClickHost = isTrustedCjClickHost(raw);
  if (!m) {
    return {
      present: true,
      documentedFormat: false,
      trustedClickHost,
      websitePidInUrl: null,
      advertiserIdInUrl: null,
      linkIdInUrl: null,
      matchesExpectedWebsitePid: false,
    };
  }
  const pid = m[1];
  const threeSegment = Boolean(m[3]);
  const advertiserIdInUrl = threeSegment ? m[2] : null;
  const linkId = threeSegment ? m[3] : m[2];
  const exp = String(expectedWebsitePid || "").trim();
  const structureOk = true;
  return {
    present: true,
    documentedFormat: structureOk && trustedClickHost,
    trustedClickHost,
    websitePidInUrl: pid,
    advertiserIdInUrl,
    linkIdInUrl: linkId,
    matchesExpectedWebsitePid: Boolean(exp && pid === exp),
  };
}

/**
 * Documented CJ Product Details Search limits
 * (https://docs.cj.com/docs/productfeed-api-search):
 * - default ≤ 1 000 records
 * - max 10 000 per query (offset+limit)
 * - >10 000 → page token or Subscription Query
 * The former robot Math.min(10,…) was an artificial repo cap, not a CJ API hard max.
 */
export const CJ_PRODUCT_SEARCH_DEFAULT_LIMIT = 1000;
export const CJ_PRODUCT_SEARCH_MAX_LIMIT = 10000;
export const CJ_PRODUCT_SEARCH_PAGE_SIZE_DEFAULT = 100;
/** CJ docs show 1-based offset for the first page. */
export const CJ_PRODUCT_SEARCH_OFFSET_FIRST = 1;

/** True when offset cannot start another full page inside the documented ≤10k window (would http_400). */
export function isProductSearchOffsetCeiling(offset, pageSize = CJ_PRODUCT_SEARCH_PAGE_SIZE_DEFAULT) {
  const off = Number(offset);
  const ps = Math.max(1, Number(pageSize) || CJ_PRODUCT_SEARCH_PAGE_SIZE_DEFAULT);
  if (!Number.isFinite(off)) return false;
  // Example: pageSize=100 → offset 9901+ is past the last legal page start (9801..9900).
  return off > CJ_PRODUCT_SEARCH_MAX_LIMIT - ps;
}

export function clampProductSearchLimit(limit, fallback = CJ_PRODUCT_SEARCH_PAGE_SIZE_DEFAULT) {
  const n = Number(limit);
  const base = Number.isFinite(n) && n > 0 ? n : fallback;
  return Math.max(1, Math.min(CJ_PRODUCT_SEARCH_MAX_LIMIT, Math.floor(base)));
}

/**
 * Normalize cjGraphql() payload for shoppingProducts (catalog + probes).
 * @returns {{ ok: boolean, kind: string, httpStatus: number, resultList: object[]|null, totalCount: number|null, count: number|null, limit: number|null, page: string|null, gqlErrors: object[], errorDetail?: string }}
 */
export function parseShoppingProductsGraphqlResponse(res) {
  const httpStatus = Number(res?.status || 0);
  const gqlErrors = Array.isArray(res?.gqlErrors) ? res.gqlErrors : [];
  const emptyMeta = { count: null, limit: null, page: null };
  if (res?.patFormatRejected) {
    return { ok: false, kind: "pat_format_rejected", httpStatus, resultList: null, totalCount: null, ...emptyMeta, gqlErrors, errorDetail: res.patFormatReason };
  }
  if (res?.networkError) {
    return { ok: false, kind: "network_error", httpStatus, resultList: null, totalCount: null, ...emptyMeta, gqlErrors, errorDetail: res.network?.reason || "network_error" };
  }
  if (httpStatus === 401 || httpStatus === 403) {
    return { ok: false, kind: "http_auth", httpStatus, resultList: null, totalCount: null, ...emptyMeta, gqlErrors, errorDetail: "http_" + httpStatus };
  }
  if (httpStatus >= 400) {
    return { ok: false, kind: "http_error", httpStatus, resultList: null, totalCount: null, ...emptyMeta, gqlErrors, errorDetail: "http_" + httpStatus };
  }
  if (res?.jsonParseError) {
    return { ok: false, kind: "json_parse_error", httpStatus, resultList: null, totalCount: null, ...emptyMeta, gqlErrors, errorDetail: res.jsonParseError };
  }
  if (gqlErrors.length > 0) {
    return { ok: false, kind: "graphql_error", httpStatus, resultList: null, totalCount: null, ...emptyMeta, gqlErrors, errorDetail: gqlErrors[0]?.message || "graphql_error" };
  }
  const block = res?.json?.data?.shoppingProducts ?? res?.json?.data?.products;
  if (block == null) {
    if (res?.json?.data != null) {
      return { ok: false, kind: "graphql_shape_unexpected", httpStatus, resultList: null, totalCount: null, ...emptyMeta, gqlErrors, errorDetail: "missing_shoppingProducts_block" };
    }
    return { ok: false, kind: "empty_data", httpStatus, resultList: null, totalCount: null, ...emptyMeta, gqlErrors, errorDetail: "graphql_data_null" };
  }
  const list = Array.isArray(block.resultList) ? block.resultList : null;
  const pageToken =
    block.page != null && String(block.page).trim() !== "" ? String(block.page) : null;
  const count = block.count != null ? Number(block.count) : list ? list.length : null;
  const limit = block.limit != null ? Number(block.limit) : null;
  if (list === null) {
    return {
      ok: false,
      kind: "graphql_shape_unexpected",
      httpStatus,
      resultList: null,
      totalCount: block.totalCount ?? null,
      count,
      limit,
      page: pageToken,
      gqlErrors,
      errorDetail: "resultList_not_array",
    };
  }
  if (list.length === 0) {
    return {
      ok: true,
      kind: "empty_catalog",
      httpStatus,
      resultList: [],
      totalCount: block.totalCount ?? 0,
      count: count ?? 0,
      limit,
      page: pageToken,
      gqlErrors,
      errorDetail: null,
    };
  }
  return {
    ok: true,
    kind: "success",
    httpStatus,
    resultList: list,
    totalCount: block.totalCount ?? list.length,
    count: count ?? list.length,
    limit,
    page: pageToken,
    gqlErrors,
    errorDetail: null,
  };
}

/**
 * Build shoppingProducts GraphQL selection.
 * Supports documented pagination args: limit (≤10000), offset (≤10k window), page token (>10k).
 * Do NOT pass offset together with page (CJ docs).
 *
 * V30.1: selection stays on fields proven in production (`totalCount` + `resultList`).
 * Requesting `count`/`limit`/`page` as response fields caused HTTP 400 on ads.api.cj.com
 * (feeds inventory still OK). Page-token continuation therefore relies on args only when
 * the API returns usable continuation via totalCount vs fetched length.
 */
export function buildPublisherProductsQuery(companyId, partnerId, websitePid, limit = CJ_PRODUCT_SEARCH_PAGE_SIZE_DEFAULT, opts = {}) {
  const cid = String(companyId).replace(/"/g, "");
  const pid = String(partnerId || "").replace(/"/g, "");
  const wp = String(websitePid).replace(/"/g, "");
  const lim = clampProductSearchLimit(limit, CJ_PRODUCT_SEARCH_PAGE_SIZE_DEFAULT);
  const omitPartner = opts.omitPartnerIds === true;
  const parts = [`companyId: "${cid}"`, `limit: ${lim}`];
  // partnerIds optional per CJ Product Feed docs; omit for V38 identity-repair probes.
  if (!omitPartner && pid) {
    parts.push(`partnerIds: ["${pid}"]`);
    parts.push(`partnerStatus: JOINED`);
  } else if (!omitPartner) {
    parts.push(`partnerStatus: JOINED`);
  }
  const pageTok = opts.page != null && String(opts.page).trim() !== "" ? String(opts.page).replace(/"/g, "") : null;
  if (pageTok) {
    parts.push(`page: "${pageTok}"`);
  } else if (opts.offset != null && Number.isFinite(Number(opts.offset))) {
    // Omit offset=0/1-first when explicitly disabled; first page should omit offset entirely.
    const off = Math.max(0, Math.floor(Number(opts.offset)));
    if (off > 0) parts.push(`offset: ${off}`);
  }
  if (opts.adIds?.length) {
    parts.push(`adIds: [${opts.adIds.map((id) => `"${String(id).replace(/"/g, "")}"`).join(", ")}]`);
  }
  // Documented Product Feed arg: productIds: [ID!] — unique product identifiers (CJ GraphQL reference).
  if (opts.productIds?.length) {
    const ids = opts.productIds
      .map((id) => String(id || "").replace(/"/g, "").trim())
      .filter(Boolean)
      .slice(0, CJ_PRODUCT_SEARCH_MAX_LIMIT);
    if (ids.length) {
      parts.push(`productIds: [${ids.map((id) => `"${id}"`).join(", ")}]`);
    }
  }
  if (opts.keywords?.length) {
    parts.push(`keywords: [${opts.keywords.map((k) => `"${String(k).replace(/"/g, "").slice(0, 40)}"`).join(", ")}]`);
  }
  // Do NOT request undocumented adId on shoppingProducts resultList — unsupported fields caused V30 http_400 wipe.
  // Feed traceability: pass opts.adIds when querying a known feed; mapGraphqlProductRow uses scopedFeedId.
  const extraFields = opts.includeAdIdField === true ? " adId" : "";
  return `{ shoppingProducts(${parts.join(", ")}) { totalCount resultList { advertiserId id${extraFields} title description availability price { amount currency } imageLink linkCode(pid: "${wp}") { clickUrl } } } }`;
}

export function buildTravelProductsQuery(companyId, partnerId, websitePid, limit = 3, adIds = []) {
  const cid = String(companyId).replace(/"/g, "");
  const pid = String(partnerId).replace(/"/g, "");
  const wp = String(websitePid).replace(/"/g, "");
  const lim = Math.max(1, Math.min(5, Number(limit) || 3));
  const adPart = adIds.length ? `, adIds: [${adIds.map((id) => `"${id}"`).join(", ")}]` : "";
  return `{ travelExperienceProducts(companyId: "${cid}", partnerIds: ["${pid}"], partnerStatus: JOINED, limit: ${lim}${adPart}) { totalCount resultList { advertiserId id title description price { amount currency } imageLink linkCode(pid: "${wp}") { clickUrl } } } }`;
}

export async function cjGraphql(query, pat) {
  const patCheck = validatePatForCjImport(pat);
  if (!patCheck.ok) {
    return {
      ok: false,
      status: 0,
      networkError: false,
      patFormatRejected: true,
      patFormatReason: patCheck.reason,
      json: null,
      auth: { authenticated: false, reason: "pat_format_rejected", httpStatus: 0 },
    };
  }
  await throttleCj();
  const timeoutMs = Number(process.env.IU_CJ_FETCH_TIMEOUT_MS || 120000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const authorization = buildCjAuthorizationHeader(pat);
  try {
    const res = await fetch(CJ_GRAPHQL_PRODUCT_URL, {
      method: "POST",
      signal: controller.signal,
      headers: {
        Authorization: authorization,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query }),
    });
    const body = await res.text();
    let json = null;
    let jsonParseError = null;
    try {
      json = JSON.parse(body);
    } catch (parseErr) {
      json = null;
      jsonParseError = String(parseErr?.message || "json_parse_failed").slice(0, 120);
    }
    let gqlErrors = Array.isArray(json?.errors)
      ? json.errors.map((e) => ({
          message: String(e?.message || "").slice(0, 300),
          extensionsCode: e?.extensions?.code ? String(e.extensions.code) : null,
        }))
      : [];
    if (gqlErrors.length === 0 && res.status >= 400 && body.trim()) {
      gqlErrors = [{ message: body.trim().slice(0, 300), extensionsCode: "http_" + res.status }];
    }
    const authenticated =
      res.status !== 401 &&
      res.status !== 403 &&
      !gqlErrors.some((e) => /not authenticated|unauthorized|forbidden/i.test(String(e?.message || "")));
    return {
      ok: res.ok && gqlErrors.length === 0 && json?.data != null,
      status: res.status,
      networkError: false,
      json,
      gqlErrors,
      auth: {
        authenticated,
        reason: res.status === 401 ? "not_authenticated" : res.status === 403 ? "not_authorized" : gqlErrors.length ? "graphql_error" : "json_ok",
        httpStatus: res.status,
      },
      bodySnippet: body.slice(0, 300),
      jsonParseError,
    };
  } catch (err) {
    const network = serializeFetchFailure(err, CJ_GRAPHQL_PRODUCT_URL);
    return {
      ok: false,
      status: 0,
      networkError: true,
      network,
      json: null,
      gqlErrors: [],
      auth: { authenticated: false, reason: "network_error", httpStatus: 0 },
    };
  } finally {
    clearTimeout(timer);
  }
}

const LANGUAGE_NOT_COUNTRY = new Set(["CS", "EN", "EL"]);
const UNKNOWN_COUNTRY_TOKEN = new Set(["NA"]);
const CURRENCY_NOT_LANGUAGE = new Set([
  "CZK", "EUR", "USD", "GBP", "PLN", "HUF", "RON", "BGN", "CHF", "DKK", "SEK", "RSD",
]);

/** One ISO country. A language code, a currency, or a list is not a product country. */
export function explicitMappedCountry(raw) {
  const text = String(raw ?? "").trim().toUpperCase();
  if (!text || /[,;/|]/.test(text) || !/^[A-Z]{2}$/.test(text)) return null;
  if (LANGUAGE_NOT_COUNTRY.has(text) || CURRENCY_NOT_LANGUAGE.has(text) || UNKNOWN_COUNTRY_TOKEN.has(text)) return null;
  return text;
}

/** One language code. A currency or a list is not a language, and this does not invent a country. */
export function explicitMappedLanguage(raw) {
  const text = String(raw ?? "").trim().toLowerCase();
  if (!text || /[,;/|]/.test(text) || !/^[a-z]{2,3}([_-][a-z]{2})?$/.test(text)) return null;
  if (CURRENCY_NOT_LANGUAGE.has(text.toUpperCase())) return null;
  return text;
}

export function mapGraphqlProductRow(row, websitePid, opts = {}) {
  const price = row?.price || {};
  const click = row?.linkCode?.clickUrl || "";
  const affiliate = parseAffiliateClickUrl(click, websitePid);
  const titleRaw = row?.title != null ? String(row.title) : "";
  const descRaw = row?.description != null ? String(row.description) : "";
  const titleN = normalizeCjProductText(titleRaw);
  const descN = normalizeCjProductText(descRaw);
  const title = titleN.text || "";
  const desc = descN.text || "";
  const feedIdRaw =
    row?.adId != null
      ? row.adId
      : row?.feedId != null
        ? row.feedId
        : opts.scopedFeedId != null
          ? opts.scopedFeedId
          : null;
  // Product country comes only from an explicit country field. Offer/market
  // targetedCountries must not invent a product.country.
  const countrySource = row?.country;
  const country = explicitMappedCountry(countrySource);
  const countryToken = String(countrySource ?? "").trim().toUpperCase();
  return {
    productId: row?.id != null ? String(row.id) : null,
    advertiserId: row?.advertiserId != null ? String(row.advertiserId) : null,
    feedId: feedIdRaw != null && String(feedIdRaw).trim() !== "" ? String(feedIdRaw) : null,
    feedIdStatus: feedIdRaw != null && String(feedIdRaw).trim() !== "" ? "PROVIDED" : "NOT_PROVIDED",
    name: title || null,
    variant: null,
    description: desc || null,
    utf8Normalize: {
      titleRepaired: titleN.repaired,
      descriptionRepaired: descN.repaired,
      titleReason: titleN.reason,
      descriptionReason: descN.reason,
    },
    price: price.amount != null ? String(price.amount) : null,
    currency: price.currency != null ? String(price.currency) : null,
    language: explicitMappedLanguage(row?.language),
    country,
    ...(country == null && countryToken === "NA" ? { countryUnknownReason: "AMBIGUOUS_TOKEN_NA" } : {}),
    availability: row?.availability != null ? String(row.availability) : null,
    imageUrl: row?.imageLink != null ? String(row.imageLink) : null,
    affiliateClickUrl: click || null,
    affiliateLink: affiliate,
    imageUsageRights: "not_verified",
    imageUrlPresent: Boolean(String(row?.imageLink || "").trim()),
    fieldsMissing: [
      !title && "name",
      price.amount == null && "price",
      !price.currency && "currency",
      row?.availability == null && "availability",
      !String(row?.imageLink || "").trim() && "imageUrl",
      !affiliate.documentedFormat && "affiliate_click_url_format",
    ].filter(Boolean),
  };
}

/** Classify probe outcome for tests and audit (no PAT required when input is synthetic). */
export function classifyProductProbeOutcome(probe) {
  if (probe.patFormatRejected) return { kind: "pat_format_rejected", httpLayer: false };
  if (probe.networkError) {
    const code = probe.network?.causeCode || probe.network?.reason || "network_error";
    return { kind: "transport_error", httpLayer: false, causeCode: code };
  }
  if (probe.status >= 400) return { kind: "http_error", httpLayer: true, httpStatus: probe.status };
  if (probe.gqlErrors?.length) return { kind: "api_graphql_error", httpLayer: true, httpStatus: probe.status };
  const list = probe.products || [];
  if (!probe.ok) return { kind: "api_error", httpLayer: true, httpStatus: probe.status };
  if (list.length === 0) return { kind: "empty_result", httpLayer: true, httpStatus: probe.status };
  return { kind: "success_with_products", httpLayer: true, httpStatus: probe.status, count: list.length };
}

export function buildShoppingProductFeedsQuery(companyId, partnerId, limit = 50, opts = {}) {
  const cid = String(companyId).replace(/"/g, "");
  const pid = String(partnerId).replace(/"/g, "");
  const lim = clampProductSearchLimit(limit, 50);
  const parts = [`companyId: "${cid}"`, `partnerIds: ["${pid}"]`, `limit: ${lim}`];
  if (opts.offset != null && Number.isFinite(Number(opts.offset))) {
    parts.push(`offset: ${Math.max(0, Math.floor(Number(opts.offset)))}`);
  }
  return `query { shoppingProductFeeds(${parts.join(", ")}) { totalCount count resultList { adId feedName advertiserId productCount lastUpdated sourceFeedType currency language advertiserCountry advertiserName } } }`;
}

export async function probeShoppingProductFeeds(env, partnerId, opts = {}) {
  if (!env.publisherCid) {
    return { ok: false, status: 0, feeds: [], totalCount: null, api: "graphql_shoppingProductFeeds" };
  }
  const pageLimit = clampProductSearchLimit(opts.limit ?? 50, 50);
  const query = buildShoppingProductFeedsQuery(env.publisherCid, partnerId, pageLimit, opts);
  const res = await cjGraphql(query, env.pat);
  const block = res.json?.data?.shoppingProductFeeds;
  const list = Array.isArray(block?.resultList) ? block.resultList : res.ok ? [] : null;
  return {
    ...res,
    api: "graphql_shoppingProductFeeds",
    feeds: list || [],
    totalCount: block?.totalCount ?? null,
    count: block?.count ?? (list ? list.length : null),
    feedListNull: list === null,
  };
}

/**
 * Inventory all shoppingProductFeeds pages for one partner (offset pagination).
 */
export async function inventoryShoppingProductFeedsForPartner(env, partnerId, opts = {}) {
  const pageSize = clampProductSearchLimit(opts.pageSize ?? 50, 50);
  const maxPages = Math.max(1, Math.min(200, Number(opts.maxPages) || 40));
  const feeds = [];
  const pages = [];
  let offset = CJ_PRODUCT_SEARCH_OFFSET_FIRST;
  let totalCount = null;
  let complete = false;
  let truncated = false;
  let error = null;
  for (let pageIdx = 0; pageIdx < maxPages; pageIdx++) {
    const res = await probeShoppingProductFeeds(env, partnerId, { limit: pageSize, offset });
    if (!res.ok && res.feedListNull) {
      error = res.auth?.reason || "feeds_query_failed";
      break;
    }
    const batch = Array.isArray(res.feeds) ? res.feeds : [];
    totalCount = res.totalCount != null ? Number(res.totalCount) : totalCount;
    pages.push({
      pageIdx,
      offset,
      got: batch.length,
      totalCount,
    });
    for (const f of batch) feeds.push(f);
    if (batch.length === 0) {
      complete = true;
      break;
    }
    if (Number.isFinite(totalCount) && feeds.length >= totalCount) {
      complete = true;
      break;
    }
    if (batch.length < pageSize) {
      complete = true;
      break;
    }
    offset += pageSize;
  }
  if (!complete && !error) truncated = true;
  return {
    ok: !error,
    partnerId: String(partnerId),
    feeds,
    feedCount: feeds.length,
    declaredProductCount: feeds.reduce((s, f) => s + (Number(f.productCount) || 0), 0),
    totalCount,
    complete,
    truncated,
    error,
    pages,
  };
}

/**
 * Fetch one shoppingProducts page (offset or page-token mode).
 */
export async function fetchShoppingProductsPage(env, partnerId, opts = {}) {
  if (!env.publisherCid) {
    return {
      ok: false,
      kind: "missing_publisher_company_id",
      resultList: [],
      totalCount: null,
      count: null,
      limit: null,
      page: null,
    };
  }
  const limit = clampProductSearchLimit(opts.limit ?? CJ_PRODUCT_SEARCH_PAGE_SIZE_DEFAULT);
  const qOpts = {};
  if (opts.page) qOpts.page = opts.page;
  else if (opts.offset != null) qOpts.offset = opts.offset;
  if (opts.adIds?.length) qOpts.adIds = opts.adIds;
  if (opts.productIds?.length) qOpts.productIds = opts.productIds;
  if (opts.keywords?.length) qOpts.keywords = opts.keywords;
  if (opts.omitPartnerIds === true) qOpts.omitPartnerIds = true;
  const query = "query " + buildPublisherProductsQuery(env.publisherCid, partnerId, env.websitePid, limit, qOpts);
  const res = await cjGraphql(query, env.pat);
  const parsed = parseShoppingProductsGraphqlResponse(res);
  return {
    ...parsed,
    api: "graphql_products",
    requestedLimit: limit,
    requestedOffset: opts.offset ?? null,
    requestedPage: opts.page ?? null,
  };
}

/**
 * V37 — fetch published products by documented productIds filter (not catalog scan).
 * Batches productIds (max CJ_PRODUCT_SEARCH_MAX_LIMIT per request). Partner-scoped.
 * Miss ≠ deleted without stronger evidence; caller must not invent SOURCE_UNAVAILABLE.
 */
export async function fetchShoppingProductsByProductIds(env, partnerId, productIds, opts = {}) {
  const ids = [...new Set((productIds || []).map((id) => String(id || "").trim()).filter(Boolean))];
  const batchSize = Math.max(
    1,
    Math.min(CJ_PRODUCT_SEARCH_MAX_LIMIT, Number(opts.batchSize) || Math.min(100, ids.length || 100))
  );
  const rows = [];
  const pageLog = [];
  const seen = new Set();
  let error = null;
  let ok = true;
  for (let i = 0; i < ids.length; i += batchSize) {
    const batch = ids.slice(i, i + batchSize);
    const parsed = await fetchShoppingProductsPage(env, partnerId, {
      limit: Math.min(CJ_PRODUCT_SEARCH_MAX_LIMIT, Math.max(batch.length, 1)),
      productIds: batch,
      adIds: opts.adIds,
      omitPartnerIds: opts.omitPartnerIds === true,
    });
    pageLog.push({
      batchStart: i,
      batchSize: batch.length,
      ok: parsed.ok === true,
      kind: parsed.kind,
      got: (parsed.resultList || []).length,
      totalCount: parsed.totalCount,
      errorDetail: parsed.errorDetail || null,
    });
    if (!parsed.ok) {
      ok = false;
      error = parsed.kind || parsed.errorDetail || "productIds_query_failed";
      // Fail-closed for this advertiser: do not mix partial batches with scan invent.
      break;
    }
    for (const row of parsed.resultList || []) {
      const id = String(row?.id || "").trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      rows.push(row);
    }
  }
  return {
    ok,
    kind: ok ? "success" : error || "productIds_query_failed",
    resultList: rows,
    totalCount: rows.length,
    requestedIds: ids.length,
    matchedIds: rows.length,
    pageLog,
    mode: "productIds",
    error,
  };
}

/**
 * Paginate all available shoppingProducts for one JOINED partner.
 * Uses offset+limit while cumulative < 10000; then page tokens when needed.
 * Never treats a partial page set as a complete catalog (complete=false).
 */
/**
 * A query scoped to exactly one feed id can carry that id on the row.
 * Several ids, or none, do not identify one feed. Never invent a country.
 */
export function rowWithSingleScopedFeed(row, adIds) {
  if (!row || typeof row !== "object") return row;
  const ids = Array.isArray(adIds) ? adIds.map((id) => String(id ?? "").trim()).filter(Boolean) : [];
  if (ids.length !== 1) return row;
  if (row.adId != null && String(row.adId).trim() !== "") return row;
  if (row.feedId != null && String(row.feedId).trim() !== "") return row;
  return { ...row, adId: ids[0] };
}

export async function fetchAllShoppingProductsForPartner(env, partnerId, opts = {}) {
  const pageSize = clampProductSearchLimit(
    opts.pageSize ?? CJ_PRODUCT_SEARCH_PAGE_SIZE_DEFAULT,
    CJ_PRODUCT_SEARCH_PAGE_SIZE_DEFAULT
  );
  const maxPages = Math.max(1, Math.min(500, Number(opts.maxPages) || 100));
  const stopAfterCount =
    opts.stopAfterCount != null && Number.isFinite(Number(opts.stopAfterCount)) && Number(opts.stopAfterCount) > 0
      ? Math.floor(Number(opts.stopAfterCount))
      : null;
  const startOffset =
    opts.resumeOffset != null && Number.isFinite(Number(opts.resumeOffset))
      ? Math.max(CJ_PRODUCT_SEARCH_OFFSET_FIRST, Math.floor(Number(opts.resumeOffset)))
      : CJ_PRODUCT_SEARCH_OFFSET_FIRST;
  const rows = [];
  const pageLog = [];
  const seenIds = new Set();
  let totalCount = null;
  let complete = false;
  let truncated = false;
  let repeatedCursor = false;
  let incompleteResponse = false;
  let stoppedEarlyForBudget = false;
  let stalePageSkipped = false;
  let staleTailCompleted = false;
  let error = null;
  let mode = "offset";
  let offset = startOffset;
  let pageToken = opts.resumePage || null;
  let prevPageToken = null;

  // V51.8: never call shoppingProducts with offset past the documented 10k window —
  // CJ returns http_400 which was historically mislabeled INVALID_FEED and stuck checkpoints at 9901.
  if (!pageToken && isProductSearchOffsetCeiling(startOffset, pageSize)) {
    return {
      ok: false,
      partnerId: String(partnerId),
      resultList: [],
      fetchedCount: 0,
      totalCount: null,
      complete: false,
      truncated: true,
      repeatedCursor: false,
      incompleteResponse: true,
      stoppedEarlyForBudget: false,
      offsetCeiling: true,
      error: "offset_ceiling_exceeded",
      pageLog: [
        {
          pageIdx: 0,
          mode: "offset",
          offset: startOffset,
          pageTokenPresent: false,
          ok: false,
          kind: "offset_ceiling_exceeded",
          got: 0,
          totalCount: null,
          count: null,
          nextPage: null,
        },
      ],
      checkpoint: {
        nextOffset: startOffset,
        nextPage: null,
        mode: "offset",
        startedOffset: startOffset,
        stoppedEarlyForBudget: false,
        complete: false,
        fetchedCount: 0,
        totalCount: null,
        offsetCeiling: true,
      },
    };
  }

  for (let pageIdx = 0; pageIdx < maxPages; pageIdx++) {
    const req =
      mode === "page" || pageToken
        ? { limit: Math.min(pageSize, CJ_PRODUCT_SEARCH_MAX_LIMIT), page: pageToken, adIds: opts.adIds }
        : pageIdx === 0 && offset <= CJ_PRODUCT_SEARCH_OFFSET_FIRST
          ? { limit: pageSize, adIds: opts.adIds } // first page: omit offset (avoids http_400 on some schemas)
          : { limit: pageSize, offset, adIds: opts.adIds };
    if (pageToken) mode = "page";
    const parsed = await fetchShoppingProductsPage(env, partnerId, req);
    pageLog.push({
      pageIdx,
      mode,
      offset: req.offset ?? null,
      pageTokenPresent: Boolean(req.page),
      ok: parsed.ok === true,
      kind: parsed.kind,
      got: (parsed.resultList || []).length,
      totalCount: parsed.totalCount,
      count: parsed.count,
      nextPage: parsed.page ? "present" : null,
    });
    if (!parsed.ok) {
      error = parsed.errorDetail || parsed.kind || "page_failed";
      incompleteResponse = true;
      break;
    }
    if (parsed.totalCount != null) totalCount = Number(parsed.totalCount);
    const batch = parsed.resultList || [];
    let newInPage = 0;
    for (const row of batch) {
      const id = row?.id != null ? String(row.id) : null;
      if (id && seenIds.has(id)) continue;
      if (id) seenIds.add(id);
      rows.push(rowWithSingleScopedFeed(row, opts.adIds));
      newInPage += 1;
    }
    if (batch.length > 0 && newInPage === 0) {
      // V51.8: CJ sometimes returns a full page of already-seen IDs (offset drift /
      // multi-feed advertiser mix). Never replay the same offset forever — advance
      // past the stale page, keep prior rows, and complete only when past totalCount.
      repeatedCursor = true;
      stalePageSkipped = true;
      if (mode === "offset") {
        const pageOffset = req.offset != null && Number.isFinite(Number(req.offset))
          ? Number(req.offset)
          : offset;
        offset = pageOffset + pageSize;
        if (
          Number.isFinite(totalCount) &&
          totalCount >= 0 &&
          offset > totalCount
        ) {
          // Tail overlap past declared total — safe complete, do not skip unverified pages.
          complete = true;
          staleTailCompleted = true;
          truncated = false;
          incompleteResponse = false;
          error = null;
        } else {
          incompleteResponse = true;
          error = "repeated_or_stale_cursor";
        }
      } else if (mode === "page") {
        if (parsed.page && parsed.page !== prevPageToken) {
          prevPageToken = parsed.page;
          pageToken = parsed.page;
          incompleteResponse = true;
          error = "repeated_or_stale_cursor";
        } else if (Number.isFinite(totalCount) && rows.length >= totalCount) {
          complete = true;
          staleTailCompleted = true;
          truncated = false;
          incompleteResponse = false;
          error = null;
        } else {
          incompleteResponse = true;
          error = "repeated_or_stale_cursor";
        }
      } else {
        incompleteResponse = true;
        error = "repeated_or_stale_cursor";
      }
      break;
    }
    if (stopAfterCount != null && rows.length >= stopAfterCount) {
      stoppedEarlyForBudget = true;
      // Not a technical loss of API paging — intentional presentation/runtime budget stop.
      // V31: still advance checkpoint past this window so the next sync continues deeper.
      complete = Number.isFinite(totalCount) ? rows.length >= totalCount : false;
      truncated = !complete;
      if (!complete && mode === "offset") {
        offset = (req.offset != null ? Number(req.offset) : offset) + pageSize;
        if (!Number.isFinite(offset) || offset < CJ_PRODUCT_SEARCH_OFFSET_FIRST) {
          offset = startOffset + pageSize;
        }
      } else if (!complete && mode === "page" && parsed.page) {
        pageToken = parsed.page;
      }
      break;
    }
    if (mode === "offset" && Number.isFinite(totalCount) && totalCount > CJ_PRODUCT_SEARCH_MAX_LIMIT && offset + batch.length - 1 >= CJ_PRODUCT_SEARCH_MAX_LIMIT) {
      // Switch to page-token mode for remainder when CJ returns a continuation token.
      if (parsed.page) {
        mode = "page";
        pageToken = parsed.page;
        prevPageToken = parsed.page;
        continue;
      }
    }
    if (mode === "page") {
      if (!parsed.page || parsed.page === prevPageToken) {
        if (Number.isFinite(totalCount) && rows.length >= totalCount) complete = true;
        else if (batch.length === 0) complete = true;
        else if (!parsed.page) complete = Number.isFinite(totalCount) ? rows.length >= totalCount : batch.length < pageSize;
        else {
          repeatedCursor = true;
          error = "repeated_page_token";
          incompleteResponse = true;
        }
        break;
      }
      prevPageToken = parsed.page;
      pageToken = parsed.page;
      if (Number.isFinite(totalCount) && rows.length >= totalCount) {
        complete = true;
        break;
      }
      continue;
    }
    // offset mode
    if (batch.length === 0) {
      complete = true;
      break;
    }
    if (Number.isFinite(totalCount) && rows.length >= totalCount) {
      complete = true;
      break;
    }
    if (batch.length < pageSize) {
      complete = true;
      break;
    }
    offset += pageSize;
    if (offset > CJ_PRODUCT_SEARCH_MAX_LIMIT && !parsed.page) {
      // Cannot continue past 10k without page token.
      truncated = true;
      incompleteResponse = true;
      error = "needs_page_token_or_subscription_above_10k";
      break;
    }
  }
  if (!complete && !error) {
    truncated = true;
    incompleteResponse = true;
  }
  return {
    ok: !error || rows.length > 0,
    partnerId: String(partnerId),
    resultList: rows,
    fetchedCount: rows.length,
    totalCount,
    complete,
    truncated,
    repeatedCursor,
    incompleteResponse,
    stoppedEarlyForBudget,
    stalePageSkipped,
    staleTailCompleted,
    error,
    pageLog,
    checkpoint: {
      // V31: budget early-stop must NOT null nextOffset (that caused perpetual first-page replay).
      // V51.8: stale-page skip also advances nextOffset so resume cannot loop on the same page.
      nextOffset: complete
        ? CJ_PRODUCT_SEARCH_OFFSET_FIRST
        : mode === "page"
          ? null
          : offset,
      nextPage: complete ? null : mode === "page" ? pageToken : null,
      mode: complete ? "offset" : mode,
      startedOffset: startOffset,
      stoppedEarlyForBudget,
      stalePageSkipped,
      staleTailCompleted,
      complete,
      fetchedCount: rows.length,
      totalCount,
    },
  };
}

export async function probePublisherProductsGraphql(env, partnerId, limit = 3, opts = {}) {
  if (!env.publisherCid) {
    return {
      ok: false,
      status: 0,
      networkError: false,
      api: "graphql_products",
      error: "missing_publisher_company_id",
      products: [],
      totalCount: null,
    };
  }
  const query = "query " + buildPublisherProductsQuery(env.publisherCid, partnerId, env.websitePid, limit, opts);
  const res = await cjGraphql(query, env.pat);
  if (res.networkError || res.patFormatRejected || !res.ok) {
    return {
      ...res,
      api: "graphql_products",
      products: [],
      totalCount: null,
      parseError: null,
    };
  }
  const block = res.json?.data?.shoppingProducts ?? res.json?.data?.products;
  const list = Array.isArray(block?.resultList) ? block.resultList : null;
  if (list === null) {
    return {
      ...res,
      api: "graphql_products",
      products: [],
      totalCount: null,
      parseError: "graphql_shopping_products_shape_unexpected",
    };
  }
  const products = list.map((row) => mapGraphqlProductRow(row, env.websitePid));
  return {
    ...res,
    api: "graphql_products",
    products,
    totalCount: block?.totalCount ?? null,
    parseError: null,
  };
}
