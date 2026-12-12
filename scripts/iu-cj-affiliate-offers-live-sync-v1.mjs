#!/usr/bin/env node
/**
 * Phase 3V — build + optionally promote CJ offers-public from staging (and optional product sample).
 *
 * Fail-closed:
 *   - liveEnabled only when IU_CJ_OFFERS_LIVE_ENABLED=1 AND IU_CJ_OFFERS_PROMOTE_ARMED=1
 *   - never invent prices / photos / codes
 *   - refuse empty LIVE overwrite of non-empty LKG
 *   - incomplete staging / apiOutage → keep LKG, do not arm
 *
 * Writes projects/data/iu-affiliate-cj-offers-public(-lkg)-v1.json
 * plus pages lean + per-section shards for client scale (growth gate unchanged).
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  classifyOfferPublicationState,
  PUB_STATE,
} from "./iu-cj-affiliate-phase3d-complete-validation-v1.mjs";
import { applyRetainedOffers } from "./iu-cj-offer-retention-guard-v1.mjs";
import {
  OFFERS_SCHEMA,
  OFFERS_PUBLIC_REL,
  OFFERS_LKG_REL,
  validateOffersPublicPayload,
  emptyOffersDocument,
} from "./iu-cj-affiliate-offers-public-build-v1.mjs";
import { writePagesShards } from "./iu-cj-affiliate-offers-pages-shards-v1.mjs";
import { isCjTrackingUrl } from "./iu-cj-affiliate-catalog-sync-publish-gate-v1.mjs";
import {
  CJ_PRODUCT_SEARCH_MAX_LIMIT,
  CJ_PRODUCT_SEARCH_OFFSET_FIRST,
  CJ_PRODUCT_SEARCH_PAGE_SIZE_DEFAULT,
  clampProductSearchLimit,
  fetchAllShoppingProductsForPartner,
  fetchShoppingProductsByProductIds,
  inventoryShoppingProductFeedsForPartner,
  isProductSearchOffsetCeiling,
  mapGraphqlProductRow,
  explicitMappedCountry,
  explicitMappedLanguage,
} from "./iu-cj-affiliate-phase2-product-api.mjs";
import { explicitFeedLanguage } from "./iu-cj-affiliate-phase3z-feed-inventory-v40.mjs";
import {
  normalizeCjProductText,
  normalizeOffersPublicDocTexts,
} from "./iu-cj-affiliate-utf8-title-normalize-v51-8.mjs";
import {
  advancePartnerCheckpoint,
  emptyProductFeedCheckpointState,
  getPartnerCheckpoint,
  loadProductFeedCheckpointState,
  recordCheckpointRun,
  saveProductFeedCheckpointState,
  selectPresentationSlice,
} from "./iu-cj-affiliate-phase3z-product-feed-checkpoint-v31.mjs";
import {
  applyFreshnessToOffersDocument,
  collectPublishedProductKeys,
  mergeRefreshedProductIntoCard,
  stampProductFetchClocks,
  FRESHNESS_STATUS,
  SOURCE_UPDATED_AT_STATUS,
} from "./iu-cj-affiliate-phase3z-offers-freshness-v32.mjs";
import { planCatalogFreshnessBatch } from "./iu-cj-affiliate-phase3z-catalog-freshness-scheduler-v51-8.mjs";
import {
  REFRESH_MODE,
  REFRESH_RESULT,
  advanceRefreshPartnerCheckpoint,
  buildRefreshCoverageLedger,
  emptyRefreshCheckpointDoc,
  estimateFullCoverageHours,
  leanCumulativeCoverageForPublic,
  loadRefreshCheckpoint,
  orderAdvertisersForRefresh,
  slimOffersPublicAuditSidecars,
  summarizeCoverageFromLedger,
  updateCumulativeCoverage,
} from "./iu-cj-affiliate-phase3z-refresh-coverage-v35.mjs";
import {
  reconcilePublishedProductEvidence,
} from "./iu-cj-affiliate-phase3z-product-evidence-v36.mjs";
import {
  buildMissProductAudit,
  summarizeMissCauses,
} from "./iu-cj-affiliate-phase3z-miss-products-v38.mjs";
import {
  applyMissDecisionsToDoc,
  reverifyMissProductsFromCj,
} from "./iu-cj-affiliate-phase3z-miss-reverify-v38.mjs";
import {
  runMissingRefreshAttemptsOnOffersDoc,
  readRetryQueueFile,
  RETRY_QUEUE_FILENAME,
} from "./iu-cj-affiliate-phase3z-lkg-missing-refresh-attempt-v51-8.mjs";
import {
  reprobeEmptyFeedPartners,
} from "./iu-cj-affiliate-phase3z-empty-feed-reprobe-v51-8.mjs";
import {
  buildCumulativeCoverageLedgerV40,
  buildFeedInventoryDocument,
  mergeFeedInventoryDocuments,
  selectPartnersForProgressiveInventory,
} from "./iu-cj-affiliate-phase3z-feed-inventory-v40.mjs";
import { selectPartnersForFairDiscovery } from "./iu-cj-affiliate-phase3z-catalog-fairness-v51-8.mjs";
import {
  mergeLkgPublishedProducts,
  evaluateProductShrinkageGate,
  evaluateIdentityChurnGate,
  evaluateLkgGrowthGate,
  buildPublicationDeltaLedger,
  reconcilePublicationProposedVsPublished,
  collectUniqueProductMap,
  collectPublicEligibleProductMap,
  releaseLkgHoldsAgainstSource,
  summarizeLkgHoldProgress,
  compoundProductKey,
  applyPublicGrowthBudget,
  emptyPublicGrowthBudgetLedger,
  applyCumulativeGrowthLedger,
  resolvePublicGrowthBudgetLedger,
  isPublicOfferEligible,
  buildDeferredNewLedgerDocument,
  DEFERRED_NEW_LEDGER_FILENAME,
} from "./iu-cj-affiliate-phase3z-publication-lkg-v51-8.mjs";
import { persistDeferredNewKeys } from "./iu-cj-affiliate-deferred-new-keys-persist-v51-8.mjs";
import {
  mergeIntoDurableCatalog,
  seedDurableCatalogFromOffersPublic,
  retainMissingPublicSnapshotIdentities,
  evaluatePublicPopulationGates,
  applyAvailabilityPublicationHolds,
  publicationEligibilityFromAvailability,
  DURABLE_CATALOG_GIT_HARD_MAX_BYTES,
} from "./iu-cj-affiliate-phase3z-durable-catalog-v51.mjs";
import {
  loadDurableCatalogFromDir,
  publishDurableCatalogAtomic,
} from "./iu-cj-affiliate-phase3z-durable-catalog-shards-v51.mjs";
import {
  buildProductFunnelDocument,
  computeHonestOffersStats,
} from "./iu-cj-affiliate-phase3z-product-funnel-v46.mjs";
import {
  selectContinuationSamples,
  buildFeedContinuationLedger,
  decomposeDeclaredProductCounts,
  buildMissingFeedPartnersAudit,
} from "./iu-cj-affiliate-phase3z-feed-continuation-v47.mjs";
import {
  buildProductProgressLedger,
  buildFetchedPublishedFunnel,
  buildPriceAvailabilityHistory,
  collectChangeRowsFromOffersDoc,
  summarizeHonestContinuationCounts,
} from "./iu-cj-affiliate-phase3z-product-progress-v48.mjs";
import { evaluateIdentityRepairBatch } from "./iu-cj-affiliate-phase3z-identity-repair-v39.mjs";
import {
  appendDurablePriceHistory,
  assertDurableHistoryReadable,
  emptyDurablePriceHistory,
  emptyDurableArchive,
} from "./iu-cj-affiliate-phase3z-durable-price-history-v50.mjs";
import {
  buildProductReverifyLedger,
  compareReverifyRuns,
  indexProductsByCompoundIdentity,
} from "./iu-cj-affiliate-phase3z-product-reverify-v50.mjs";
import { buildProductIdentityLedger } from "./iu-cj-affiliate-phase3z-product-identity-v50.mjs";
import { createSyncPhaseObserver } from "./iu-cj-affiliate-sync-phase-observer-v51-8.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEBSITE_PID = "101883843";

export function finalSectionProductKey(product) {
  const base = compoundProductKey(product?.advertiserId, product?.productId);
  const variant = String(product?.productVariant || "").trim();
  if (!variant || base === "|") return base;
  return base + "|" + variant;
}

/** Bounded concurrency pool for CJ refresh advertisers (hard cap 8). */
export async function mapPool(items, concurrency, worker) {
  const list = Array.isArray(items) ? items : [];
  const limit = Math.max(1, Math.min(8, Number(concurrency) || 1));
  const out = new Array(list.length);
  let next = 0;
  async function run() {
    for (;;) {
      const i = next;
      next += 1;
      if (i >= list.length) return;
      out[i] = await worker(list[i], i);
    }
  }
  if (list.length === 0) return out;
  const n = Math.min(limit, list.length);
  await Promise.all(Array.from({ length: n }, () => run()));
  return out;
}

/**
 * Classify partner product-feed fetch failures for honest ops ledgers.
 * http_400 with zero rows is usually CJ GraphQL rejection / no product API for that advertiser,
 * not a silent robot skip — still counts in partnersError for coverage honesty.
 */
export function classifyPartnerFetchError(error, opts = {}) {
  const s = String(error || "").toLowerCase();
  if (!s) return "OTHER";
  if (/rate.?limit|429|too many requests/.test(s)) return "RATE_LIMITED";
  if (/permission|forbidden|401|403|unauthorized|revoked/.test(s)) return "PERMISSION_DENIED";
  // V51.8: offset past CJ ≤10k window (often stuck resumeOffset=9901) is NOT INVALID_FEED.
  if (
    /offset_ceiling|needs_page_token_or_subscription_above_10k/.test(s) ||
    (opts && opts.offsetCeiling === true)
  ) {
    return "OFFSET_CEILING";
  }
  const resumeOffset = Number(opts?.resumeOffset);
  if (
    Number.isFinite(resumeOffset) &&
    isProductSearchOffsetCeiling(resumeOffset, opts?.pageSize) &&
    /http_400|bad request/.test(s)
  ) {
    return "OFFSET_CEILING";
  }
  // CJ GraphQL often returns http_400 for advertisers without a usable product feed /
  // rejected query shape. Treat as INVALID_FEED (external) unless a clearer class matches.
  if (/http_400|bad request|argument|variable/.test(s)) return "INVALID_FEED";
  if (/timeout|econnreset|enotfound|socket|503|502|504|temporary/.test(s)) return "TEMPORARY_API_FAILURE";
  if (/pagination|pageinfo|cursor|offset/.test(s)) return "PAGINATION_FAILURE";
  if (/checkpoint/.test(s)) return "CHECKPOINT_FAILURE";
  if (/no[_ ]?feed|empty feed|not available/.test(s)) return "NO_FEED_AVAILABLE";
  if (/ended|left program/.test(s)) return "PARTNER_ENDED";
  if (/repeated_or_stale_cursor/.test(s)) return "PAGINATION_FAILURE";
  return "OTHER";
}

/** Safe ops fields for INVALID_FEED / partner fetch failures (never secrets). */
export function buildPartnerFetchErrorAudit(error, opts = {}) {
  const raw = String(error || "");
  const errorClass = classifyPartnerFetchError(raw, opts);
  const httpMatch = raw.match(/\bhttp[_\s-]?(\d{3})\b/i) || raw.match(/\b(\d{3})\b/);
  const httpStatus = httpMatch ? Number(httpMatch[1]) : null;
  return {
    errorClass,
    httpStatus: Number.isFinite(httpStatus) ? httpStatus : null,
    endpoint: opts.endpoint || "shoppingProducts",
    resumeOffset: opts.resumeOffset != null ? Number(opts.resumeOffset) : null,
    redactedError: raw.slice(0, 160).replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, "Bearer [REDACTED]"),
    likelyExternal:
      errorClass === "INVALID_FEED" ||
      errorClass === "OFFSET_CEILING" ||
      errorClass === "TEMPORARY_API_FAILURE" ||
      errorClass === "PERMISSION_DENIED" ||
      errorClass === "NO_FEED_AVAILABLE",
    continueOtherPartners: true,
    robotContinuationRequired:
      errorClass === "OFFSET_CEILING" || errorClass === "PAGINATION_FAILURE",
    note:
      errorClass === "INVALID_FEED"
        ? "CJ GraphQL http_400 classified INVALID_FEED; retain LKG for prior products; do not stop other partners."
        : errorClass === "OFFSET_CEILING"
          ? "Offset past CJ ≤10k shoppingProducts window; continue via feed-scoped adIds and/or page tokens — do not leave checkpoint stuck."
          : errorClass === "PAGINATION_FAILURE"
            ? "Repeated/stale cursor: advance past stale page and/or switch to feed-scoped adIds — do not replay the same offset."
            : null,
  };
}

/** Inventory adIds for one advertiser (shoppingProductFeeds.adId). */
export function listInventoryAdIdsForPartner(prevFeedInventory, partnerId) {
  const id = String(partnerId || "");
  const out = [];
  const seen = new Set();
  for (const f of prevFeedInventory?.feeds || []) {
    if (!f || String(f.advertiserId) !== id) continue;
    const ad = f.adId != null ? String(f.adId).trim() : "";
    if (!ad || seen.has(ad)) continue;
    seen.add(ad);
    out.push(ad);
  }
  return out;
}

/** Checkpoint stuck at illegal offset (classic INVALID_FEED mislabel at 9901). */
export function isPartnerOffsetCeilingStuck(cp, pageSize = CJ_PRODUCT_SEARCH_PAGE_SIZE_DEFAULT) {
  if (!cp || typeof cp !== "object") return false;
  if (cp.offsetCeilingReached === true) return true;
  const off = Number(cp.resumeOffset);
  if (Number.isFinite(off) && isProductSearchOffsetCeiling(off, pageSize)) return true;
  const err = String(cp.lastError || "").toLowerCase();
  if (
    Number.isFinite(off) &&
    isProductSearchOffsetCeiling(off, pageSize) &&
    (/http_400|offset_ceiling|needs_page_token/.test(err) || Number(cp.lastFetchedCount) === 0)
  ) {
    return true;
  }
  return false;
}

/** Prior run hit repeated/stale cursor without completing — needs advance or feed-scoped recovery. */
export function isPartnerStaleCursorStuck(cp) {
  if (!cp || typeof cp !== "object") return false;
  if (cp.lastComplete === true) return false;
  const err = String(cp.lastError || "").toLowerCase();
  return /repeated_or_stale_cursor|repeated_page_token/.test(err);
}

function readJson(p, fallback) {
  if (!fs.existsSync(p)) return fallback;
  try {
    const raw = fs.readFileSync(p, "utf8");
    if (!String(raw || "").trim()) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function normalizeSectionMap(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw)) {
    if (!k || k.startsWith("_")) continue;
    if (typeof v === "string" && v.startsWith("aff-")) out[String(k)] = v;
    else if (v && typeof v.sectionId === "string" && v.sectionId.startsWith("aff-")) {
      out[String(k)] = v.sectionId;
    }
  }
  return out;
}

/**
 * Published main-button partners are authoritative for section placement.
 * managed-public can lag behind static main buttons; without this fill,
 * JOINED partners with a live main button lose otherwise-ready coupons/actions
 * via partner_section_unmapped (V28 audit: Skinners Europe, E-armyshop.cz).
 */
export function sectionIdsFromMainButtons(mainButtons) {
  const out = {};
  if (!mainButtons || typeof mainButtons !== "object") return out;
  const ingest = (btn) => {
    const id = String(btn?.advertiserId ?? "").trim();
    const sec = String(btn?.sectionId || btn?.sectionKey || "").trim();
    if (!id || !sec.startsWith("aff-")) return;
    if (!out[id]) out[id] = sec;
  };
  for (const b of mainButtons.buttons || []) ingest(b);
  for (const s of mainButtons.sections || []) {
    for (const b of s.buttons || []) {
      ingest({
        ...b,
        sectionId: b.sectionId || b.sectionKey || s.sectionId || s.sectionKey,
      });
    }
  }
  return out;
}

export function buildSectionByAdvertiser({ managedPublic, policy, sectionMap, mainButtons }) {
  const sectionByAdv = {};
  for (const p of managedPublic?.partners || []) {
    if (p?.advertiserId != null && p.sectionId) {
      sectionByAdv[String(p.advertiserId)] = String(p.sectionId);
    }
  }
  for (const p of policy?.partners || []) {
    const id = String(p?.advertiserId || "");
    if (!id || sectionByAdv[id]) continue;
    if (p.sectionId) sectionByAdv[id] = String(p.sectionId);
  }
  for (const [id, sec] of Object.entries(normalizeSectionMap(sectionMap))) {
    if (!sectionByAdv[id]) sectionByAdv[id] = sec;
  }
  // Fill gaps from published main buttons (never override an existing mapping).
  for (const [id, sec] of Object.entries(sectionIdsFromMainButtons(mainButtons))) {
    if (!sectionByAdv[id]) sectionByAdv[id] = sec;
  }
  return sectionByAdv;
}

function isCouponLink(link) {
  const code = String(link?.couponCode || "").trim();
  if (code) return true;
  const t = String(link?.promotionType || "").toLowerCase();
  return /coupon/.test(t);
}

/**
 * Cross-category offer mapping: partner main button stays in one section,
 * but individual offers/products may map to additional relevant sections
 * when title/description evidence is strong. Never invents categories.
 */
export const OFFER_CROSS_CATEGORY_RULES = [
  { sectionKey: "aff-boty", re: /\b(bot[ay]|tenisk|obuv|shoes?|sneakers?|boots?)\b/i },
  {
    sectionKey: "aff-sportovni-obleceni",
    re: /\b(sportovn[ií]\s+oble[cč]|running\s+jacket|sport\s*(wear|apparel)|leggins|mikina\s+sport)\b/i,
  },
  {
    sectionKey: "aff-sport-outdoor",
    re: /\b(stan|turistik|outdoor|camping|trekking|hiking|batoh\s+turist)\b/i,
  },
  { sectionKey: "aff-moda", re: /\b(m[oó]da|fashion|oble[cč]en[ií]|apparel|dress|sukn[eě])\b/i },
  { sectionKey: "aff-kosmetika", re: /\b(kosmetik|makeup|parf[eé]m|skin\s*care|kr[eé]m)\b/i },
  { sectionKey: "aff-elektro", re: /\b(notebook|laptop|televize|sluch[aá]tk|elektro)\b/i },
  { sectionKey: "aff-mobily", re: /\b(mobil|smartphone|iphone|android\s*phone)\b/i },
  { sectionKey: "aff-sperky-hodinky", re: /\b(hodink|watch(es)?|smartwatch|sperk|jewellery|jewelry)\b/i },
  { sectionKey: "aff-dum-zahrada", re: /\b(zahrad|garden|seka[cč]ka|gril)\b/i },
  { sectionKey: "aff-nabytek", re: /\b(n[aá]bytek|sofa|matrace|sk[rř][ií][nň])\b/i },
  {
    sectionKey: "aff-jidlo",
    re: /\b(potravin|jidlo|gourmet|doplnky?\s+stravy|food\s*(box|delivery|market|shop)|potravinov)\b/i,
  },
  { sectionKey: "aff-deti-hracky", re: /\b(d[eě]tsk|hra[cč]k|toy|kids?\b|baby)\b/i },
  {
    sectionKey: "aff-cestovni-kancelare",
    re: /\b(z[aá]jezd|dovolen[aá]|package\s*tour|cestovn[ií]\s+kancel[aá][rř])\b/i,
  },
  { sectionKey: "aff-letenky", re: /\b(letenk|flight|airline|leteck)\b/i },
  { sectionKey: "aff-ubytovani-hotely", re: /\b(hotel|ubytov[aá]n|accommodation|booking\.com)\b/i },
];

export const EMPTY_NAV_SECTION_KEYS = Object.freeze([
  "aff-letenky-letecka-doprava",
  "aff-cestovni-pojisteni",
  "aff-finance",
  "aff-energie-uspor",
  "aff-tv-streamovani",
  "aff-realitni-kancelare",
  "aff-reality-nemovitosti",
]);

export function ensureEmptyNavigationSections(bySection) {
  for (const sectionKey of EMPTY_NAV_SECTION_KEYS) {
    if (bySection.has(sectionKey)) continue;
    bySection.set(sectionKey, {
      sectionKey,
      partnerSlug: null,
      partnerName: null,
      advertiserId: null,
      coupons: [],
      actions: [],
      products: [],
      seenOfferIds: new Set(),
      seenProductKeys: new Set(),
    });
  }
}

/**
 * Keep empty navigation shells on a finished offers doc after LKG/growth.
 * Does not invent products, coupons, or actions.
 */
export function ensureEmptyNavigationSectionsOnDoc(doc) {
  if (!doc || typeof doc !== "object") return doc;
  const sections = Array.isArray(doc.sections) ? doc.sections : [];
  const have = new Set(
    sections.map((s) => (s && s.sectionKey != null ? String(s.sectionKey) : "")).filter(Boolean)
  );
  const next = sections.slice();
  let added = 0;
  for (const sectionKey of EMPTY_NAV_SECTION_KEYS) {
    if (have.has(sectionKey)) continue;
    next.push({
      sectionKey,
      partnerSlug: null,
      partnerName: null,
      advertiserId: null,
      coupons: [],
      actions: [],
      products: [],
    });
    have.add(sectionKey);
    added += 1;
  }
  if (!added) return doc;
  doc.sections = next;
  return doc;
}

export function resolveOfferSectionKeys({ primarySection, text, allowCrossCategory = true } = {}) {
  const keys = [];
  const add = (k) => {
    if (!k || !String(k).startsWith("aff-")) return;
    if (!keys.includes(k)) keys.push(k);
  };
  add(primarySection || null);
  if (!allowCrossCategory) return keys;
  const blob = String(text || "");
  if (!blob.trim()) return keys;
  for (const rule of OFFER_CROSS_CATEGORY_RULES) {
    if (rule.re.test(blob)) add(rule.sectionKey);
  }
  return keys;
}

/**
 * Keep the published main-button section in the placement set even when
 * managed-public/policy mapped the advertiser elsewhere. Does not invent
 * sections: only adds an already-published aff-* main-button id.
 */
export function withMainButtonSection(sectionKeys, advertiserId, mainButtonSectionByAdv = {}) {
  const keys = Array.isArray(sectionKeys) ? sectionKeys.filter(Boolean) : [];
  const mainSec = String(mainButtonSectionByAdv?.[String(advertiserId || "")] || "").trim();
  if (!mainSec.startsWith("aff-")) return keys;
  if (keys.includes(mainSec)) return keys;
  return keys.concat([mainSec]);
}

export function offerEvidenceText(linkOrProduct = {}) {
  return [
    linkOrProduct.linkName,
    linkOrProduct.title,
    linkOrProduct.description,
    linkOrProduct.conditionsSummary,
    linkOrProduct.category,
    linkOrProduct.advertiserName,
    linkOrProduct.partnerName,
  ]
    .filter(Boolean)
    .join(" | ");
}

function toPublicOfferCard(card, clock = {}) {
  if (!card || card.state !== PUB_STATE.PUBLICATION_READY || card.publicationReady !== true) {
    return null;
  }
  const affiliateOk = isCjTrackingUrl(card.affiliateUrl);
  if (!affiliateOk) return null;
  const kind = card.kind === "coupon" ? "coupon" : "action";
  if (kind === "coupon" && !String(card.couponCode || "").trim()) return null;
  const offerLoadedAt =
    typeof clock.offerFetchedAt === "string" && Number.isFinite(Date.parse(clock.offerFetchedAt))
      ? new Date(Date.parse(clock.offerFetchedAt)).toISOString()
      : null;
  const batchFetchedAt =
    typeof clock.batchFetchedAt === "string" && Number.isFinite(Date.parse(clock.batchFetchedAt))
      ? new Date(Date.parse(clock.batchFetchedAt)).toISOString()
      : null;
  const sourceUpdatedAt = card.sourceUpdatedAt ? String(card.sourceUpdatedAt) : null;
  return {
    kind,
    offerId: card.offerId || null,
    partnerName: card.partnerName || null,
    partnerSlug: null,
    advertiserId: card.advertiserId || null,
    sectionKey: card.sectionId || null,
    partnerLogoUrl: null,
    title: card.title || null,
    couponCode: kind === "coupon" ? String(card.couponCode).trim() : null,
    conditionsSummary: card.conditionsSummary || null,
    validFrom: card.validFrom || null,
    validTo: card.validTo || null,
    targetedCountries: card.targetedCountries || null,
    affiliateUrl: card.affiliateUrl,
    publicationReady: true,
    publishable: true,
    blockers: [],
    sourceSystem: "cj_link_search_staging",
    fixtureOnly: false,
    sourceBatchFetchedAt: batchFetchedAt,
    offerLoadedAt,
    fetchedAt: offerLoadedAt,
    lastCheckedAt: card.lastCheckedAt || null,
    lastSuccessfulVerificationAt: card.lastSuccessfulVerificationAt || null,
    lastFailedAttemptAt: card.lastFailedAttemptAt || null,
    sourceUpdatedAt,
    nextCheckAt: card.nextCheckAt || null,
  };
}

function isPositiveSalePrice(raw) {
  if (raw == null || raw === "") return false;
  const n = typeof raw === "number" ? raw : Number(String(raw).replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) && n > 0;
}

/**
 * Feed language by adId. Never uses advertiserCountry as a product country.
 */
export function feedLanguageIndex(feeds) {
  const map = new Map();
  for (const f of feeds || []) {
    const id = f && f.adId != null ? String(f.adId).trim() : "";
    const lang = explicitFeedLanguage(f && f.language);
    if (id && lang && !map.has(id)) map.set(id, lang);
  }
  return map;
}

/**
 * Prefer an explicit product language; else one feed language when feedId is known.
 * Currency and advertiserCountry never become a language or country here.
 * Absent values stay null with an explicit status/reason (GATE-15 honesty).
 */
export function resolveProductLocaleFields(mappedOrRow = {}, feedLangByAdId = null) {
  const feedId =
    mappedOrRow.feedId != null && String(mappedOrRow.feedId).trim() !== ""
      ? String(mappedOrRow.feedId)
      : null;
  const fromProduct = explicitMappedLanguage(mappedOrRow.language);
  const fromFeed =
    !fromProduct && feedId && feedLangByAdId ? feedLangByAdId.get(feedId) || null : null;
  const language = fromProduct || fromFeed || null;
  const country = explicitMappedCountry(mappedOrRow.country);
  let languageStatus = "PROVIDED";
  let languageAbsentReason = null;
  if (!language) {
    languageStatus = "NOT_PROVIDED";
    if (!feedId) languageAbsentReason = "NO_FEED_ID_FOR_LOCALE_LOOKUP";
    else if (!feedLangByAdId || !feedLangByAdId.has(feedId))
      languageAbsentReason = "FEED_LANGUAGE_NOT_IN_INVENTORY";
    else languageAbsentReason = "FEED_LANGUAGE_EMPTY";
  }
  let countryStatus = "PROVIDED";
  let countryAbsentReason = null;
  if (!country) {
    countryStatus = "UNKNOWN";
    countryAbsentReason = "CJ_SHOPPING_PRODUCTS_OMITS_COUNTRY";
  }
  return {
    language,
    country,
    languageStatus,
    languageAbsentReason,
    countryStatus,
    countryAbsentReason,
  };
}

/**
 * A query scoped to exactly one feed id can carry that id (and its inventory language).
 * Several ids, or none, do not identify one feed. Never invent a country.
 */
export function withScopedFeedLocale(mapped = {}, fetchAdIds = null, feedLangByAdId = null) {
  const ids = Array.isArray(fetchAdIds)
    ? fetchAdIds.map((id) => String(id ?? "").trim()).filter(Boolean)
    : [];
  const scopedFeedId = ids.length === 1 ? ids[0] : null;
  const feedId =
    mapped?.feedId != null && String(mapped.feedId).trim() !== ""
      ? String(mapped.feedId)
      : scopedFeedId;
  const locale = resolveProductLocaleFields(
    {
      ...mapped,
      feedId,
    },
    feedLangByAdId
  );
  return {
    feedId,
    feedIdStatus:
      feedId != null && String(feedId).trim() !== ""
        ? "PROVIDED"
        : mapped?.feedIdStatus || "NOT_PROVIDED",
    language: locale.language,
    country: locale.country,
    languageStatus: locale.languageStatus,
    languageAbsentReason: locale.languageAbsentReason,
    countryStatus: locale.countryStatus,
    countryAbsentReason: locale.countryAbsentReason,
  };
}

/**
 * Re-apply feed language onto public cards that already carry feedId.
 * Does not invent country; leaves explicit product language untouched.
 */
export function backfillPublicProductLocales(doc, feedLangByAdId = null) {
  if (!doc || !Array.isArray(doc.sections) || !feedLangByAdId || feedLangByAdId.size === 0) {
    return { filled: 0 };
  }
  let filled = 0;
  for (const sec of doc.sections) {
    for (const p of sec.products || []) {
      if (!p || typeof p !== "object") continue;
      if (explicitMappedLanguage(p.language)) continue;
      const feedId = p.feedId != null && String(p.feedId).trim() !== "" ? String(p.feedId) : null;
      if (!feedId) continue;
      const lang = feedLangByAdId.get(feedId) || null;
      if (!lang) continue;
      p.language = lang;
      p.languageStatus = "PROVIDED";
      p.languageAbsentReason = null;
      filled += 1;
    }
  }
  return { filled };
}

/**
 * Stamp language/country status on every public product row.
 * Never invents language or country values; only records PROVIDED/UNKNOWN reasons.
 */
export function ensurePublicProductLocaleStatus(doc, feedLangByAdId = null) {
  if (!doc || !Array.isArray(doc.sections)) return { stamped: 0, languageFilled: 0 };
  let stamped = 0;
  let languageFilled = 0;
  for (const sec of doc.sections) {
    for (const p of sec.products || []) {
      if (!p || typeof p !== "object") continue;
      const beforeLang = explicitMappedLanguage(p.language);
      const locale = resolveProductLocaleFields(p, feedLangByAdId);
      if (!beforeLang && locale.language) {
        p.language = locale.language;
        languageFilled += 1;
      }
      p.languageStatus = locale.languageStatus;
      p.languageAbsentReason = locale.languageAbsentReason;
      if (p.country == null || String(p.country).trim() === "") {
        p.country = locale.country;
      }
      p.countryStatus = locale.countryStatus;
      p.countryAbsentReason = locale.countryAbsentReason;
      stamped += 1;
    }
  }
  return { stamped, languageFilled };
}

export function toPublicProductCard(p, sectionKey, feedLangByAdId = null) {
  if (!p || p.publicationReady !== true) return null;
  if (!isCjTrackingUrl(p.affiliateUrl)) return null;
  if (!p.imageUrl || !/^https:\/\//i.test(String(p.imageUrl))) return null;
  if (p.currentPrice == null || !p.currency) return null;
  // Never publish zero/negative as a confirmed sale price (Phase 3Y).
  if (!isPositiveSalePrice(p.currentPrice)) return null;
  const titleN = normalizeCjProductText(p.title || null);
  const descN = normalizeCjProductText(p.description || null);
  const locale = resolveProductLocaleFields(p, feedLangByAdId);
  return {
    productId: p.productId || null,
    productVariant: p.productVariant || null,
    brand: p.brand || null,
    title: titleN.text,
    description: descN.text,
    imageUrl: p.imageUrl,
    currentPrice: p.currentPrice,
    originalPrice: p.originalPrice ?? null,
    currency: p.currency,
    language: locale.language,
    languageStatus: locale.languageStatus,
    languageAbsentReason: locale.languageAbsentReason,
    country: locale.country,
    countryStatus: locale.countryStatus,
    countryAbsentReason: locale.countryAbsentReason,
    discountLabel: null,
    savingsLabel: null,
    validTo: p.validTo || null,
    affiliateUrl: p.affiliateUrl,
    ctaLabel: "Zobrazit výrobek",
    advertiserId: p.advertiserId || null,
    feedId: p.feedId != null ? p.feedId : null,
    feedIdStatus: p.feedIdStatus || (p.feedId != null ? "PROVIDED" : "NOT_PROVIDED"),
    sectionKey: sectionKey || null,
    partnerName: p.partnerName || null,
    sourceUpdatedAt: p.sourceUpdatedAt || null,
    sourceUpdatedAtStatus: p.sourceUpdatedAtStatus || SOURCE_UPDATED_AT_STATUS.NOT_PROVIDED,
    fetchedAt: p.fetchedAt || null,
    lastCheckedAt: p.lastCheckedAt || null,
    lastSuccessfulRefreshAt: p.lastSuccessfulRefreshAt || null,
    lastRefreshAttemptAt: p.lastRefreshAttemptAt || null,
    refreshResult: p.refreshResult || null,
    refreshReason: p.refreshReason || null,
    freshnessStatus: p.freshnessStatus || FRESHNESS_STATUS.UNVERIFIED,
    freshnessReason: p.freshnessReason || null,
    publicationReady: true,
    publishable: true,
    blockers: [],
    sourceSystem: "cj_shopping_products_graphql",
    fixtureOnly: false,
  };
}

/**
 * Union published product cards from primary + secondary docs.
 * A non-empty variant stays in the key. Primary fields win on collision.
 * Used so refresh covers LIVE LKG keys before LKG merge.
 */
function refreshUnionProductKey(product) {
  const base = String(product?.advertiserId || "") + "|" + String(product?.productId || "");
  const variant = String(product?.productVariant || "").trim();
  return variant ? base + "|" + variant : base;
}

export function unionPublishedSectionsForRefresh(primary, secondary) {
  const byKey = new Map();
  const sectionMeta = new Map();
  const ingest = (doc, preferExisting) => {
    for (const sec of doc?.sections || []) {
      const sk = String(sec?.sectionKey || "aff-ostatni");
      if (!sectionMeta.has(sk)) {
        sectionMeta.set(sk, {
          sectionKey: sk,
          partnerSlug: sec?.partnerSlug || null,
          partnerName: sec?.partnerName || null,
          advertiserId: sec?.advertiserId || null,
          coupons: Array.isArray(sec?.coupons) ? sec.coupons : [],
          actions: Array.isArray(sec?.actions) ? sec.actions : [],
        });
      }
      for (const p of sec?.products || []) {
        const key = refreshUnionProductKey(p);
        if (key === "|") continue;
        if (preferExisting && byKey.has(key)) continue;
        byKey.set(key, { ...p, _sectionKey: sk });
      }
    }
  };
  // Secondary first, then primary overwrites (primary = current build).
  ingest(secondary, false);
  ingest(primary, false);
  const sectionProducts = new Map();
  for (const [key, p] of byKey.entries()) {
    const sk = p._sectionKey || "aff-ostatni";
    if (!sectionProducts.has(sk)) sectionProducts.set(sk, []);
    const { _sectionKey, ...rest } = p;
    sectionProducts.get(sk).push(rest);
    void key;
    void _sectionKey;
  }
  const sections = [];
  for (const [sk, meta] of sectionMeta.entries()) {
    sections.push({
      ...meta,
      products: sectionProducts.get(sk) || [],
    });
  }
  for (const [sk, products] of sectionProducts.entries()) {
    if (sectionMeta.has(sk)) continue;
    sections.push({
      sectionKey: sk,
      partnerSlug: null,
      partnerName: null,
      advertiserId: products[0]?.advertiserId || null,
      coupons: [],
      actions: [],
      products,
    });
  }
  return {
    liveEnabled: primary?.liveEnabled === true || secondary?.liveEnabled === true,
    sections,
    stats: {
      unionKeys: byKey.size,
      primaryKeys: collectPublishedProductKeys(primary).length,
      secondaryKeys: collectPublishedProductKeys(secondary).length,
    },
  };
}

/**
 * Published coverage identity. A non-empty variant stays in the key.
 * A short sourceIdentity does not hide that variant.
 */
export function publishedCoverageKey(row) {
  const base = String(row?.advertiserId || "") + "|" + String(row?.productId || "");
  const variant = String(row?.productVariant || "").trim();
  const full = variant ? base + "|" + variant : base;
  const explicit = String(row?.sourceIdentity || "").trim();
  if (!explicit) return full;
  if (!variant) return explicit;
  if (explicit === full || explicit.endsWith("|" + variant)) return explicit;
  return full;
}

/**
 * V37: prefer documented shoppingProducts(productIds) for published keys.
 * Scan-window remains fallback when productIds mode is disabled or fails closed per advertiser.
 * Window/productIds miss ≠ product deleted. Never invents sourceUpdatedAt.
 */
export async function refreshPublishedProductsFromCj(opts = {}) {
  const env = opts.env || process.env;
  const prevPublic = opts.prevPublic || null;
  const websitePid = String(opts.websitePid || WEBSITE_PID);
  const pat = env.IU_CJ_PAT || env.CJ_API_PAT || env.CJ_PERSONAL_ACCESS_TOKEN || "";
  const publisherCid = String(env.IU_CJ_PUBLISHER_CID || "").trim();
  const keys = collectPublishedProductKeys(prevPublic);
  const refreshCpPath =
    opts.refreshCheckpointPath ||
    (env.IU_CJ_REFRESH_CHECKPOINT_PATH
      ? String(env.IU_CJ_REFRESH_CHECKPOINT_PATH)
      : path.join(ROOT, "projects", "data", "iu-affiliate-cj-refresh-coverage-v35.json"));
  let refreshCheckpoint =
    opts.refreshCheckpoint ||
    (fs.existsSync(refreshCpPath) ? loadRefreshCheckpoint(readJson(refreshCpPath, null)) : emptyRefreshCheckpointDoc());
  const preferProductIds =
    opts.preferProductIds !== false && String(env.IU_CJ_OFFERS_REFRESH_PRODUCT_IDS || "1") !== "0";
  const meta = {
    keysIn: keys.length,
    advertisers: 0,
    matched: 0,
    priceChanged: 0,
    availabilityChanged: 0,
    notFoundThisPass: 0,
    notInScanWindow: 0,
    notAttempted: 0,
    errors: 0,
    apiRequests: 0,
    skippedNoCredentials: false,
    refreshMode: preferProductIds ? REFRESH_MODE.PRODUCT_IDS : REFRESH_MODE.SCAN_WINDOW,
    refreshCheckpointPath: refreshCpPath,
    note: preferProductIds
      ? "V37: documented shoppingProducts(productIds) targeted refresh; miss ≠ deleted; does not advance discovery checkpoints."
      : "V35: continueable partner scan windows for published productIds; NOT_IN_SCAN_WINDOW ≠ deleted; does not advance discovery checkpoints.",
  };
  const prevByKey = new Map();
  for (const sec of prevPublic?.sections || []) {
    for (const p of sec.products || []) {
      const k = String(p.advertiserId || "") + "|" + String(p.productId || "");
      if (k !== "|") prevByKey.set(k, p);
    }
  }
  // Fairness: among equal age cohorts, prefer partners with oldest lastScanAt (avoid starving large catalogs).
  // Preserve LKG debt priority from orderAdvertisersForRefresh (MISSING_REFRESH reconnect).
  const ordered = orderAdvertisersForRefresh(keys, prevByKey).map((g) => {
    const cp = refreshCheckpoint.partners?.[g.advertiserId];
    const lastScanMs = cp?.lastScanAt ? Date.parse(cp.lastScanAt) : 0;
    return { ...g, lastScanMs: Number.isFinite(lastScanMs) ? lastScanMs : 0 };
  });
  ordered.sort((a, b) => {
    if ((a.lkgDebt > 0) !== (b.lkgDebt > 0)) return a.lkgDebt > 0 ? -1 : 1;
    if (a.lkgDebtRatio !== b.lkgDebtRatio) return b.lkgDebtRatio - a.lkgDebtRatio;
    if (a.anyRefresh !== b.anyRefresh) return a.anyRefresh ? 1 : -1;
    if (a.oldestMs !== b.oldestMs) return a.oldestMs - b.oldestMs;
    if (a.lastScanMs !== b.lastScanMs) return a.lastScanMs - b.lastScanMs;
    return String(a.advertiserId).localeCompare(String(b.advertiserId));
  });
  const dueItems = [];
  for (const row of prevByKey.values()) {
    dueItems.push({
      kind: "product",
      advertiserId: row.advertiserId,
      itemId: row.productId,
      nextCheckAt: row.nextCheckAt || null,
      validTo: row.validTo || null,
      priceChanged: row.priceChangeClassification === "PRICE_CHANGED",
      availabilityChanged: row.availabilityChangeSource === "cj_product_refresh" && row.previousAvailability != null,
      lastSuccessfulVerificationAt: row.lastSuccessfulVerificationAt || row.lastVerifiedAt || null,
    });
  }
  for (const sec of prevPublic?.sections || []) {
    for (const offer of [...(sec.coupons || []), ...(sec.actions || [])]) {
      dueItems.push({
        kind: offer.kind === "coupon" ? "coupon" : "action",
        advertiserId: offer.advertiserId,
        itemId: offer.offerId,
        nextCheckAt: offer.nextCheckAt || null,
        validTo: offer.validTo || null,
        lastSuccessfulVerificationAt: offer.lastSuccessfulVerificationAt || null,
      });
    }
  }
  const freshnessPlan = planCatalogFreshnessBatch(dueItems, {
    nowMs: Date.now(),
    limit: Math.max(1, dueItems.length || 1),
    maxPerPartner: Math.max(1, dueItems.length || 1),
  });
  meta.freshnessDue = freshnessPlan.due;
  meta.freshnessUnique = freshnessPlan.unique;
  meta.advertisers = ordered.length;
  const refreshedByKey = new Map();
  const matchedKeys = new Set();
  const scannedAdvertisers = new Set();
  const errorAdvertisers = new Set();
  // V51.8-perf: honor CJ documented page size (default 1000, max 10000). Do not hard-cap at 100.
  const pageSize = clampProductSearchLimit(opts.pageSize != null ? opts.pageSize : 1000, 1000);
  const maxPages = Math.min(20, Number(opts.maxPages) || 5);
  meta.pageSize = pageSize;
  meta.maxPages = maxPages;
  if (!pat || !publisherCid || keys.length === 0) {
    meta.skippedNoCredentials = !pat || !publisherCid;
    const ledger = buildRefreshCoverageLedger({
      keys,
      matchedKeys,
      scannedAdvertisers,
      errorAdvertisers,
      prevByKey,
      nowIso: new Date().toISOString(),
      refreshMode: meta.refreshMode,
    });
    meta.coverage = summarizeCoverageFromLedger(ledger);
    meta.coverageLedger = ledger;
    meta.capacity = estimateFullCoverageHours({
      mode: meta.refreshMode,
      advertisers: ordered.length || meta.advertisers,
      publishedProducts: keys.length,
      refreshPageSize: pageSize,
      refreshMaxPages: maxPages,
    });
    return { refreshedByKey, meta, refreshCheckpoint, coverageLedger: ledger };
  }
  const gqlEnv = { pat, publisherCid, websitePid };
  const nowIso = new Date().toISOString();
  const scanSamples = [];
  let usedProductIdsMode = preferProductIds;
  let productIdsFallbackCount = 0;
  const refreshConcurrency = Math.max(
    1,
    Math.min(
      6,
      Number(
        opts.refreshConcurrency != null
          ? opts.refreshConcurrency
          : env.IU_CJ_OFFERS_REFRESH_CONCURRENCY != null &&
              String(env.IU_CJ_OFFERS_REFRESH_CONCURRENCY).trim() !== ""
            ? env.IU_CJ_OFFERS_REFRESH_CONCURRENCY
            : 3
      ) || 3
    )
  );
  meta.refreshConcurrency = refreshConcurrency;

  // Phase 1: bounded-parallel CJ fetches (no shared mutation).
  const fetchRows = await mapPool(ordered, refreshConcurrency, async (group) => {
    const advertiserId = group.advertiserId;
    const want = new Map(group.keys.map((k) => [k.productId, k]));
    const wantIds = [...want.keys()];
    const prevCp = refreshCheckpoint.partners?.[advertiserId] || null;
    const resumeOffset =
      prevCp?.resumeOffset != null && Number.isFinite(Number(prevCp.resumeOffset))
        ? Math.max(CJ_PRODUCT_SEARCH_OFFSET_FIRST, Number(prevCp.resumeOffset))
        : CJ_PRODUCT_SEARCH_OFFSET_FIRST;
    const row = {
      advertiserId,
      want,
      wantIds,
      prevCp,
      resumeOffset,
      fetched: null,
      modeUsed: REFRESH_MODE.SCAN_WINDOW,
      productIdsFallback: false,
      apiRequests: 0,
      throwError: null,
    };
    try {
      let fetched = null;
      let modeUsed = REFRESH_MODE.SCAN_WINDOW;
      if (preferProductIds) {
        fetched = await fetchShoppingProductsByProductIds(gqlEnv, advertiserId, wantIds, {
          batchSize: Math.min(100, Math.max(wantIds.length, 1)),
        });
        row.apiRequests += (fetched.pageLog || []).length || 1;
        if (fetched.ok) {
          modeUsed = REFRESH_MODE.PRODUCT_IDS;
        } else {
          row.productIdsFallback = true;
          fetched = await fetchAllShoppingProductsForPartner(gqlEnv, advertiserId, {
            pageSize,
            maxPages,
            stopAfterCount: pageSize * maxPages,
            resumeOffset,
          });
          row.apiRequests += Math.max(1, Number(fetched.pages) || 1);
          modeUsed = REFRESH_MODE.SCAN_WINDOW;
        }
      } else {
        fetched = await fetchAllShoppingProductsForPartner(gqlEnv, advertiserId, {
          pageSize,
          maxPages,
          stopAfterCount: pageSize * maxPages,
          resumeOffset,
        });
        row.apiRequests += Math.max(1, Number(fetched.pages) || 1);
      }
      row.fetched = fetched;
      row.modeUsed = modeUsed;
    } catch (e) {
      row.throwError = e;
    }
    return row;
  });

  // Phase 2: sequential merge into maps/checkpoints (deterministic, race-free).
  for (const row of fetchRows) {
    const {
      advertiserId,
      want,
      wantIds,
      prevCp,
      resumeOffset,
      fetched,
      modeUsed,
      productIdsFallback,
      apiRequests,
      throwError,
    } = row;
    scannedAdvertisers.add(advertiserId);
    meta.apiRequests += apiRequests || 0;
    if (productIdsFallback) {
      productIdsFallbackCount += 1;
      usedProductIdsMode = false;
    }
    if (throwError) {
      meta.errors += 1;
      errorAdvertisers.add(advertiserId);
      continue;
    }
    try {
      if (!fetched.ok && !(fetched.resultList || []).length) {
        meta.errors += 1;
        errorAdvertisers.add(advertiserId);
        refreshCheckpoint.partners[advertiserId] = {
          ...advanceRefreshPartnerCheckpoint(prevCp, {
            advertiserId,
            startedOffset: resumeOffset,
            fetchedCount: 0,
            totalCount: null,
            matched: 0,
            notInWindow: want.size,
            pageSize,
            maxPages,
            at: nowIso,
          }),
          refreshMode: modeUsed,
          lastError: fetched.kind || fetched.error || "refresh_failed",
        };
        continue;
      }
      const found = new Set();
      for (const item of fetched.resultList || []) {
        const mapped = mapGraphqlProductRow(item, websitePid, {});
        if (!mapped.productId || !want.has(mapped.productId)) continue;
        found.add(mapped.productId);
        const key = advertiserId + "|" + mapped.productId;
        matchedKeys.add(key);
        const click = mapped.affiliateClickUrl;
        const trusted = isCjTrackingUrl(click);
        const refreshLocale = resolveProductLocaleFields(mapped);
        refreshedByKey.set(
          key,
          stampProductFetchClocks(
            {
              productId: mapped.productId,
              advertiserId,
              feedId: mapped.feedId,
              feedIdStatus: mapped.feedIdStatus,
              currentPrice: mapped.price != null ? Number(mapped.price) || mapped.price : null,
              originalPrice: null,
              currency: mapped.currency,
              language: refreshLocale.language,
              country: refreshLocale.country,
              availability: mapped.availability,
              imageUrl: mapped.imageUrl,
              affiliateUrl: trusted ? click : null,
              refreshResult: REFRESH_RESULT.SUCCESSFULLY_REFRESHED,
              refreshReason:
                modeUsed === REFRESH_MODE.PRODUCT_IDS
                  ? "productId_matched_by_productIds_query"
                  : "productId_matched_in_scan_window",
            },
            nowIso,
            { sourceUpdatedAt: null, sourceUpdatedAtStatus: SOURCE_UPDATED_AT_STATUS.NOT_PROVIDED }
          )
        );
        meta.matched += 1;
      }
      let notInWindow = 0;
      for (const pid of want.keys()) {
        if (!found.has(pid)) {
          notInWindow += 1;
          meta.notInScanWindow += 1;
          meta.notFoundThisPass += 1;
        }
      }
      const advanced = advanceRefreshPartnerCheckpoint(prevCp, {
        advertiserId,
        startedOffset: resumeOffset,
        fetchedCount: (fetched.resultList || []).length,
        totalCount: fetched.totalCount,
        matched: found.size,
        notInWindow,
        pageSize,
        maxPages,
        at: nowIso,
      });
      refreshCheckpoint.partners[advertiserId] = {
        ...advanced,
        refreshMode: modeUsed,
        lastWant: want.size,
        lastMatched: found.size,
        lastNotInWindow: notInWindow,
      };
      if (scanSamples.length < 16) {
        scanSamples.push({
          advertiserId,
          mode: modeUsed,
          startedOffset: modeUsed === REFRESH_MODE.SCAN_WINDOW ? resumeOffset : null,
          nextOffset: advanced.resumeOffset,
          fetched: (fetched.resultList || []).length,
          totalCount: fetched.totalCount ?? null,
          matched: found.size,
          want: want.size,
          wrapped: advanced.wrapped === true,
          requestedIds: modeUsed === REFRESH_MODE.PRODUCT_IDS ? wantIds.length : null,
        });
      }
    } catch {
      meta.errors += 1;
      errorAdvertisers.add(advertiserId);
    }
  }

  meta.refreshMode =
    usedProductIdsMode && productIdsFallbackCount === 0
      ? REFRESH_MODE.PRODUCT_IDS
      : productIdsFallbackCount > 0 && preferProductIds
        ? "productIds_with_scan_fallback"
        : meta.refreshMode;
  meta.productIdsFallbackCount = productIdsFallbackCount;

  const ledgerMode = String(meta.refreshMode).startsWith("productIds")
    ? REFRESH_MODE.PRODUCT_IDS
    : REFRESH_MODE.SCAN_WINDOW;
  const ledger = buildRefreshCoverageLedger({
    keys,
    matchedKeys,
    scannedAdvertisers,
    errorAdvertisers,
    prevByKey,
    nowIso,
    refreshMode: ledgerMode,
  });
  meta.coverage = summarizeCoverageFromLedger(ledger);
  meta.coverageLedger = { ...ledger, rows: undefined, rowCount: ledger.rows.length };
  meta.capacity = estimateFullCoverageHours({
    mode: ledgerMode,
    advertisers: ordered.length,
    publishedProducts: keys.length,
    refreshPageSize: pageSize,
    refreshMaxPages: maxPages,
    maxPartnerCatalogDepth: 5000,
  });
  meta.scanSamples = scanSamples;
  meta.notAttempted = meta.coverage.notAttempted;

  refreshCheckpoint.updatedAt = nowIso;
  refreshCheckpoint.cumulative = updateCumulativeCoverage(refreshCheckpoint.cumulative, {
    nowIso,
    runId: env.GITHUB_RUN_ID || opts.runId || null,
    refreshMode: meta.refreshMode,
    publishedKeys: keys.map((k) => publishedCoverageKey(k)),
    matchedKeys,
    apiRequests: meta.apiRequests,
    errors: meta.errors,
  });
  refreshCheckpoint.runs = [
    ...(refreshCheckpoint.runs || []).slice(-20),
    {
      at: nowIso,
      ...meta.coverage,
      pageSize,
      maxPages,
      refreshMode: meta.refreshMode,
      apiRequests: meta.apiRequests,
      productIdsFallbackCount,
      scanSamples,
      cumulativeCoveragePct: refreshCheckpoint.cumulative?.lastPass?.cumulativeCoveragePct ?? null,
    },
  ];
  try {
    fs.mkdirSync(path.dirname(refreshCpPath), { recursive: true });
    fs.writeFileSync(refreshCpPath, JSON.stringify(refreshCheckpoint, null, 2) + "\n", "utf8");
    meta.refreshCheckpointSaved = true;
  } catch (e) {
    meta.refreshCheckpointSaved = false;
    meta.refreshCheckpointSaveError = String(e?.message || e).slice(0, 120);
  }
  return { refreshedByKey, meta, refreshCheckpoint, coverageLedger: ledger };
}

function backfillIdentityKey(product) {
  const base = String(product?.advertiserId || "") + "|" + String(product?.productId || "");
  const variant = String(product?.productVariant || "").trim();
  if (!variant || base === "|") return base;
  return base + "|" + variant;
}

/**
 * When a fresh source row omits availability, retain the last known non-empty value
 * from previous LIVE (do not invent in_stock; do not wipe a known value to null).
 * Optional durableCatalog: carry recognized availability only when lastSourceMatchAt
 * is within maxAgeHours (mapping-loss repair; never invent stock from stale LKG).
 */
export function backfillAvailabilityFromPrevious(doc, prevPublic, opts = {}) {
  const prev = new Map();
  for (const sec of prevPublic?.sections || []) {
    for (const p of sec.products || []) {
      const key = backfillIdentityKey(p);
      if (!key || key === "|") continue;
      const a = p.availability;
      if (a == null || String(a).trim() === "") continue;
      if (!prev.has(key)) prev.set(key, { availability: a, source: "PREV_PUBLIC_NON_NULL" });
    }
  }
  const durable = opts.durableCatalog || null;
  const durableProducts =
    durable && typeof durable.products === "object" && durable.products
      ? durable.products
      : null;
  const maxAgeHours =
    opts.maxAgeHours != null && Number.isFinite(Number(opts.maxAgeHours))
      ? Math.max(0, Number(opts.maxAgeHours))
      : 24;
  const nowMs = Number(opts.nowMs) || Date.now();
  let durableCandidates = 0;
  if (durableProducts) {
    for (const [key, entry] of Object.entries(durableProducts)) {
      if (!entry || prev.has(key)) continue;
      const a = entry.availability;
      if (a == null || String(a).trim() === "") continue;
      const n = String(a).toLowerCase().replace(/[_-]+/g, " ");
      const negated =
        /(^|\b)(out of stock|outofstock|sold out|unavailable|nedostupn|not in stock|not available|není skladem|neni skladem)/.test(
          n
        );
      const recognized =
        !negated &&
        /(^|\b)(in stock|instock|available|skladem|preorder|pre order|backorder|back order)\b/.test(
          n
        );
      if (!recognized) continue;
      const ts = Date.parse(String(entry.lastSourceMatchAt || entry.lastSuccessfulRefreshAt || ""));
      if (!Number.isFinite(ts)) continue;
      const ageH = (nowMs - ts) / 3600000;
      if (ageH < 0 || ageH > maxAgeHours) continue;
      durableCandidates += 1;
      prev.set(key, { availability: a, source: "DURABLE_FRESH_RECOGNIZED" });
    }
  }
  let backfilled = 0;
  let backfilledFromDurable = 0;
  let inspected = 0;
  for (const sec of doc?.sections || []) {
    for (const p of sec.products || []) {
      if (!p) continue;
      inspected += 1;
      if (p.availability != null && String(p.availability).trim() !== "") continue;
      const key = backfillIdentityKey(p);
      const carry = prev.get(key);
      if (!carry) continue;
      p.availability = carry.availability;
      p.availabilityBackfillSource = carry.source;
      backfilled += 1;
      if (carry.source === "DURABLE_FRESH_RECOGNIZED") backfilledFromDurable += 1;
    }
  }
  return {
    inspected,
    backfilled,
    backfilledFromDurable,
    prevWithAvailability: prev.size,
    durableCandidates,
    maxAgeHours,
  };
}

/**
 * Apply refreshed fields onto built public document products.
 * coverageByKey (optional): honest per-product refreshResult from V35 ledger.
 */
export function applyPublishedRefreshToDoc(doc, refreshedByKey, nowIso, coverageByKey = null) {
  let priceChanged = 0;
  let availabilityChanged = 0;
  let merged = 0;
  let unchanged = 0;
  const sections = [];
  for (const sec of doc?.sections || []) {
    const products = [];
    for (const p of sec.products || []) {
      const key = String(p.advertiserId || "") + "|" + String(p.productId || "");
      const cov = coverageByKey?.get?.(key) || null;
      const ref = refreshedByKey?.get(key);
      if (!ref) {
        products.push({
          ...p,
          lastCheckedAt: p.lastCheckedAt || null,
          lastRefreshAttemptAt: cov?.lastRefreshAttemptAt || p.lastRefreshAttemptAt || null,
          refreshResult: cov?.refreshResult || REFRESH_RESULT.NOT_ATTEMPTED,
          refreshReason: cov?.refreshReason || "no_match_this_pass",
          freshnessStatus:
            p.freshnessStatus ||
            (cov?.refreshResult === REFRESH_RESULT.NOT_IN_SCAN_WINDOW
              ? FRESHNESS_STATUS.REFRESH_PENDING
              : FRESHNESS_STATUS.REFRESH_PENDING),
        });
        continue;
      }
      const out = mergeRefreshedProductIntoCard(p, ref, nowIso);
      if (out.priceChanged) priceChanged += 1;
      if (out.availChanged) availabilityChanged += 1;
      if (!out.changed) unchanged += 1;
      merged += 1;
      products.push({
        ...out.card,
        // Successful live refresh clears LKG carry/hold — product is no longer fallback-only.
        lkgCarried: false,
        lkgPublicHold: false,
        lkgHold: false,
        lastVerifiedAt: nowIso,
        lastRefreshAttemptAt: nowIso,
        refreshResult: REFRESH_RESULT.SUCCESSFULLY_REFRESHED,
        refreshReason: "productId_matched_in_scan_window",
      });
    }
    sections.push({ ...sec, products });
  }
  return {
    doc: { ...doc, sections },
    stats: { merged, priceChanged, availabilityChanged, unchanged },
  };
}

/**
 * Build offers-public document from staging links (+ optional product cards).
 */
export function sectionOfferSeenKey(pub) {
  const offerId = String(pub?.offerId || "").trim();
  if (!offerId) return "";
  const advertiserId = String(pub?.advertiserId || "").trim();
  return advertiserId ? advertiserId + "|" + offerId : offerId;
}

export function claimSectionOffer(seen, pub) {
  const key = sectionOfferSeenKey(pub);
  if (!key) return true;
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
}

export function crossCategoryPlacementKey(item) {
  const offerId = String(item?.offerId || "").trim();
  const productId = String(item?.productId || "").trim();
  const id = offerId || productId;
  if (!id) return "";
  const advertiserId = String(item?.advertiserId || "").trim();
  const variant = String(item?.productVariant || "").trim();
  const base = advertiserId ? advertiserId + "|" + id : id;
  if (offerId || !variant) return base;
  return base + "|" + variant;
}

export function buildOffersPublicFromStaging(opts = {}) {
  const staging = opts.staging || { advertisers: [], links: [], apiOutage: true };
  const sectionByAdv = opts.sectionByAdv || {};
  const mainButtonSectionByAdv = opts.mainButtonSectionByAdv || {};
  const websitePid = String(opts.websitePid || WEBSITE_PID);
  const refDate = opts.refDate || new Date();
  const productsIn = Array.isArray(opts.products) ? opts.products : [];
  const feedLangByAdId =
    opts.feedLangByAdId ||
    feedLanguageIndex(
      Array.isArray(opts.feedInventory?.feeds)
        ? opts.feedInventory.feeds
        : Array.isArray(opts.feedInventory)
          ? opts.feedInventory
          : []
    );
  const rejectReasons = {};
  const bump = (r) => {
    rejectReasons[r] = (rejectReasons[r] || 0) + 1;
  };

  if (staging.apiOutage === true) {
    const doc = emptyOffersDocument({
      updatedAt: new Date().toISOString(),
      sourceKind: "staging_api_outage",
      websitePid,
    });
    doc.ok = false;
    doc.reason = "API_OUTAGE_KEEP_LKG";
    doc.note = "Staging marked apiOutage — refuse offers write.";
    return { ok: false, doc, reason: "API_OUTAGE_KEEP_LKG", rejectReasons };
  }

  const links = Array.isArray(staging.links) ? staging.links : [];
  if (links.length === 0) {
    const doc = emptyOffersDocument({
      updatedAt: new Date().toISOString(),
      sourceKind: "staging_empty",
      websitePid,
    });
    doc.ok = false;
    doc.reason = "STAGING_EMPTY";
    return { ok: false, doc, reason: "STAGING_EMPTY", rejectReasons };
  }

  const seen = new Set();
  const bySection = new Map();
  function secBucket(sectionKey, advertiserId, partnerName) {
    if (!bySection.has(sectionKey)) {
      bySection.set(sectionKey, {
        sectionKey,
        partnerSlug: null,
        partnerName: partnerName || null,
        advertiserId: advertiserId || null,
        coupons: [],
        actions: [],
        products: [],
        seenOfferIds: new Set(),
        seenProductKeys: new Set(),
      });
    }
    return bySection.get(sectionKey);
  }

  for (const link of links) {
    const card = classifyOfferPublicationState(link, {
      refDate,
      websitePid,
      sectionByAdv,
      seenOfferIds: seen,
    });
    if (card.state !== PUB_STATE.PUBLICATION_READY) {
      for (const r of card.reasons || [card.state]) bump(r);
      continue;
    }
    // Coupons vs actions: classify kind; skip "other"
    if (card.kind !== "coupon" && card.kind !== "action") {
      bump("unsupported_kind");
      continue;
    }
    // Prefer coupon classification when staging has a code even if promotion-type was sale
    if (isCouponLink(link) && card.kind === "action" && String(link.couponCode || "").trim()) {
      card.kind = "coupon";
      card.couponCode = String(link.couponCode).trim();
    }
    const batchFetchedAt =
      typeof staging.fetchedAt === "string" && Number.isFinite(Date.parse(staging.fetchedAt))
        ? staging.fetchedAt
        : null;
    const offerFetchedAt = typeof link.fetchedAt === "string" ? link.fetchedAt : null;
    const pubBase = toPublicOfferCard(card, { batchFetchedAt, offerFetchedAt });
    if (!pubBase || !pubBase.sectionKey) {
      bump("public_card_rejected");
      continue;
    }
    const sectionKeys = withMainButtonSection(
      resolveOfferSectionKeys({
        primarySection: pubBase.sectionKey,
        text: offerEvidenceText(link) + " " + offerEvidenceText(card),
        allowCrossCategory: opts.allowCrossCategory !== false,
      }),
      pubBase.advertiserId,
      mainButtonSectionByAdv
    );
    let placed = 0;
    for (const sectionKey of sectionKeys) {
      const pub = { ...pubBase, sectionKey, sectionKeys };
      const sec = secBucket(sectionKey, pub.advertiserId, pub.partnerName);
      if (!claimSectionOffer(sec.seenOfferIds, pub)) {
        bump("duplicate_offer_id");
        continue;
      }
      if (pub.kind === "coupon") sec.coupons.push(pub);
      else sec.actions.push(pub);
      placed += 1;
    }
    if (!placed) bump("cross_category_unplaced");
  }

  for (const p of productsIn) {
    const primary =
      sectionByAdv[String(p.advertiserId || "")] || p.sectionKey || null;
    const sectionKeys = withMainButtonSection(
      resolveOfferSectionKeys({
        primarySection: primary,
        text: offerEvidenceText(p),
        allowCrossCategory: opts.allowCrossCategory !== false,
      }),
      p.advertiserId,
      mainButtonSectionByAdv
    );
    let placed = 0;
    for (const sectionKey of sectionKeys) {
      const pub = toPublicProductCard(p, sectionKey, feedLangByAdId);
      if (!pub || !pub.sectionKey) {
        bump("product_rejected");
        continue;
      }
      pub.sectionKeys = sectionKeys;
      const sec = secBucket(pub.sectionKey, pub.advertiserId, pub.partnerName);
      const key = String(pub.productId || "") + "|" + String(pub.productVariant || "");
      if (sec.seenProductKeys.has(key)) {
        bump("duplicate_product");
        continue;
      }
      sec.seenProductKeys.add(key);
      sec.products.push(pub);
      placed += 1;
    }
    if (!placed) bump("product_unplaced");
  }

  ensureEmptyNavigationSections(bySection);

  const sections = [];
  const offerIdSections = new Map();
  for (const sec of bySection.values()) {
    delete sec.seenOfferIds;
    delete sec.seenProductKeys;
    for (const item of [...sec.coupons, ...sec.actions, ...sec.products]) {
      const oid = crossCategoryPlacementKey(item);
      if (!oid) continue;
      if (!offerIdSections.has(oid)) offerIdSections.set(oid, new Set());
      offerIdSections.get(oid).add(sec.sectionKey);
    }
    sections.push(sec);
  }
  let crossCategoryOfferPlacements = 0;
  for (const set of offerIdSections.values()) {
    if (set.size > 1) crossCategoryOfferPlacements += 1;
  }
  const stats = computeHonestOffersStats(sections, { crossCategoryOfferPlacements });

  const doc = {
    schema: OFFERS_SCHEMA,
    version: 1,
    updatedAt: new Date().toISOString(),
    liveEnabled: false,
    sourceKind: "cj_staging_live_sync_v1",
    websitePid,
    sections,
    stats,
    rejectReasons,
    note: "Built from CJ staging; liveEnabled disarmed until both arm flags set. V46 stats.partners = unique advertisers.",
    ok: true,
  };

  return {
    ok: true,
    doc,
    reason: "built",
    rejectReasons,
    counts: doc.stats,
  };
}

/**
 * Fetch shoppingProducts for managed partners with documented CJ pagination.
 * V30: removes artificial Math.min(10) source cap. Uses offset/limit (≤10k) + page token.
 * partnerLimit 0 = all active partners.
 * Optional publishPerPartner is a presentation budget only (VALID_NOT_PUBLISHED), never a source cap.
 * Presentation “Zobrazit více” must not be confused with source fetch completeness.
 */
export async function sampleProductsForManagedPartners(opts = {}) {
  const env = opts.env || process.env;
  const pat =
    env.IU_CJ_PAT || env.CJ_API_PAT || env.CJ_PERSONAL_ACCESS_TOKEN || "";
  const publisherCid = String(env.IU_CJ_PUBLISHER_CID || "").trim();
  const websitePid = String(opts.websitePid || env.IU_CJ_WEBSITE_PID || WEBSITE_PID).trim();
  const partners = Array.isArray(opts.partners) ? opts.partners : [];
  const rawPartnerLimit = opts.partnerLimit != null
    ? Number(opts.partnerLimit)
    : env.IU_CJ_OFFERS_PRODUCT_PARTNER_LIMIT != null && String(env.IU_CJ_OFFERS_PRODUCT_PARTNER_LIMIT).trim() !== ""
      ? Number(env.IU_CJ_OFFERS_PRODUCT_PARTNER_LIMIT)
      : 0;
  // 0 = no partner cap (fetch all active managed partners).
  const partnerLimit = Number.isFinite(rawPartnerLimit) ? rawPartnerLimit : 0;
  const rawPageSize = opts.pageSize != null
    ? Number(opts.pageSize)
    : env.IU_CJ_OFFERS_PRODUCT_PAGE_SIZE != null && String(env.IU_CJ_OFFERS_PRODUCT_PAGE_SIZE).trim() !== ""
      ? Number(env.IU_CJ_OFFERS_PRODUCT_PAGE_SIZE)
      : opts.perPartner != null
        ? Number(opts.perPartner)
        : env.IU_CJ_OFFERS_PRODUCT_LIMIT != null && String(env.IU_CJ_OFFERS_PRODUCT_LIMIT).trim() !== ""
          ? Number(env.IU_CJ_OFFERS_PRODUCT_LIMIT)
          : CJ_PRODUCT_SEARCH_PAGE_SIZE_DEFAULT;
  const pageSize = Math.max(
    1,
    Math.min(
      CJ_PRODUCT_SEARCH_MAX_LIMIT,
      Number.isFinite(rawPageSize) && rawPageSize > 0 ? Math.floor(rawPageSize) : CJ_PRODUCT_SEARCH_PAGE_SIZE_DEFAULT
    )
  );
  const rawMaxPages = opts.maxPagesPerPartner != null
    ? Number(opts.maxPagesPerPartner)
    : env.IU_CJ_OFFERS_PRODUCT_MAX_PAGES != null && String(env.IU_CJ_OFFERS_PRODUCT_MAX_PAGES).trim() !== ""
      ? Number(env.IU_CJ_OFFERS_PRODUCT_MAX_PAGES)
      : 100;
  const maxPagesPerPartner = Math.max(1, Math.min(500, Number.isFinite(rawMaxPages) ? rawMaxPages : 100));
  // V51.8-c2: deepen incomplete/stoppedEarly partners beyond light refresh page budget when capacity allows.
  const rawDeepen =
    opts.deepenIncompleteMaxPages != null
      ? Number(opts.deepenIncompleteMaxPages)
      : env.IU_CJ_OFFERS_DEEPEN_INCOMPLETE_MAX_PAGES != null &&
          String(env.IU_CJ_OFFERS_DEEPEN_INCOMPLETE_MAX_PAGES).trim() !== ""
        ? Number(env.IU_CJ_OFFERS_DEEPEN_INCOMPLETE_MAX_PAGES)
        : Math.max(maxPagesPerPartner, Math.min(20, maxPagesPerPartner * 3));
  const deepenIncompleteMaxPages = Math.max(
    maxPagesPerPartner,
    Math.min(500, Number.isFinite(rawDeepen) ? Math.floor(rawDeepen) : maxPagesPerPartner)
  );
  // Cap how many partners receive deepen pages per run; remainder continues via checkpoint next slot.
  const rawDeepenBudget =
    opts.deepenPartnerBudget != null
      ? Number(opts.deepenPartnerBudget)
      : env.IU_CJ_OFFERS_DEEPEN_PARTNER_BUDGET != null &&
          String(env.IU_CJ_OFFERS_DEEPEN_PARTNER_BUDGET).trim() !== ""
        ? Number(env.IU_CJ_OFFERS_DEEPEN_PARTNER_BUDGET)
        : 32;
  const deepenPartnerBudget = Math.max(
    0,
    Math.min(500, Number.isFinite(rawDeepenBudget) ? Math.floor(rawDeepenBudget) : 32)
  );
  let deepenPartnersUsed = 0;
  const rawPublish = opts.publishPerPartner != null
    ? Number(opts.publishPerPartner)
    : env.IU_CJ_OFFERS_PRODUCT_PUBLISH_PER_PARTNER != null &&
        String(env.IU_CJ_OFFERS_PRODUCT_PUBLISH_PER_PARTNER).trim() !== ""
      ? Number(env.IU_CJ_OFFERS_PRODUCT_PUBLISH_PER_PARTNER)
      : 25;
  // Presentation/runtime budget (not API source cap). 0 = unlimited (unsafe for huge feeds in one JSON).
  const publishPerPartner = Number.isFinite(rawPublish) && rawPublish > 0 ? Math.floor(rawPublish) : 0;
  const keepFullSourceRows = opts.keepFullSourceRows === true || env.IU_CJ_OFFERS_KEEP_SOURCE_ROWS === "1";
  let inventoryFeeds = opts.inventoryFeeds === true || env.IU_CJ_OFFERS_INVENTORY_FEEDS === "1";
  let inventoryProgressive =
    !inventoryFeeds &&
    (opts.inventoryFeedsProgressive === true || env.IU_CJ_OFFERS_INVENTORY_FEEDS_PROGRESSIVE === "1");
  const progressiveLimitRaw =
    opts.inventoryProgressiveLimit != null
      ? Number(opts.inventoryProgressiveLimit)
      : env.IU_CJ_OFFERS_INVENTORY_PROGRESSIVE_LIMIT != null &&
          String(env.IU_CJ_OFFERS_INVENTORY_PROGRESSIVE_LIMIT).trim() !== ""
        ? Number(env.IU_CJ_OFFERS_INVENTORY_PROGRESSIVE_LIMIT)
        : 30;
  const progressiveLimit = Math.max(0, Math.min(500, Number.isFinite(progressiveLimitRaw) ? progressiveLimitRaw : 30));
  const feedInventoryPath =
    opts.feedInventoryPath ||
    (env.IU_CJ_FEED_INVENTORY_PATH
      ? String(env.IU_CJ_FEED_INVENTORY_PATH)
      : path.join(ROOT, "projects", "data", "iu-affiliate-cj-feed-inventory-v40.json"));
  const prevFeedInventory =
    opts.prevFeedInventory ||
    (fs.existsSync(feedInventoryPath) ? readJson(feedInventoryPath, null) : null);
  // V51.8-perf: when durable inventory already covers all active partners, do not re-scan all 195 on daily-full.
  // Still retries ERROR/INCOMPLETE via progressive selection (no partner drop).
  const inventoryReuseFresh =
    opts.inventoryReuseFresh === true || env.IU_CJ_OFFERS_INVENTORY_REUSE_FRESH === "1";
  let inventoryReusedFresh = false;
  if (inventoryFeeds && inventoryReuseFresh) {
    const reuseProbe = selectPartnersForProgressiveInventory(partners, prevFeedInventory, {
      limit: progressiveLimit,
      retryErrors: true,
    });
    if (
      Number(reuseProbe.needingInventory || 0) === 0 &&
      Number(reuseProbe.alreadyInventoried || 0) > 0
    ) {
      inventoryFeeds = false;
      inventoryProgressive = true;
      inventoryReusedFresh = true;
    }
  }
  const checkpointPath =
    opts.checkpointPath ||
    (env.IU_CJ_PRODUCT_FEED_CHECKPOINT_PATH
      ? String(env.IU_CJ_PRODUCT_FEED_CHECKPOINT_PATH)
      : path.join(ROOT, "projects", "data", "iu-affiliate-cj-product-feed-checkpoints-v31.json"));
  const persistCheckpoints =
    opts.skipCheckpointPersist === true
      ? false
      : opts.checkpointPath != null ||
        Boolean(env.IU_CJ_PRODUCT_FEED_CHECKPOINT_PATH) ||
        env.IU_CJ_OFFERS_PROMOTE_ARMED === "1" ||
        env.IU_CJ_PRODUCT_FEED_CHECKPOINT_PERSIST === "1";
  let checkpointState =
    opts.checkpointState ||
    (persistCheckpoints
      ? loadProductFeedCheckpointState(checkpointPath)
      : emptyProductFeedCheckpointState({ websitePid }));
  if (!checkpointState.partners) checkpointState.partners = {};
  const meta = {
    sampledPartners: 0,
    activePartners: 0,
    partnerCapApplied: partnerLimit > 0,
    partnerLimit: partnerLimit > 0 ? partnerLimit : null,
    pageSize,
    maxPagesPerPartner,
    deepenIncompleteMaxPages,
    deepenPartnerBudget,
    deepenPartnersUsed: 0,
    deepenPartnersDeferred: 0,
    publishPerPartner: publishPerPartner || null,
    keepFullSourceRows,
    perPartner: pageSize,
    apiMaxPerQuery: CJ_PRODUCT_SEARCH_MAX_LIMIT,
    apiDefaultLimit: 1000,
    artificialTenCapRemoved: true,
    presentationBudgetNotApiCap: true,
    durableCheckpoints: true,
    checkpointPath,
    partnersWithFeed: 0,
    partnersEmptyFeed: 0,
    partnersError: 0,
    partnersOffsetCeiling: 0,
    partnersFeedScopedRecovery: 0,
    partnersStaleCursorContinue: 0,
    partnerErrorClasses: {},
    partnersIncompletePagination: 0,
    partnersTruncatedByApiLimit: 0,
    partnersResumedFromCheckpoint: 0,
    sourceProductsFetched: 0,
    sourceProductsUnique: 0,
    sourceProductsPublishReady: 0,
    sourceProductsDeferredPresentationBudget: 0,
    rejectReasonCounts: {},
    feedsInventoried: 0,
    feedDeclaredProductCount: 0,
    inventoryMode: inventoryFeeds ? "full" : inventoryProgressive ? "progressive" : "disabled",
    inventoryProgressiveLimit: inventoryProgressive ? progressiveLimit : null,
    inventoryReusedFresh,
    inventoryPartnersSelected: 0,
    inventoryPartnersRemaining: null,
    continuationSamples: [],
    continuationEvents: [],
    partnerFetch: [],
    partnerInventoryErrors: {},
    inventoriedAdvertiserIds: [],
    skippedNoCredentials: false,
    note:
      "V47: durable feed inventory + checkpoints + continuation ledger; presentation budget rotates and is not an API source cap.",
  };
  // Snapshot prior checkpoints before this run advances them (continuation proof).
  const previousCheckpointPartners = JSON.parse(
    JSON.stringify(checkpointState.partners && typeof checkpointState.partners === "object" ? checkpointState.partners : {})
  );
  const uniqueIdentityKeys = new Set();
  // V50: slim identity samples for UNIQUE ledger (cap memory; compound key is authoritative).
  const fetchedIdentityRows = [];
  const FETCHED_IDENTITY_SAMPLE_CAP = 5000;
  const active = partners.filter((p) => p && p.active !== false && p.advertiserId != null);
  meta.activePartners = active.length;
  // V51.8: fair age/incomplete-first order so large mid-list partners cannot starve small incomplete feeds.
  const fairPick = selectPartnersForFairDiscovery(active, checkpointState.partners || {}, {
    limit: partnerLimit > 0 ? partnerLimit : 0,
    inventoryPartners: Array.isArray(prevFeedInventory?.partners) ? prevFeedInventory.partners : [],
    starvationHours: Number(env.IU_CJ_OFFERS_STARVATION_HOURS) || 12,
  });
  // V51.8: owner/ops deepen priority (e.g. Tierraverde 7612998 continuation) — front of sample.
  const deepenPriorityIds = new Set(
    String(env.IU_CJ_OFFERS_DEEPEN_PRIORITY_ADVERTISER_IDS || "")
      .split(/[,;\s]+/)
      .map((s) => s.trim())
      .filter(Boolean),
  );
  let sample = fairPick.selected.slice();
  if (deepenPriorityIds.size > 0) {
    const head = [];
    const rest = [];
    for (const p of sample) {
      if (deepenPriorityIds.has(String(p.advertiserId))) head.push(p);
      else rest.push(p);
    }
    // Also inject active priority partners missing from fair sample (limit trim).
    for (const p of active) {
      const id = String(p.advertiserId);
      if (!deepenPriorityIds.has(id)) continue;
      if (head.some((x) => String(x.advertiserId) === id)) continue;
      head.push(p);
    }
    sample = head.concat(rest);
  }
  meta.sampledPartners = sample.length;
  meta.deepenPriorityAdvertiserIds = [...deepenPriorityIds];
  meta.catalogFairness = {
    schema: fairPick.schema,
    counts: fairPick.counts,
    starvedAdvertiserIds: fairPick.starvedAdvertiserIds,
    orderHead: (fairPick.order || []).slice(0, 25),
  };
  const progressivePick = inventoryProgressive
    ? selectPartnersForProgressiveInventory(active, prevFeedInventory, {
        limit: progressiveLimit,
        retryErrors: true,
      })
    : null;
  const inventoryPartnerIds = new Set(
    inventoryFeeds
      ? sample.map((p) => String(p.advertiserId))
      : (progressivePick?.selected || []).map((p) => String(p.advertiserId))
  );
  if (progressivePick) {
    meta.inventoryPartnersSelected = progressivePick.selected.length;
    meta.inventoryPartnersRemaining = progressivePick.remaining;
    meta.inventoryAlreadyInventoried = progressivePick.alreadyInventoried;
    meta.inventoryNeeding = progressivePick.needingInventory;
  }
  if (!pat || !publisherCid) {
    meta.skippedNoCredentials = true;
    return { products: [], sourceProducts: [], feedInventory: [], meta };
  }
  const gqlEnv = { pat, publisherCid, websitePid };
  const products = [];
  const sourceProducts = [];
  const feedInventory = [];
  const feedLangByAdId = feedLanguageIndex(
    Array.isArray(prevFeedInventory?.feeds) ? prevFeedInventory.feeds : prevFeedInventory
  );
  const inventoriedAdvertiserIds = new Set();
  const partnerInventoryErrors = {};
  for (const p of sample) {
    const partnerId = String(p.advertiserId);
    const partnerMeta = {
      advertiserId: partnerId,
      partnerName: p.title || null,
      fetched: 0,
      totalCount: null,
      complete: false,
      error: null,
      feeds: 0,
      declaredProductCount: null,
      validated: 0,
      publishReady: 0,
      publishedSelected: 0,
      deferredPresentation: 0,
    };
    try {
      if (inventoryPartnerIds.has(partnerId)) {
        const inv = await inventoryShoppingProductFeedsForPartner(gqlEnv, partnerId, {
          pageSize: 50,
          maxPages: 20,
        });
        inventoriedAdvertiserIds.add(partnerId);
        partnerMeta.feeds = inv.feedCount;
        partnerMeta.declaredProductCount = inv.declaredProductCount;
        partnerMeta.inventoryComplete = inv.complete === true;
        partnerMeta.inventoryError = inv.error || null;
        if (inv.error) partnerInventoryErrors[partnerId] = String(inv.error);
        meta.feedsInventoried += inv.feedCount;
        meta.feedDeclaredProductCount += inv.declaredProductCount || 0;
        for (const f of inv.feeds || []) {
          const feedRow = {
            advertiserId: partnerId,
            partnerName: p.title || null,
            adId: f.adId != null ? String(f.adId) : null,
            feedName: f.feedName || null,
            productCount: f.productCount != null ? Number(f.productCount) : null,
            lastUpdated: f.lastUpdated || null,
            sourceFeedType: f.sourceFeedType || null,
            currency: f.currency || null,
            language: f.language || null,
            advertiserCountry: f.advertiserCountry || null,
            inventoryComplete: inv.complete === true,
            inventoryError: inv.error || null,
            inventoriedAt: new Date().toISOString(),
            runId: env.GITHUB_RUN_ID || null,
          };
          feedInventory.push(feedRow);
          const lang = explicitFeedLanguage(feedRow.language);
          if (feedRow.adId && lang) feedLangByAdId.set(String(feedRow.adId), lang);
        }
      }
      // V31: resume from durable checkpoint so successive syncs continue past prior window.
      const prevCp = getPartnerCheckpoint(checkpointState, partnerId);
      const inventoryAdIds = listInventoryAdIdsForPartner(prevFeedInventory, partnerId);
      // Prefer live inventory from this run when present.
      const liveAdIds = [
        ...new Set(
          feedInventory
            .filter((f) => String(f.advertiserId) === partnerId && f.adId)
            .map((f) => String(f.adId))
        ),
      ];
      const feedAdIds = liveAdIds.length ? liveAdIds : inventoryAdIds;
      let resumeOffset =
        prevCp.resumeOffset != null && Number.isFinite(Number(prevCp.resumeOffset))
          ? Number(prevCp.resumeOffset)
          : CJ_PRODUCT_SEARCH_OFFSET_FIRST;
      let resumePage = prevCp.resumePage || null;
      let feedScoped = prevCp.mode === "feed" && feedAdIds.length > 0;
      let feedAdIdIndex = Number.isFinite(Number(prevCp.feedAdIdIndex))
        ? Math.max(0, Math.floor(Number(prevCp.feedAdIdIndex)))
        : 0;
      let fetchAdIds = undefined;
      // V51.8: recover checkpoints stuck at offset 9901 (misclassified INVALID_FEED)
      // or repeated_or_stale_cursor (multi-feed mix / offset drift).
      const ceilingStuck = isPartnerOffsetCeilingStuck(prevCp, pageSize);
      const staleStuck = isPartnerStaleCursorStuck(prevCp);
      if ((ceilingStuck || staleStuck) && feedAdIds.length > 0 && prevCp.mode !== "feed") {
        feedScoped = true;
        meta.partnersFeedScopedRecovery += 1;
        partnerMeta.feedScopedRecovery = true;
        partnerMeta.staleCursorRecovery = staleStuck === true;
        if (feedAdIdIndex >= feedAdIds.length) feedAdIdIndex = 0;
        resumeOffset =
          prevCp.mode === "feed" &&
          prevCp.feedResumeOffset != null &&
          Number.isFinite(Number(prevCp.feedResumeOffset)) &&
          !isProductSearchOffsetCeiling(Number(prevCp.feedResumeOffset), pageSize)
            ? Number(prevCp.feedResumeOffset)
            : CJ_PRODUCT_SEARCH_OFFSET_FIRST;
        resumePage = null;
      } else if (ceilingStuck && feedAdIds.length === 0) {
        // No adIds: refresh first ≤10k window honestly; do not re-hit illegal offset.
        resumeOffset = CJ_PRODUCT_SEARCH_OFFSET_FIRST;
        resumePage = null;
        partnerMeta.offsetCeilingResetToFirstWindow = true;
        meta.partnersOffsetCeiling += 1;
      } else if (staleStuck && feedAdIds.length === 0) {
        // No adIds: keep advanced resumeOffset from prior stale skip; mark for deepen.
        partnerMeta.staleCursorContinue = true;
        meta.partnersStaleCursorContinue = (meta.partnersStaleCursorContinue || 0) + 1;
      }
      if (feedScoped && feedAdIds.length > 0) {
        if (feedAdIdIndex >= feedAdIds.length) feedAdIdIndex = 0;
        // If current feed window itself is at ceiling, advance to next feed.
        if (isProductSearchOffsetCeiling(resumeOffset, pageSize)) {
          feedAdIdIndex += 1;
          resumeOffset = CJ_PRODUCT_SEARCH_OFFSET_FIRST;
          if (feedAdIdIndex >= feedAdIds.length) {
            feedAdIdIndex = 0;
            partnerMeta.feedScopedCycleWrap = true;
          }
        }
        fetchAdIds = [feedAdIds[feedAdIdIndex]];
        partnerMeta.feedScoped = true;
        partnerMeta.feedAdId = fetchAdIds[0];
        partnerMeta.feedAdIdIndex = feedAdIdIndex;
        partnerMeta.feedAdIdCount = feedAdIds.length;
      }
      if (resumeOffset > CJ_PRODUCT_SEARCH_OFFSET_FIRST || resumePage || feedScoped) {
        meta.partnersResumedFromCheckpoint += 1;
      }
      partnerMeta.resumeOffset = resumeOffset;
      partnerMeta.resumePagePresent = Boolean(resumePage);
      // V46/V51.8-c2: deepen incomplete partners; presentation slice still caps published rows.
      // V51.8 (18.11): deepenPartnerBudget prevents unbounded GAP_DEEPEN × pageSize=1000 load.
      const priorityDeepen = deepenPriorityIds.has(partnerId);
      let needsDeepen =
        priorityDeepen ||
        prevCp.lastStoppedEarlyForBudget === true ||
        (prevCp.lastComplete !== true && Number(prevCp.lastTotalCount || 0) > 0) ||
        Number(prevCp.productsRemainingEstimate || 0) > pageSize * maxPagesPerPartner ||
        feedScoped === true ||
        ceilingStuck === true ||
        staleStuck === true;
      if (
        needsDeepen &&
        !priorityDeepen &&
        deepenIncompleteMaxPages > maxPagesPerPartner &&
        deepenPartnerBudget > 0 &&
        deepenPartnersUsed >= deepenPartnerBudget
      ) {
        needsDeepen = false;
        partnerMeta.deepenDeferredBudget = true;
      }
      if (priorityDeepen) partnerMeta.deepenPriority = true;
      const partnerMaxPages = needsDeepen ? deepenIncompleteMaxPages : maxPagesPerPartner;
      const stopAfter = pageSize * partnerMaxPages;
      partnerMeta.maxPagesBudget = partnerMaxPages;
      partnerMeta.deepenedIncomplete = needsDeepen && partnerMaxPages > maxPagesPerPartner;
      if (partnerMeta.deepenedIncomplete) deepenPartnersUsed += 1;
      if (partnerMeta.deepenDeferredBudget) meta.deepenPartnersDeferred += 1;
      meta.deepenPartnersUsed = deepenPartnersUsed;
      const fetched = await fetchAllShoppingProductsForPartner(gqlEnv, partnerId, {
        pageSize,
        maxPages: partnerMaxPages,
        stopAfterCount: stopAfter,
        resumeOffset: resumePage ? undefined : resumeOffset,
        resumePage: resumePage || undefined,
        adIds: fetchAdIds,
      });
      partnerMeta.fetched = fetched.fetchedCount;
      partnerMeta.totalCount = fetched.totalCount;
      partnerMeta.complete = fetched.complete === true;
      partnerMeta.stoppedEarlyForBudget = fetched.stoppedEarlyForBudget === true;
      partnerMeta.error = fetched.error || null;
      partnerMeta.offsetCeiling = fetched.offsetCeiling === true;
      partnerMeta.stalePageSkipped = fetched.stalePageSkipped === true;
      partnerMeta.staleTailCompleted = fetched.staleTailCompleted === true;
      partnerMeta.nextOffset = fetched.checkpoint?.nextOffset ?? null;
      partnerMeta.nextPagePresent = Boolean(fetched.checkpoint?.nextPage);
      const advanced = advancePartnerCheckpoint(
        prevCp,
        {
          ...fetched,
          startedOffset: resumeOffset,
        },
        { pageSize, publishPerPartner }
      );
      const staleErr =
        fetched.error === "repeated_or_stale_cursor" ||
        fetched.error === "repeated_page_token" ||
        fetched.stalePageSkipped === true;
      if (feedScoped && feedAdIds.length > 0) {
        advanced.mode = "feed";
        advanced.feedAdIdIndex = feedAdIdIndex;
        advanced.feedAdId = fetchAdIds?.[0] || null;
        advanced.feedAdIdCount = feedAdIds.length;
        advanced.offsetCeilingReached = false;
        // Stale page on a single feed: advance to next feed (do not loop same adId forever).
        const feedDone =
          fetched.complete === true ||
          fetched.staleTailCompleted === true ||
          fetched.offsetCeiling === true ||
          fetched.error === "offset_ceiling_exceeded" ||
          fetched.error === "needs_page_token_or_subscription_above_10k" ||
          (staleErr && fetched.complete !== true && Number(fetched.fetchedCount || 0) === 0);
        const feedStaleAdvance =
          staleErr &&
          fetched.complete !== true &&
          Number(fetched.fetchedCount || 0) > 0 &&
          fetched.staleTailCompleted !== true;
        if (feedDone || feedStaleAdvance) {
          const nextIdx = feedAdIdIndex + 1;
          if (nextIdx >= feedAdIds.length) {
            advanced.feedAdIdIndex = 0;
            advanced.feedResumeOffset = CJ_PRODUCT_SEARCH_OFFSET_FIRST;
            advanced.resumeOffset = CJ_PRODUCT_SEARCH_OFFSET_FIRST;
            advanced.resumePage = null;
            advanced.completePassCount = (Number(advanced.completePassCount) || 0) + 1;
            advanced.lastCompletePassAt = new Date().toISOString();
            advanced.lastComplete = true;
            advanced.lastError = null;
          } else {
            advanced.feedAdIdIndex = nextIdx;
            advanced.feedAdId = feedAdIds[nextIdx];
            advanced.feedResumeOffset = CJ_PRODUCT_SEARCH_OFFSET_FIRST;
            advanced.resumeOffset = CJ_PRODUCT_SEARCH_OFFSET_FIRST;
            advanced.resumePage = null;
            advanced.lastComplete = false;
            advanced.lastError =
              fetched.offsetCeiling ||
              fetched.error === "offset_ceiling_exceeded" ||
              fetched.staleTailCompleted
                ? null
                : feedStaleAdvance
                  ? null
                  : fetched.error || null;
          }
        } else {
          advanced.feedResumeOffset =
            advanced.resumeOffset != null
              ? advanced.resumeOffset
              : CJ_PRODUCT_SEARCH_OFFSET_FIRST;
        }
      } else if (
        fetched.offsetCeiling === true ||
        fetched.error === "offset_ceiling_exceeded" ||
        fetched.error === "needs_page_token_or_subscription_above_10k" ||
        (staleErr && feedAdIds.length > 0)
      ) {
        if (
          fetched.offsetCeiling === true ||
          fetched.error === "offset_ceiling_exceeded" ||
          fetched.error === "needs_page_token_or_subscription_above_10k"
        ) {
          advanced.offsetCeilingReached = true;
          // Avoid perpetual illegal offset; next run refreshes first window or uses feeds.
          advanced.resumeOffset = CJ_PRODUCT_SEARCH_OFFSET_FIRST;
          advanced.resumePage = null;
        }
        if (feedAdIds.length > 0) {
          advanced.mode = "feed";
          advanced.feedAdIdIndex = 0;
          advanced.feedResumeOffset = CJ_PRODUCT_SEARCH_OFFSET_FIRST;
          advanced.feedAdId = feedAdIds[0];
          advanced.feedAdIdCount = feedAdIds.length;
          if (staleErr && !fetched.offsetCeiling) {
            // Keep advanced nextOffset from stale-page skip when still in advertiser window;
            // next run starts feed-scoped from first feed at offset 1.
            advanced.resumeOffset = CJ_PRODUCT_SEARCH_OFFSET_FIRST;
            advanced.resumePage = null;
            partnerMeta.staleCursorSwitchedToFeed = true;
            meta.partnersFeedScopedRecovery += 1;
          }
        }
      }
      checkpointState.partners[partnerId] = advanced;
      meta.continuationEvents.push({
        advertiserId: partnerId,
        startedOffset: resumeOffset,
        nextOffset: advanced.resumeOffset,
        fetched: fetched.fetchedCount,
        totalCount: fetched.totalCount,
        resumed: resumeOffset > CJ_PRODUCT_SEARCH_OFFSET_FIRST || Boolean(resumePage) || feedScoped,
        feedScoped,
        feedAdId: fetchAdIds?.[0] || null,
        completePass: advanced.lastComplete === true,
        previousLoaded: prevCp.lastFetchedCount ?? null,
        currentLoaded: fetched.fetchedCount,
      });
      if (fetched.error && fetched.fetchedCount === 0) {
        const errAudit = buildPartnerFetchErrorAudit(fetched.error, {
          endpoint: "shoppingProducts",
          resumeOffset,
          pageSize,
          offsetCeiling: fetched.offsetCeiling === true,
        });
        partnerMeta.errorClass = errAudit.errorClass;
        partnerMeta.httpStatus = errAudit.httpStatus;
        partnerMeta.redactedError = errAudit.redactedError;
        partnerMeta.likelyExternal = errAudit.likelyExternal;
        partnerMeta.continueOtherPartners = true;
        partnerMeta.robotContinuationRequired = errAudit.robotContinuationRequired === true;
        meta.partnerErrorClasses[errAudit.errorClass] =
          (meta.partnerErrorClasses[errAudit.errorClass] || 0) + 1;
        if (errAudit.errorClass === "OFFSET_CEILING") {
          meta.partnersOffsetCeiling += 1;
        } else {
          meta.partnersError += 1;
        }
        meta.partnerFetch.push(partnerMeta);
        continue;
      }
      if (!fetched.resultList?.length) {
        meta.partnersEmptyFeed += 1;
        meta.partnerFetch.push(partnerMeta);
        continue;
      }
      meta.partnersWithFeed += 1;
      if ((!fetched.complete && !fetched.stoppedEarlyForBudget) || fetched.incompleteResponse) {
        meta.partnersIncompletePagination += 1;
        meta.partnersTruncatedByApiLimit += 1;
      }
      const readyRows = [];
      const scopedMapOpts =
        Array.isArray(fetchAdIds) && fetchAdIds.length === 1
          ? { scopedFeedId: String(fetchAdIds[0]) }
          : {};
      for (const item of fetched.resultList || []) {
        const mapped = mapGraphqlProductRow(item, websitePid, scopedMapOpts);
        const img = mapped.imageUrl;
        const amount = mapped.price;
        const currency = mapped.currency;
        const click = mapped.affiliateClickUrl;
        const trusted = isCjTrackingUrl(click);
        const nowIso = new Date().toISOString();
        const availGate = publicationEligibilityFromAvailability(
          mapped.availability,
          "PUBLICATION_ELIGIBLE",
          { failClosedNullAvailability: false }
        );
        const baseReady = Boolean(
          trusted && amount != null && currency && typeof img === "string" && /^https:\/\//i.test(img)
        );
        const publicationReady = Boolean(baseReady && !availGate.availabilityHoldReason);
        const scopedLocale = withScopedFeedLocale(mapped, fetchAdIds, feedLangByAdId);
        const row = stampProductFetchClocks(
          {
            advertiserId: partnerId,
            partnerName: p.title || null,
            sectionKey: p.sectionId || null,
            productId: mapped.productId,
            feedId: scopedLocale.feedId,
            feedIdStatus: scopedLocale.feedIdStatus || "NOT_PROVIDED",
            title: mapped.name,
            description: mapped.description,
            imageUrl: typeof img === "string" && /^https:\/\//i.test(img) ? img : null,
            currentPrice: amount,
            originalPrice: null,
            currency,
            language: scopedLocale.language,
            languageStatus: scopedLocale.languageStatus,
            languageAbsentReason: scopedLocale.languageAbsentReason,
            country: scopedLocale.country,
            countryStatus: scopedLocale.countryStatus,
            countryAbsentReason: scopedLocale.countryAbsentReason,
            affiliateUrl: trusted ? click : null,
            availability: mapped.availability,
            availabilityClass: availGate.availabilityClass,
            sourceTotalCount: fetched.totalCount,
            sourceFetchComplete: fetched.complete === true,
            sourceResumeOffset: resumeOffset,
            publicationReady,
            publicationEligibility: availGate.availabilityHoldReason
              ? "PUBLICATION_HOLD"
              : "PUBLICATION_ELIGIBLE",
            publicOffer: publicationReady,
            lkgPublicHold: Boolean(availGate.availabilityHoldReason),
            hideAsCurrent: Boolean(availGate.availabilityHoldReason),
            rejectReason: null,
          },
          nowIso,
          { sourceUpdatedAt: null, sourceUpdatedAtStatus: SOURCE_UPDATED_AT_STATUS.NOT_PROVIDED }
        );
        meta.sourceProductsFetched += 1;
        if (mapped.productId != null && String(mapped.productId)) {
          uniqueIdentityKeys.add(String(partnerId) + "|" + String(mapped.productId));
          if (fetchedIdentityRows.length < FETCHED_IDENTITY_SAMPLE_CAP) {
            fetchedIdentityRows.push({
              advertiserId: partnerId,
              productId: String(mapped.productId),
              feedId: scopedLocale.feedId != null ? String(scopedLocale.feedId) : null,
              currency: currency || null,
              language: scopedLocale.language || null,
              categoryKey: p.sectionId || null,
            });
          }
        }
        partnerMeta.validated += 1;
        if (keepFullSourceRows) sourceProducts.push(row);
        if (!publicationReady) {
          const reason = !trusted
            ? "invalid_affiliate_url"
            : amount == null || !currency
              ? "invalid_price_or_currency"
              : !(typeof img === "string" && /^https:\/\//i.test(img))
                ? "missing_https_image"
                : availGate.availabilityHoldReason
                  ? String(availGate.availabilityHoldReason).toLowerCase()
                  : "not_publication_ready";
          meta.rejectReasonCounts[reason] = (meta.rejectReasonCounts[reason] || 0) + 1;
          if (keepFullSourceRows) sourceProducts[sourceProducts.length - 1].rejectReason = reason;
          continue;
        }
        meta.sourceProductsPublishReady += 1;
        partnerMeta.publishReady += 1;
        readyRows.push(row);
      }
      const slice = selectPresentationSlice(readyRows, publishPerPartner, prevCp.presentationCursor || 0);
      for (const row of slice.selected) products.push(row);
      partnerMeta.publishedSelected = slice.selected.length;
      partnerMeta.deferredPresentation = slice.deferred;
      meta.sourceProductsDeferredPresentationBudget += slice.deferred;
      if (keepFullSourceRows) {
        const selectedIds = new Set(slice.selected.map((r) => String(r.productId || "")));
        for (const sp of sourceProducts) {
          if (String(sp.advertiserId) !== partnerId) continue;
          if (sp.publicationReady && !selectedIds.has(String(sp.productId || ""))) {
            sp.rejectReason = "valid_not_published_presentation_budget";
            sp.publicationReady = false;
          }
        }
      }
      if (Number.isFinite(fetched.totalCount) && fetched.totalCount > (fetched.fetchedCount || 0)) {
        meta.sourceProductsDeferredPresentationBudget += Math.max(
          0,
          fetched.totalCount - (fetched.fetchedCount || 0)
        );
      }
    } catch (e) {
      partnerMeta.error = String(e?.message || e).slice(0, 120);
      const errAudit = buildPartnerFetchErrorAudit(partnerMeta.error, {
        endpoint: "shoppingProducts",
        resumeOffset: partnerMeta.resumeOffset,
        pageSize,
      });
      partnerMeta.errorClass = errAudit.errorClass;
      partnerMeta.httpStatus = errAudit.httpStatus;
      partnerMeta.redactedError = errAudit.redactedError;
      partnerMeta.likelyExternal = errAudit.likelyExternal;
      partnerMeta.continueOtherPartners = true;
      meta.partnerErrorClasses[errAudit.errorClass] =
        (meta.partnerErrorClasses[errAudit.errorClass] || 0) + 1;
      if (errAudit.errorClass === "OFFSET_CEILING") meta.partnersOffsetCeiling += 1;
      else meta.partnersError += 1;
    }
    meta.partnerFetch.push(partnerMeta);
  }
  meta.sourceProductsUnique = uniqueIdentityKeys.size;
  meta.sourceVerifiedIdentityKeys = [...uniqueIdentityKeys];
  meta.fetchedIdentityRows = fetchedIdentityRows;
  meta.fetchedIdentityRowsCapped = fetchedIdentityRows.length >= FETCHED_IDENTITY_SAMPLE_CAP;
  // Slim per-partner fetch map retained for V46 funnel (full partnerFetch may be truncated).
  meta.funnelFetchMeta = {};
  for (const row of meta.partnerFetch) {
    if (!row?.advertiserId) continue;
    meta.funnelFetchMeta[String(row.advertiserId)] = {
      fetched: row.fetched,
      totalCount: row.totalCount,
      validated: row.validated,
      publishReady: row.publishReady,
      publishedSelected: row.publishedSelected,
      deferredPresentation: row.deferredPresentation,
      error: row.error || row.inventoryError || null,
      errorClass: row.errorClass || null,
      httpStatus: row.httpStatus ?? null,
      redactedError: row.redactedError || null,
      likelyExternal: row.likelyExternal ?? null,
      continueOtherPartners: row.continueOtherPartners !== false,
    };
  }
  // Always retain full error-case list (INVALID_FEED audit needs every advertiser).
  // Cap only the general partnerFetch sample for huge partner sets.
  meta.partnerFetchErrorCases = (meta.partnerFetch || [])
    .filter((row) => row && (row.error || row.errorClass))
    .map((row) => ({
      advertiserId: row.advertiserId ?? null,
      partnerName: row.partnerName ?? null,
      feedId: row.feedId ?? row.productFeedId ?? row.feedAdId ?? null,
      feeds: row.feeds ?? null,
      fetched: row.fetched ?? null,
      complete: row.complete ?? null,
      error: row.error ?? null,
      errorClass: row.errorClass ?? null,
      httpStatus: row.httpStatus ?? null,
      redactedError: row.redactedError ?? null,
      likelyExternal: row.likelyExternal ?? null,
      continueOtherPartners: row.continueOtherPartners !== false,
      robotContinuationRequired: row.robotContinuationRequired === true,
      lastSuccessAt: row.lastSuccessAt ?? row.lastOkAt ?? null,
      resumeOffset: row.resumeOffset ?? null,
      feedScoped: row.feedScoped === true,
      feedAdId: row.feedAdId ?? null,
      feedAdIdIndex: row.feedAdIdIndex ?? null,
      offsetCeiling: row.offsetCeiling === true,
      endpoint: row.endpoint || "shoppingProducts",
    }));
  if (meta.partnerFetch.length > 40) {
    meta.partnerFetchSample = meta.partnerFetch.slice(0, 40);
    meta.partnerFetchCount = meta.partnerFetch.length;
    delete meta.partnerFetch;
  }
  meta.inventoriedAdvertiserIds = [...inventoriedAdvertiserIds];
  meta.partnerInventoryErrors = partnerInventoryErrors;
  // V47: prefer samples that prove cursor advancement (not empty-API head of list).
  meta.continuationSamples = selectContinuationSamples(meta.continuationEvents, 12);
  // hasFeed = durable inventory OR feed rows this run — never "all inventoried partners".
  const feedAdvIds = new Set((feedInventory || []).map((f) => String(f.advertiserId || "")).filter(Boolean));
  const durableHasFeed = new Set();
  try {
    const prevInvPath =
      env.IU_CJ_FEED_INVENTORY_PATH ||
      path.join(path.dirname(checkpointPath), "iu-affiliate-cj-feed-inventory-v40.json");
    const prevInv = fs.existsSync(prevInvPath) ? readJson(prevInvPath, null) : null;
    for (const row of prevInv?.partners || []) {
      if (row && (row.hasFeed === true || Number(row.feedCount) > 0) && row.advertiserId != null) {
        durableHasFeed.add(String(row.advertiserId));
      }
    }
  } catch {
    /* non-fatal */
  }
  const invForLedger = partners.map((p) => {
    const id = String(p.advertiserId || "");
    const hasFeed = feedAdvIds.has(id) || durableHasFeed.has(id);
    return {
      advertiserId: id,
      partnerName: p.title || p.partnerName || null,
      hasFeed,
      feedCount: hasFeed ? 1 : 0,
    };
  });
  meta.continuationLedger = buildFeedContinuationLedger({
    previousPartners: previousCheckpointPartners,
    currentPartners: checkpointState.partners,
    inventoryPartners: invForLedger,
    nowIso: new Date().toISOString(),
    runId: env.GITHUB_RUN_ID || null,
    sha: env.GITHUB_SHA || null,
  });
  // V48: honest product-progress classification (cursor ≠ products).
  meta.productProgressLedger = buildProductProgressLedger({
    previousPartners: previousCheckpointPartners,
    currentPartners: checkpointState.partners,
    inventoryPartners: invForLedger,
    fetchMetaByAdvertiser: meta.funnelFetchMeta || {},
    nowIso: new Date().toISOString(),
    runId: env.GITHUB_RUN_ID || null,
    sha: env.GITHUB_SHA || null,
  });
  meta.honestContinuationCounts = summarizeHonestContinuationCounts(meta.productProgressLedger);
  delete meta.continuationEvents;
  checkpointState = recordCheckpointRun(checkpointState, {
    sampledPartners: meta.sampledPartners,
    partnersResumedFromCheckpoint: meta.partnersResumedFromCheckpoint,
    sourceProductsFetched: meta.sourceProductsFetched,
    productsPublished: products.length,
    continuationSamples: meta.continuationSamples,
    continuationCounts: meta.continuationLedger?.counts || null,
    honestContinuationCounts: meta.honestContinuationCounts || null,
  });
  meta.checkpointPersistArmed = persistCheckpoints;
  if (persistCheckpoints) {
    try {
      saveProductFeedCheckpointState(checkpointPath, checkpointState);
      meta.checkpointSaved = true;
    } catch (e) {
      meta.checkpointSaved = false;
      meta.checkpointSaveError = String(e?.message || e).slice(0, 120);
    }
  } else {
    meta.checkpointSaved = false;
  }
  return { products, sourceProducts, feedInventory, meta, checkpointState };
}

function readyCounts(doc) {
  let coupons = 0;
  let actions = 0;
  let products = 0;
  for (const sec of doc?.sections || []) {
    coupons += (sec.coupons || []).filter((c) => c.publicationReady === true).length;
    actions += (sec.actions || []).filter((a) => a.publicationReady === true).length;
    products += (sec.products || []).filter((p) => p.publicationReady === true).length;
  }
  return { coupons, actions, products, total: coupons + actions + products };
}

/**
 * V51: durable price / reverify / identity ledgers are SOURCE_VERIFIED artifacts.
 * They must be writable even when publication staging is empty (KEEP_LKG verify-only).
 * Never invent events without a real offers doc + optional refresh maps.
 */
export function writeDurableVerificationLedgers(opts = {}) {
  const dataDir = opts.dataDir;
  const env = opts.env || process.env;
  const doc = opts.doc;
  const prevPublic = opts.prevPublic || null;
  const coverageByKey = opts.coverageByKey || new Map();
  const refreshedByKey = opts.refreshedByKey || new Map();
  const productMeta = opts.productMeta || null;
  const nowIsoHist = opts.nowIso || new Date().toISOString();
  const evidenceClass = opts.evidenceClass || "CURRENT_PRODUCTION";
  const publicationGate = opts.publicationGate || "PUBLICATION_NOT_REQUIRED_FOR_LEDGER";

  if (!dataDir || !doc) {
    return { ok: false, reason: "MISSING_DOC_OR_DIR" };
  }

  const collected = collectChangeRowsFromOffersDoc(doc, {
    nowIso: nowIsoHist,
    runId: env.GITHUB_RUN_ID || null,
    acceptAny: true,
  });
  const histDoc = buildPriceAvailabilityHistory({
    priceChanges: collected.priceChanges.slice(0, 500),
    formatOnlyChanges: (collected.formatOnlyChanges || []).slice(0, 500),
    availabilityChanges: collected.availabilityChanges.slice(0, 500),
    nowIso: nowIsoHist,
    runId: env.GITHUB_RUN_ID || null,
    sha: env.GITHUB_SHA || null,
    evidenceClass,
  });
  fs.writeFileSync(
    path.join(dataDir, "iu-affiliate-cj-price-availability-history-v48.json"),
    JSON.stringify(histDoc, null, 2) + "\n",
    "utf8"
  );

  const durablePath = path.join(dataDir, "iu-affiliate-cj-durable-price-history-v50.json");
  const durableArchivePath = path.join(dataDir, "iu-affiliate-cj-durable-price-history-archive-v51.json");
  const priorDurable = fs.existsSync(durablePath)
    ? readJson(durablePath, null)
    : emptyDurablePriceHistory({ nowIso: nowIsoHist, runId: env.GITHUB_RUN_ID || null });
  const priorArchive = fs.existsSync(durableArchivePath)
    ? readJson(durableArchivePath, null)
    : emptyDurableArchive({ nowIso: nowIsoHist, runId: env.GITHUB_RUN_ID || null });
  const durableDoc = appendDurablePriceHistory(priorDurable, {
    nowIso: nowIsoHist,
    runId: env.GITHUB_RUN_ID || null,
    sha: env.GITHUB_SHA || null,
    evidenceClass,
    priorArchive,
    priceChanges: collected.priceChanges || [],
    formatOnlyChanges: collected.formatOnlyChanges || [],
    availabilityChanges: collected.availabilityChanges || [],
  });
  durableDoc.readProof = assertDurableHistoryReadable(priorDurable, durableDoc);
  durableDoc.publicationGate = publicationGate;
  // Persist archive companion before/with active doc. Do not drop active rows if archive blocked.
  if (durableDoc.archive) {
    fs.writeFileSync(durableArchivePath, JSON.stringify(durableDoc.archive, null, 2) + "\n", "utf8");
  }
  // Keep active document lean for Pages: archive payload stays in companion file.
  const durableForWrite = { ...durableDoc };
  delete durableForWrite.archive;
  durableForWrite.archiveRef = {
    filename: "iu-affiliate-cj-durable-price-history-archive-v51.json",
    economicEvents: durableDoc.archive?.counts?.economicEvents ?? 0,
    availabilityEvents: durableDoc.archive?.counts?.availabilityEvents ?? 0,
    archiveStatus: durableDoc.retention?.archiveStatus || null,
  };
  fs.writeFileSync(durablePath, JSON.stringify(durableForWrite, null, 2) + "\n", "utf8");

  const prevRevPath = path.join(dataDir, "iu-affiliate-cj-product-reverify-v50.json");
  const prevRevDoc = fs.existsSync(prevRevPath) ? readJson(prevRevPath, null) : null;
  const previousByKey = indexProductsByCompoundIdentity(prevPublic || {});
  const prevRevByKey = new Map((prevRevDoc?.rows || []).map((r) => [r.compoundIdentity, r]));
  const reverifyDoc = buildProductReverifyLedger({
    doc,
    coverageByKey,
    refreshedByKey,
    previousByKey,
    previousReverifyByKey: prevRevByKey,
    nowIso: nowIsoHist,
    runId: env.GITHUB_RUN_ID || null,
    sha: env.GITHUB_SHA || null,
  });
  reverifyDoc.crossRun = compareReverifyRuns(prevRevDoc, reverifyDoc);
  reverifyDoc.publicationGate = publicationGate;
  fs.writeFileSync(prevRevPath, JSON.stringify(reverifyDoc, null, 2) + "\n", "utf8");

  const identityFetched =
    Array.isArray(productMeta?.fetchedIdentityRows) && productMeta.fetchedIdentityRows.length
      ? productMeta.fetchedIdentityRows
      : [];
  const identityDoc = buildProductIdentityLedger({
    fetchedRows: identityFetched,
    publishedDoc: doc,
    nowIso: nowIsoHist,
    runId: env.GITHUB_RUN_ID || null,
    sha: env.GITHUB_SHA || null,
    maxRows: 500,
  });
  if (productMeta?.sourceProductsFetched != null) {
    identityDoc.accounting.fetchedRowsWithIdentity = Number(productMeta.sourceProductsFetched);
  }
  if (productMeta?.sourceProductsUnique != null) {
    identityDoc.accounting.uniqueIdentitiesInRun = Number(productMeta.sourceProductsUnique);
  }
  if (
    identityDoc.accounting.fetchedRowsWithIdentity != null &&
    identityDoc.accounting.uniqueIdentitiesInRun != null
  ) {
    identityDoc.accounting.duplicateApiRows = Math.max(
      0,
      identityDoc.accounting.fetchedRowsWithIdentity - identityDoc.accounting.uniqueIdentitiesInRun
    );
    identityDoc.accounting.uniqueEqualsFetchedRows =
      identityDoc.accounting.fetchedRowsWithIdentity ===
      identityDoc.accounting.uniqueIdentitiesInRun;
  }
  identityDoc.sampleRows = identityFetched.length;
  identityDoc.sampleCapped = productMeta?.fetchedIdentityRowsCapped === true;
  identityDoc.presentationBudgetDeferred =
    productMeta?.sourceProductsDeferredPresentationBudget ?? null;
  identityDoc.publishPerPartner = productMeta?.publishPerPartner ?? null;
  identityDoc.evidenceClass = identityFetched.length
    ? "COMPOUND_IDENTITY_SET_PLUS_SAMPLES"
    : "AGGREGATE_FROM_LIVE_SYNC_UNIQUE_SET";
  identityDoc.publicationGate = publicationGate;
  fs.writeFileSync(
    path.join(dataDir, "iu-affiliate-cj-product-identity-v50.json"),
    JSON.stringify(identityDoc, null, 2) + "\n",
    "utf8"
  );

  return {
    ok: true,
    histDoc,
    durableDoc,
    reverifyDoc,
    identityDoc,
    durableReadProof: durableDoc.readProof,
  };
}

/**
 * Atomic write of offers-public when armed. Default dry-run.
 */
export async function runOffersLiveSync(opts = {}) {
  const env = opts.env || process.env;
  const dataDir = opts.dataDir || path.join(ROOT, "projects", "data");
  const armed = env.IU_CJ_OFFERS_PROMOTE_ARMED === "1";
  const liveWanted = env.IU_CJ_OFFERS_LIVE_ENABLED === "1";
  const sampleProducts = opts.sampleProducts !== false && env.IU_CJ_OFFERS_SAMPLE_PRODUCTS !== "0";
  // Observe-only phase timing (IU_CJ_SYNC_PHASE_PROFILE=1, default OFF → pass-through no-op; stderr only).
  const phaseObs = createSyncPhaseObserver(env);

  const staging = readJson(path.join(dataDir, "iu-affiliate-cj-staging-v1.json"), {
    apiOutage: true,
    advertisers: [],
    links: [],
  });
  const managedPublic = readJson(path.join(dataDir, "iu-affiliate-cj-managed-public-v1.json"), {
    partners: [],
  });
  const policy = readJson(path.join(dataDir, "iu-affiliate-slot-policy-v1.json"), { partners: [] });
  const sectionMap = readJson(path.join(dataDir, "iu-affiliate-cj-section-map-v1.json"), {});
  const mainButtons = readJson(path.join(dataDir, "iu-affiliate-cj-main-buttons-static-v13.json"), null);
  const prevPublic = readJson(path.join(dataDir, "iu-affiliate-cj-offers-public-v1.json"), null);
  // V31: merge email-only offers that already passed partner-authorized-URL gates (never fixtureOnly).
  const emailOnlyBridge = readJson(
    path.join(dataDir, "iu-affiliate-cj-email-only-offers-bridge-v31.json"),
    null
  );
  const emailOnlyLinks = Array.isArray(emailOnlyBridge?.links)
    ? emailOnlyBridge.links.filter((l) => l && l.fixtureOnly !== true && isCjTrackingUrl(l.clickUrl || l.affiliateUrl))
    : [];
  if (emailOnlyLinks.length > 0 && Array.isArray(staging.links)) {
    const seenIds = new Set(staging.links.map((l) => String(l.linkId || "")));
    for (const link of emailOnlyLinks) {
      const id = String(link.linkId || "");
      if (id && seenIds.has(id)) continue;
      if (id) seenIds.add(id);
      staging.links.push({
        ...link,
        clickUrl: link.clickUrl || link.affiliateUrl,
        sourceSystem: link.sourceSystem || "email_plus_partner_authorized_cj_url",
      });
    }
  }

  const sectionByAdvWithoutMain = buildSectionByAdvertiser({ managedPublic, policy, sectionMap });
  const sectionByAdv = buildSectionByAdvertiser({ managedPublic, policy, sectionMap, mainButtons });
  const mainButtonSectionFillIds = Object.keys(sectionByAdv).filter((id) => !sectionByAdvWithoutMain[id]);

  let products = opts.products || [];
  let productMeta = opts.productMeta || null;
  let sourceProducts = opts.sourceProducts || null;
  let feedInventory = opts.feedInventory || null;
  let refreshMeta = null;
  const doRefresh =
    opts.refreshPublished !== false && env.IU_CJ_OFFERS_REFRESH_PUBLISHED !== "0";
  const refreshPageSize =
    opts.refreshPageSize != null
      ? Number(opts.refreshPageSize)
      : env.IU_CJ_OFFERS_REFRESH_PAGE_SIZE != null && String(env.IU_CJ_OFFERS_REFRESH_PAGE_SIZE).trim() !== ""
        ? Number(env.IU_CJ_OFFERS_REFRESH_PAGE_SIZE)
        : 100;
  const refreshMaxPages =
    opts.refreshMaxPages != null
      ? Number(opts.refreshMaxPages)
      : env.IU_CJ_OFFERS_REFRESH_MAX_PAGES != null && String(env.IU_CJ_OFFERS_REFRESH_MAX_PAGES).trim() !== ""
        ? Number(env.IU_CJ_OFFERS_REFRESH_MAX_PAGES)
        : 5;

  // V36: discovery FIRST, then refresh the FINAL published key set so summary↔individual reconcile.
  // Refresh remains independent of discovery *checkpoints* (does not advance them).
  let refreshedByKey = new Map();
  let coverageByKey = new Map();
  let coverageLedger = null;

  if (sampleProducts && products.length === 0) {
    const sampled = await phaseObs.timePhase("product_discovery", () => sampleProductsForManagedPartners({
      env,
      partners: managedPublic.partners || [],
      websitePid: WEBSITE_PID,
      partnerLimit: opts.productPartnerLimit,
      perPartner: opts.productLimitPerPartner,
      pageSize: opts.productPageSize,
      maxPagesPerPartner: opts.productMaxPages,
      publishPerPartner: opts.productPublishPerPartner,
      inventoryFeeds: opts.inventoryFeeds,
    }));
    products = sampled.products;
    productMeta = sampled.meta;
    sourceProducts = sampled.sourceProducts || null;
    feedInventory = sampled.feedInventory || null;
  }

  const built = buildOffersPublicFromStaging({
    staging,
    sectionByAdv,
    mainButtonSectionByAdv: sectionIdsFromMainButtons(mainButtons),
    websitePid: WEBSITE_PID,
    products,
    feedInventory,
    refDate: opts.refDate || new Date(),
  });

  const prevReady = readyCounts(prevPublic);
  const nowIso = new Date().toISOString();
  let verificationOnly = false;
  let stagingBlockReason = null;

  if (!built.ok) {
    const canVerifyLkg =
      (built.reason === "STAGING_EMPTY" || built.reason === "API_OUTAGE_KEEP_LKG") &&
      prevPublic?.liveEnabled === true &&
      prevReady.products > 0;
    if (!canVerifyLkg) {
      return {
        ok: false,
        armed,
        wrote: false,
        reason: built.reason,
        liveEnabled: false,
        counts: readyCounts(built.doc),
        productMeta,
        refreshMeta,
        doc: built.doc,
        verificationLedgersWritten: false,
        note:
          built.reason === "STAGING_EMPTY"
            ? "Empty staging and no LIVE LKG products — no durable ledger invent."
            : undefined,
      };
    }
    // V51: SOURCE_VERIFIED path independent of publication staging.
    verificationOnly = true;
    stagingBlockReason = built.reason;
  }

  let doc = verificationOnly
    ? JSON.parse(JSON.stringify(prevPublic))
    : built.doc;
  if (verificationOnly) {
    doc.note =
      (doc.note ? String(doc.note) + " | " : "") +
      "V51_VERIFY_ONLY: publication staging blocked (" +
      stagingBlockReason +
      "); product reverify/durable ledgers still run against LIVE LKG.";
    doc.verificationOnly = true;
    doc.stagingBlockReason = stagingBlockReason;
  }

  // Refresh targets must include LIVE LKG keys. Discovery build alone can omit carried
  // products (LKG merge runs later) — without union, MISSING_REFRESH never gets productIds attempts.
  let refreshTargetDoc = null;
  const docKeysN = collectPublishedProductKeys(doc).length;
  const prevLive = prevPublic?.liveEnabled === true && collectPublishedProductKeys(prevPublic).length > 0;
  if (prevLive && docKeysN > 0) {
    refreshTargetDoc = unionPublishedSectionsForRefresh(
      { liveEnabled: true, sections: doc.sections },
      prevPublic,
    );
  } else if (docKeysN > 0) {
    refreshTargetDoc = { liveEnabled: true, sections: doc.sections };
  } else if (prevLive) {
    refreshTargetDoc = prevPublic;
  }
  if (doRefresh && refreshTargetDoc) {
    const refreshed = await phaseObs.timePhase("published_refresh", () => refreshPublishedProductsFromCj({
      env,
      prevPublic: refreshTargetDoc,
      websitePid: WEBSITE_PID,
      pageSize: Number.isFinite(refreshPageSize) ? refreshPageSize : 1000,
      maxPages: Number.isFinite(refreshMaxPages) ? refreshMaxPages : 5,
      refreshCheckpointPath: opts.refreshCheckpointPath,
    }));
    refreshedByKey = refreshed.refreshedByKey;
    coverageLedger = refreshed.coverageLedger || null;
    for (const row of coverageLedger?.rows || []) {
      coverageByKey.set(row.sourceIdentity, row);
    }
    refreshMeta = {
      ...(refreshed.meta || {}),
      mode: env.IU_CJ_OFFERS_MODE || null,
      refreshPageSize: Number.isFinite(refreshPageSize) ? refreshPageSize : 1000,
      refreshMaxPages: Number.isFinite(refreshMaxPages) ? refreshMaxPages : 5,
      coverageSummary: refreshed.meta?.coverage || null,
      refreshTarget: "final_published_catalog",
      cumulative: refreshed.refreshCheckpoint?.cumulative || null,
      rootCauseV37: {
        priorLowCoverage:
          "Scan-window refresh (pageSize×maxPages≈500) against deep catalogs (e.g. totalCount 82k) + refresh checkpoint not restored between runs (always startedOffset=1).",
        fix: "Documented shoppingProducts(productIds) targeted refresh + durable refresh-coverage checkpoint restore/persist.",
      },
    };

    // V38: re-verify productIds misses (scoped retry + omitPartner identity probe). Miss ≠ delete.
    const missKeys = (coverageLedger?.rows || [])
      .filter((r) => r.refreshResult === REFRESH_RESULT.NOT_IN_SCAN_WINDOW)
      .map((r) => ({ advertiserId: r.advertiserId, productId: r.productId }));
    if (missKeys.length && env.IU_CJ_OFFERS_MISS_REVERIFY !== "0") {
      const gqlEnv = {
        pat: env.IU_CJ_PAT || env.CJ_API_PAT || env.CJ_PERSONAL_ACCESS_TOKEN || "",
        publisherCid: String(env.IU_CJ_PUBLISHER_CID || "").trim(),
        websitePid: WEBSITE_PID,
      };
      const titleByKey = new Map();
      for (const sec of doc.sections || []) {
        for (const p of sec.products || []) {
          const k = String(p.advertiserId || "") + "|" + String(p.productId || "");
          if (!titleByKey.has(k)) titleByKey.set(k, p.title || p.name || null);
        }
      }
      const joinedAdvertiserIds = new Set(
        (doc.sections || []).map((s) => String(s.advertiserId || "")).filter(Boolean)
      );
      const re = await phaseObs.timePhase("miss_reverify", () => reverifyMissProductsFromCj({
        missKeys,
        gqlEnv,
        websitePid: WEBSITE_PID,
        refreshedByKey,
        matchedKeys: new Set(refreshedByKey.keys()),
        nowIso,
        titleByKey,
        joinedAdvertiserIds,
      }));
      for (const [k, v] of re.refreshedByKey.entries()) refreshedByKey.set(k, v);
      for (const k of re.matchedKeys) {
        const row = coverageByKey.get(k);
        if (row) {
          coverageByKey.set(k, {
            ...row,
            refreshResult: REFRESH_RESULT.SUCCESSFULLY_REFRESHED,
            refreshReason: "productId_recovered_on_v38_reverify",
            lastSuccessfulRefreshAt: nowIso,
            fetchedAt: nowIso,
          });
        }
      }
      // Rebuild ledger rows/counts after recoveries for honest summary (miss ≠ delete).
      if (coverageLedger?.rows?.length) {
        let successfullyRefreshed = 0;
        let notInScanWindow = 0;
        let notAttempted = 0;
        const rows = coverageLedger.rows.map((r) => {
          const key = publishedCoverageKey(r);
          const cov = coverageByKey.get(key);
          const next = cov
            ? {
                ...r,
                refreshResult: cov.refreshResult,
                refreshReason: cov.refreshReason,
                lastSuccessfulRefreshAt: cov.lastSuccessfulRefreshAt || r.lastSuccessfulRefreshAt,
                fetchedAt: cov.fetchedAt || r.fetchedAt,
              }
            : r;
          if (next.refreshResult === REFRESH_RESULT.SUCCESSFULLY_REFRESHED) successfullyRefreshed += 1;
          else if (next.refreshResult === REFRESH_RESULT.NOT_IN_SCAN_WINDOW) notInScanWindow += 1;
          else notAttempted += 1;
          return next;
        });
        const uniqueTargets = coverageLedger.counts?.uniqueTargets ?? rows.length;
        coverageLedger = {
          ...coverageLedger,
          rows,
          counts: {
            ...(coverageLedger.counts || {}),
            uniqueTargets,
            successfullyRefreshed,
            notInScanWindow,
            notAttempted,
            coveragePct:
              uniqueTargets > 0
                ? Math.round((successfullyRefreshed / uniqueTargets) * 10000) / 100
                : null,
            recoveredOnV38Reverify: (re.meta?.recoveredScoped || 0) + (re.meta?.recoveredIdentityProbe || 0),
          },
        };
        refreshMeta.coverageSummary = {
          ...(refreshMeta.coverageSummary || {}),
          ...coverageLedger.counts,
        };
        // V41: re-feed cumulative AFTER V38 recoveries so horizons track publication success,
        // not only pre-reverify productIds first-pass hits. Keep sourceMatched frozen above.
        try {
          const refreshCpPath =
            opts.refreshCheckpointPath ||
            env.IU_CJ_REFRESH_CHECKPOINT_PATH ||
            path.join(ROOT, "projects", "data", "iu-affiliate-cj-refresh-coverage-v35.json");
          const cpDoc = fs.existsSync(refreshCpPath)
            ? readJson(refreshCpPath, emptyRefreshCheckpointDoc())
            : emptyRefreshCheckpointDoc();
          const successKeys = [...coverageByKey.entries()]
            .filter(([, row]) => row?.refreshResult === REFRESH_RESULT.SUCCESSFULLY_REFRESHED)
            .map(([k]) => k);
          const publishedKeys = (coverageLedger.rows || []).map(
            (r) => publishedCoverageKey(r)
          );
          cpDoc.cumulative = updateCumulativeCoverage(cpDoc.cumulative, {
            nowIso,
            runId: env.GITHUB_RUN_ID || null,
            refreshMode: refreshMeta.refreshMode || REFRESH_MODE.PRODUCT_IDS,
            publishedKeys,
            matchedKeys: successKeys,
            recovered: coverageLedger.counts?.recoveredOnV38Reverify || 0,
          });
          cpDoc.updatedAt = nowIso;
          fs.mkdirSync(path.dirname(refreshCpPath), { recursive: true });
          fs.writeFileSync(refreshCpPath, JSON.stringify(cpDoc, null, 2) + "\n", "utf8");
          refreshMeta.cumulative = cpDoc.cumulative;
          refreshMeta.cumulativeIncludesV38Recoveries = true;
          refreshMeta.coverageReconcile = {
            sourceMatchedFirstPass: coverageLedger.counts?.sourceMatched ?? null,
            successfullyRefreshedAfterReverify: coverageLedger.counts?.successfullyRefreshed ?? null,
            recoveredOnV38Reverify: coverageLedger.counts?.recoveredOnV38Reverify ?? null,
            note: "sourceMatched=raw productIds first-pass; successfullyRefreshed includes V38 recoveries; cumulative updated post-reverify.",
          };
        } catch {
          /* non-fatal */
        }
      }

      const missKeySet = new Set(missKeys.map((m) => m.advertiserId + "|" + m.productId));
      const productsForAudit = [];
      const seenAudit = new Set();
      for (const sec of doc.sections || []) {
        for (const p of sec.products || []) {
          const key = String(p.advertiserId || "") + "|" + String(p.productId || "");
          if (!missKeySet.has(key) || seenAudit.has(key)) continue;
          seenAudit.add(key);
          const cov = coverageByKey.get(key);
          // Always stamp as miss for audit input; probe.recovered drives RECOVERED decision.
          productsForAudit.push({
            ...p,
            sectionKey: sec.sectionKey,
            partnerName: sec.partnerName,
            refreshResult: REFRESH_RESULT.NOT_IN_SCAN_WINDOW,
            refreshReason: "advertiser_productIds_query_miss_not_deleted",
            lastSuccessfulRefreshAt:
              cov?.lastSuccessfulRefreshAt || p.lastSuccessfulRefreshAt || null,
            lastRefreshAttemptAt: nowIso,
          });
        }
      }
      const missPath =
        env.IU_CJ_MISS_AUDIT_PATH ||
        path.join(ROOT, "projects", "data", "iu-affiliate-cj-miss-products-v38.json");
      const prevMiss = fs.existsSync(missPath) ? readJson(missPath, null) : null;
      const prevMissByKey = new Map((prevMiss?.rows || []).map((r) => [r.sourceIdentity, r]));
      const missAudit = buildMissProductAudit({
        products: productsForAudit,
        probeByKey: re.probeByKey,
        prevMissByKey,
        nowIso,
        runId: env.GITHUB_RUN_ID || null,
        snapshotId: nowIso,
        hideAfterHours: Number(env.IU_CJ_MISS_HIDE_AFTER_HOURS || 24),
        hideAfterConsecutiveMisses: Number(env.IU_CJ_MISS_HIDE_AFTER_STREAK || 3),
      });
      try {
        fs.mkdirSync(path.dirname(missPath), { recursive: true });
        fs.writeFileSync(missPath, JSON.stringify(missAudit, null, 2) + "\n", "utf8");
      } catch {
        /* non-fatal */
      }
      refreshMeta.missReverify = re.meta;
      refreshMeta.missAudit = {
        counts: missAudit.counts,
        causes: summarizeMissCauses(missAudit),
        path: missPath,
      };
      // Stash for apply after merge refresh
      refreshMeta._missAudit = missAudit;
    }
  }

  if (refreshedByKey.size > 0 || coverageByKey.size > 0) {
    const appliedRefresh = applyPublishedRefreshToDoc(doc, refreshedByKey, nowIso, coverageByKey);
    doc = appliedRefresh.doc;
    if (refreshMeta) refreshMeta.mergeStats = appliedRefresh.stats;
  }

  if (refreshMeta?._missAudit) {
    const appliedMiss = applyMissDecisionsToDoc(doc, refreshMeta._missAudit);
    doc = appliedMiss.doc;
    refreshMeta.missApplyStats = appliedMiss.stats;
    delete refreshMeta._missAudit;
  }

  // Render-time + sync-time expiry / stale price hide
  const freshApplied = applyFreshnessToOffersDocument(doc, { nowMs: Date.now() });
  doc = freshApplied.doc;
  const offerRetention = applyRetainedOffers(doc, prevPublic, staging, Date.now());
  doc = offerRetention.doc;

  // V36: single authoritative stamp + counts derived from final published occurrences.
  const reconciled = reconcilePublishedProductEvidence({
    doc,
    nowIso,
    snapshotId: nowIso,
    sourceRunId: env.GITHUB_RUN_ID || null,
    refreshRunId: env.GITHUB_RUN_ID || null,
    coverageByKey,
    refreshedByKey,
    targetPassCounts: coverageLedger?.counts || null,
  });
  doc = reconciled.doc;
  if (refreshMeta) {
    refreshMeta.reconcileOk = reconciled.evidence.reconcileOk;
    refreshMeta.publishedCatalog = reconciled.evidence.publishedCatalog;
  }
  if (doc.refreshCoverage) {
    if (refreshMeta?.capacity) doc.refreshCoverage.capacity = refreshMeta.capacity;
    if (refreshMeta?.refreshMode) doc.refreshCoverage.refreshMode = refreshMeta.refreshMode;
    // Never embed full cumulative maps (firstSeenAtByKey / everMatchedUniqueKeys) in public JSON.
    if (refreshMeta?.cumulative) {
      doc.refreshCoverage.cumulative = leanCumulativeCoverageForPublic(refreshMeta.cumulative);
    }
    if (refreshMeta?.rootCauseV37) doc.refreshCoverage.rootCauseV37 = refreshMeta.rootCauseV37;
    if (refreshMeta?.scanSamples) doc.refreshCoverage.scanSamples = refreshMeta.scanSamples;
    if (refreshMeta?.missAudit) doc.refreshCoverage.missAudit = refreshMeta.missAudit;
    if (refreshMeta?.missReverify) doc.refreshCoverage.missReverify = refreshMeta.missReverify;
  }
  let nextReady = readyCounts(doc);

  // V51: staging empty/outage must not block SOURCE_VERIFIED durable ledgers when LIVE LKG exists.
  if (verificationOnly) {
    const ledgerWrite = writeDurableVerificationLedgers({
      dataDir,
      env,
      doc,
      prevPublic,
      coverageByKey,
      refreshedByKey,
      productMeta,
      nowIso: new Date().toISOString(),
      evidenceClass: "VERIFY_ONLY_LKG",
      publicationGate: "STAGING_BLOCKED_LEDGER_ONLY",
    });
    console.log(
      JSON.stringify({
        IU_CJ_V51_VERIFY_ONLY: "OK",
        stagingBlockReason,
        durableWrite: ledgerWrite.ok,
        durablePrice: ledgerWrite.durableDoc?.counts || null,
        durableReadProof: ledgerWrite.durableReadProof || null,
        reverify: ledgerWrite.reverifyDoc?.counts || null,
        identity: ledgerWrite.identityDoc?.accounting || null,
      })
    );
    const auditPath = path.join(dataDir, "iu-affiliate-cj-offers-sync-audit-v1.json");
    fs.writeFileSync(
      auditPath,
      JSON.stringify(
        {
          at: new Date().toISOString(),
          armed,
          liveWanted,
          wrote: false,
          reason:
            stagingBlockReason === "STAGING_EMPTY"
              ? "STAGING_EMPTY_VERIFY_ONLY"
              : "API_OUTAGE_VERIFY_ONLY",
          verificationOnly: true,
          verificationLedgersWritten: ledgerWrite.ok === true,
          stagingBlockReason,
          counts: nextReady,
          prevReady,
          productMeta,
          refreshMeta,
          durableReadProof: ledgerWrite.durableReadProof || null,
        },
        null,
        2
      ) + "\n",
      "utf8"
    );
    return {
      ok: false,
      armed,
      wrote: false,
      reason:
        stagingBlockReason === "STAGING_EMPTY"
          ? "STAGING_EMPTY_VERIFY_ONLY"
          : "API_OUTAGE_VERIFY_ONLY",
      liveEnabled: false,
      counts: nextReady,
      prevReady,
      productMeta,
      refreshMeta,
      verificationLedgersWritten: ledgerWrite.ok === true,
      durableReadProof: ledgerWrite.durableReadProof || null,
      reverifyCounts: ledgerWrite.reverifyDoc?.counts || null,
      doc,
      auditPath,
    };
  }

  const keepLive =
    armed &&
    prevPublic?.liveEnabled === true &&
    nextReady.total > 0 &&
    !liveWanted;
  if ((liveWanted && armed) || keepLive) {
    doc = {
      ...doc,
      liveEnabled: true,
      note: keepLive
        ? "KEEP_LIVE: rebuilt from CJ staging; previous public was liveEnabled=true."
        : "LIVE offers/coupons/products from CJ staging (+ optional shoppingProducts sample). publicationReady items only.",
    };
  }

  // Refuse empty LIVE wipe of prior non-empty public catalog.
  if (armed && liveWanted && prevReady.total > 0 && nextReady.total === 0) {
    return {
      ok: false,
      armed,
      wrote: false,
      reason: "EMPTY_OFFERS_REGRESSION_KEEP_LKG",
      liveEnabled: false,
      counts: nextReady,
      prevReady,
      productMeta,
    };
  }

  // V30.1: refuse product-catalog wipe when prior LIVE had products but rebuild fetched none
  // (e.g. GraphQL http_400 on all partners). Coupons/actions alone must not overwrite product LKG.
  if (
    armed &&
    prevPublic?.liveEnabled === true &&
    prevReady.products > 0 &&
    nextReady.products === 0 &&
    (productMeta?.partnersError > 0 || productMeta?.sourceProductsFetched === 0)
  ) {
    return {
      ok: false,
      armed,
      wrote: false,
      reason: "PRODUCT_FETCH_REGRESSION_KEEP_LKG",
      liveEnabled: false,
      counts: nextReady,
      prevReady,
      productMeta,
      note: "Product source fetch failed or empty while prior LIVE had products — keep LKG, do not promote.",
    };
  }

  // V51.8-c2/c3: incomplete discovery/presentation windows must not erase LIVE identities.
  // Merge previous LIVE products classified as NOT_YET_SEEN / HOLD / UNKNOWN before promote.
  let publicationDelta = null;
  let publicationRestore = null;
  let shrinkageGate = null;
  let identityChurnGate = null;
  let lkgGrowthGate = null;
  let publicPopulationGate = null;
  let durableCatalogMeta = null;
  let durableCatalogEnded = new Set();
  let durableCatalogRevoked = new Set();
  let durableCatalogIncomplete = new Set();
  if (prevPublic?.liveEnabled === true && prevReady.products > 0) {
    const incompleteAdvertisers = new Set();
    const fetchedAdvertisers = new Set();
    const endedAdvertisers = new Set();
    const revokedAdvertisers = new Set();
    for (const row of productMeta?.partnerFetch ||
      productMeta?.partnerFetchErrorCases ||
      productMeta?.partnerFetchSample ||
      []) {
      const id = String(row.advertiserId || "");
      if (!id) continue;
      fetchedAdvertisers.add(id);
      if (row.complete !== true || row.stoppedEarlyForBudget === true) incompleteAdvertisers.add(id);
      const st = String(row.accountStatus || row.status || row.relationshipStatus || "").toUpperCase();
      if (st === "ENDED" || st === "LEFT" || st === "DECLINED") endedAdvertisers.add(id);
      if (st === "REVOKED" || st === "NO_PERMISSION") revokedAdvertisers.add(id);
    }
    for (const id of Object.keys(productMeta?.funnelFetchMeta || {})) {
      fetchedAdvertisers.add(String(id));
      const fm = productMeta.funnelFetchMeta[id];
      if (fm && (fm.error || Number(fm.fetched || 0) < Number(fm.totalCount || 0))) {
        incompleteAdvertisers.add(String(id));
      }
    }
    const missByKey = new Map();
    try {
      const missPath = path.join(dataDir, "iu-affiliate-cj-miss-products-v38.json");
      const missDoc = fs.existsSync(missPath) ? readJson(missPath, null) : null;
      for (const r of missDoc?.rows || []) {
        if (r?.sourceIdentity) missByKey.set(String(r.sourceIdentity), r);
      }
    } catch {
      // miss ledger optional for merge classification
    }
    // Source-seen keys must be available BEFORE LKG classify so presentation-deferred
    // identities are NOT_YET_SEEN (carry) instead of SOURCE_STALE (drop).
    const sourceVerifiedKeys = new Set(productMeta?.sourceVerifiedIdentityKeys || []);
    for (const sp of sourceProducts || []) {
      const k = compoundProductKey(sp.advertiserId, sp.productId, sp.productVariant);
      if (k !== "|") sourceVerifiedKeys.add(k);
    }
    for (const p of products || []) {
      const k = compoundProductKey(p.advertiserId, p.productId, p.productVariant);
      if (k !== "|") sourceVerifiedKeys.add(k);
    }
    for (const r of productMeta?.fetchedIdentityRows || []) {
      const k = compoundProductKey(r.advertiserId, r.productId, r.productVariant);
      if (k !== "|") sourceVerifiedKeys.add(k);
    }
    const classifyOpts = {
      incompleteAdvertisers,
      fetchedAdvertisers,
      endedAdvertisers,
      revokedAdvertisers,
      missByKey,
      sourceSeenKeys: sourceVerifiedKeys,
      nowIso: new Date().toISOString(),
      staleAfterHours: Number(env.IU_CJ_OFFERS_LKG_STALE_HOURS) || 72,
      incompleteHoldAfterHours: Number(env.IU_CJ_OFFERS_LKG_INCOMPLETE_HOLD_HOURS) || 720,
      maxAgeHoldPerRun: Number(env.IU_CJ_OFFERS_LKG_MAX_AGE_HOLD_PER_RUN) || 25,
    };
    publicationDelta = buildPublicationDeltaLedger(prevPublic, doc, classifyOpts);
    if (publicationDelta.removedCount > 0) {
      const merged = mergeLkgPublishedProducts(doc, prevPublic, classifyOpts);
      doc = merged.doc;
      publicationRestore = {
        carried: merged.carried,
        blocked: merged.blocked,
        heldPublic: merged.heldPublic,
        publicEligibleCarried: merged.publicEligibleCarried,
        uniqueAfter: merged.uniqueAfter,
        publicEligibleAfter: merged.publicEligibleAfter,
        decisionsSample: (merged.decisions || []).slice(0, 40),
      };
      nextReady = readyCounts(doc);
    }
    // V51.8: one-shot unauthorized-loss recovery from trusted older LIVE public (git ref / path).
    // Restores identities already dropped from current prevPublic that still classify as carry
    // (e.g. presentation-deferred sourceSeen). Does NOT invent unverified products.
    const recoveryPath = String(env.IU_CJ_OFFERS_LKG_RECOVERY_PUBLIC_PATH || "").trim();
    if (recoveryPath && fs.existsSync(recoveryPath)) {
      const recoveryPrev = readJson(recoveryPath, null);
      if (recoveryPrev?.liveEnabled === true) {
        const recovered = mergeLkgPublishedProducts(doc, recoveryPrev, {
          ...classifyOpts,
          recoveryMode: true,
        });
        doc = recovered.doc;
        if (!publicationRestore) publicationRestore = {};
        publicationRestore.unauthorizedLossRecovery = {
          path: recoveryPath,
          carried: recovered.carried,
          blocked: recovered.blocked,
          heldPublic: recovered.heldPublic,
          publicEligibleCarried: recovered.publicEligibleCarried,
          uniqueAfter: recovered.uniqueAfter,
          publicEligibleAfter: recovered.publicEligibleAfter,
        };
        nextReady = readyCounts(doc);
      }
    }
    // V51.8-c5: attempt HOLD → PUBLICATION_ELIGIBLE when identity is in current source window.
    const released = releaseLkgHoldsAgainstSource(doc, sourceVerifiedKeys, {
      endedAdvertisers,
      revokedAdvertisers,
    });
    doc = released.doc;
    if (publicationRestore) {
      publicationRestore.holdReverify = released.progress;
      publicationRestore.publicEligibleAfter = released.publicEligibleAfter;
      publicationRestore.heldPublic = released.progress.LKG_REMAINING_HOLD;
      publicationRestore.holdSummary = summarizeLkgHoldProgress(doc);
    } else if (released.progress.LKG_RELEASED_TO_PUBLIC > 0 || released.progress.LKG_HOLD_TOTAL > 0) {
      publicationRestore = {
        carried: 0,
        blocked: 0,
        heldPublic: released.progress.LKG_REMAINING_HOLD,
        holdReverify: released.progress,
        publicEligibleAfter: released.publicEligibleAfter,
        holdSummary: summarizeLkgHoldProgress(doc),
      };
    }

    // V51.8: post-LKG MISSING_REFRESH attempt ledger (productIds). Covers keys restored after
    // pre-merge refresh union, plus any residual stale carries.
    {
      const attemptPat =
        env.IU_CJ_PAT || env.CJ_API_PAT || env.CJ_PERSONAL_ACCESS_TOKEN || "";
      const attemptPublisher = String(env.IU_CJ_PUBLISHER_CID || "").trim();
      const attemptEnabled = env.IU_CJ_OFFERS_MISSING_REFRESH_ATTEMPT !== "0" && Boolean(attemptPat);
      if (attemptEnabled) {
      const attemptGql = {
        pat: attemptPat,
        publisherCid: attemptPublisher,
        websitePid: WEBSITE_PID,
      };
      const incompleteIds = [...(incompleteAdvertisers || [])].map(String);
      const emptyIds = [];
      try {
        const contPath = path.join(dataDir, "iu-affiliate-cj-feed-continuation-v47.json");
        if (fs.existsSync(contPath)) {
          const contDoc = readJson(contPath, null);
          for (const p of contDoc?.partners || []) {
            if (p?.emptyApi === true && p.advertiserId) emptyIds.push(String(p.advertiserId));
          }
        }
      } catch {
        /* non-fatal */
      }
      const retryQueuePath = path.join(dataDir, RETRY_QUEUE_FILENAME);
      const priorRetryQueue = readRetryQueueFile(retryQueuePath);
      const attemptRun = await runMissingRefreshAttemptsOnOffersDoc(doc, {
        gqlEnv: attemptGql.pat ? attemptGql : null,
        websitePid: WEBSITE_PID,
        emptyApiAdvertiserIds: emptyIds,
        incompleteAdvertiserIds: incompleteIds,
        joinedAdvertiserIds: new Set(
          (doc.sections || []).map((s) => String(s.advertiserId || "")).filter(Boolean),
        ),
        source: "post_lkg_merge",
        applyToDoc: true,
        runId: env.GITHUB_RUN_ID || null,
        refreshedByKey,
        retryQueue: priorRetryQueue,
      });
      doc = attemptRun.doc;
      for (const [k, v] of attemptRun.refreshedByKey.entries()) refreshedByKey.set(k, v);
      nextReady = readyCounts(doc);
      const attemptPath = path.join(
        dataDir,
        "iu-affiliate-cj-lkg-missing-refresh-attempts-v51-8.json",
      );
      try {
        fs.mkdirSync(dataDir, { recursive: true });
        fs.writeFileSync(attemptPath, JSON.stringify(attemptRun.ledger, null, 2) + "\n", "utf8");
        if (attemptRun.retryQueue) {
          fs.writeFileSync(
            retryQueuePath,
            JSON.stringify(attemptRun.retryQueue, null, 2) + "\n",
            "utf8",
          );
        }
      } catch {
        /* non-fatal */
      }
      if (!publicationRestore) publicationRestore = {};
      publicationRestore.missingRefreshAttempts = {
        path: "projects/data/iu-affiliate-cj-lkg-missing-refresh-attempts-v51-8.json",
        retryQueuePath: "projects/data/" + RETRY_QUEUE_FILENAME,
        targetCount: attemptRun.ledger?.targetCount ?? 0,
        byStatus: attemptRun.ledger?.byStatus || null,
        queueMerge: attemptRun.ledger?.queueMerge || null,
        retryQueueCounts: attemptRun.retryQueue?.counts || null,
        applyStats: attemptRun.applyStats || null,
        reverifyMeta: attemptRun.meta || null,
      };
      if (refreshMeta) {
        refreshMeta.missingRefreshAttempts = publicationRestore.missingRefreshAttempts;
      }
      console.log(
        JSON.stringify({
          IU_CJ_MISSING_REFRESH_ATTEMPTS: "OK",
          targetCount: attemptRun.ledger?.targetCount ?? 0,
          byStatus: attemptRun.ledger?.byStatus || null,
          applyStats: attemptRun.applyStats || null,
        }),
      );

      // Individual re-verify of CJ_FEED_API_EMPTY partners (1-page probe).
      if (env.IU_CJ_OFFERS_EMPTY_FEED_REPROBE !== "0" && emptyIds.length > 0) {
        const reprobe = await reprobeEmptyFeedPartners({
          partners: emptyIds.map((advertiserId) => ({ advertiserId })),
          gqlEnv: attemptGql.pat ? attemptGql : null,
        });
        const reprobePath = path.join(dataDir, "iu-affiliate-cj-empty-feed-reprobe-v51-8.json");
        try {
          fs.writeFileSync(reprobePath, JSON.stringify(reprobe, null, 2) + "\n", "utf8");
        } catch {
          /* non-fatal */
        }
        publicationRestore.emptyFeedReprobe = {
          path: "projects/data/iu-affiliate-cj-empty-feed-reprobe-v51-8.json",
          targetCount: reprobe.targetCount,
          byStatus: reprobe.byStatus,
        };
        console.log(
          JSON.stringify({
            IU_CJ_EMPTY_FEED_REPROBE: "OK",
            targetCount: reprobe.targetCount,
            byStatus: reprobe.byStatus,
          }),
        );
      }
      }
    }

    // V51.8-maint: preserve last-known availability when current source omits the field.
    // Prefer previous LIVE; else durable recognized availability within freshness TTL.
    const durableCatalogPathForAvail = path.join(
      dataDir,
      "iu-affiliate-cj-durable-catalog-v51.json"
    );
    const priorDurableForAvail = fs.existsSync(durableCatalogPathForAvail)
      ? readJson(durableCatalogPathForAvail, null)
      : null;
    const availabilityBackfill = backfillAvailabilityFromPrevious(doc, prevPublic, {
      durableCatalog: priorDurableForAvail,
      maxAgeHours: Number(env.IU_CJ_AVAIL_BACKFILL_MAX_AGE_HOURS) || 24,
      nowMs: Date.now(),
    });
    if (!publicationRestore) publicationRestore = {};
    publicationRestore.availabilityBackfill = availabilityBackfill

    // V51.8-post-pub: HOLD confirmed OOS / empty / unrecognized availability before growth.
    const availabilityHolds = applyAvailabilityPublicationHolds(doc, {
      failClosedNullAvailability: false,
    });
    publicationRestore.availabilityHolds = availabilityHolds;

    // V51.8-safe-pub: cap NEW public identities to per-run ∩ cumulative growth budget.
    // Does not raise limits; prevents exceptional +47% candidates and batching bypass.
    // V51.8-maint: missing/empty/corrupt/zero-while-LIVE ledger is fail-closed (#13843).
    const growthBudgetPath = path.join(dataDir, "iu-affiliate-cj-public-growth-budget-v51.json");
    const rawGrowthLedger = fs.existsSync(growthBudgetPath)
      ? readJson(growthBudgetPath, null)
      : null;
    const maxCum = Number(env.IU_CJ_OFFERS_MAX_LKG_GROWTH_ABS) || 500;
    const resolvedGrowth = resolvePublicGrowthBudgetLedger(rawGrowthLedger, {
      nowIso: new Date().toISOString(),
      liveEnabled: prevPublic?.liveEnabled === true,
      baselineLiveUnique: collectPublicEligibleProductMap(prevPublic).size,
      baselineSnapshotAt: prevPublic?.updatedAt || null,
      baselineSnapshotId: prevPublic?.snapshotId || null,
      maxCumulativeAbs: maxCum,
    });
    let growthLedger = resolvedGrowth.ledger;
    // Uncapped requires BOTH Actions gate "1" AND EXECUTE arm (IU_CJ_GROWTH_ACTIVATION_ARMED=1).
    // Gate alone never unlocks. Never commit uncapped "1".
    const { resolveEffectiveUncappedGrowth } = await import(
      "./iu-cj-affiliate-phase3z-safe-autonomous-growth-v51-8.mjs"
    );
    const growthMode = resolveEffectiveUncappedGrowth({ env });
    const uncappedMode = growthMode.effectiveUncapped === true;
    const growthApplied = applyPublicGrowthBudget(doc, prevPublic, {
      uncappedMode,
      maxAllowedNew: growthMode.maxAllowedNew,
      maxGrowthAbs: Number(env.IU_CJ_OFFERS_MAX_LKG_GROWTH_ABS) || 500,
      maxGrowthRatio: Number(env.IU_CJ_OFFERS_MAX_LKG_GROWTH_RATIO) || 0.2,
      surgeRatio: Number(env.IU_CJ_OFFERS_UNCAPPED_SURGE_RATIO) || 0.5,
      preferredCurrency: String(env.IU_CJ_OFFERS_PUBLIC_PREFERRED_CURRENCY || "CZK"),
      cumulativeAddedSinceBaseline: Number(growthLedger.cumulativeAddedSinceBaseline) || 0,
      maxCumulativeAbs:
        Number(growthLedger.maxCumulativeAbs) ||
        Number(env.IU_CJ_OFFERS_MAX_LKG_GROWTH_ABS) ||
        500,
    });
    doc = growthApplied.doc;
    growthLedger = applyCumulativeGrowthLedger(growthLedger, {
      nowIso: new Date().toISOString(),
      keptNewCount: 0, // commit cumulative only after successful promote write
      baselineLiveUnique: growthApplied.prevPublicEligible,
      baselineSnapshotAt: prevPublic?.updatedAt || null,
      baselineSnapshotId: prevPublic?.snapshotId || null,
      decision: growthApplied.doc.publicGrowthBudget || null,
      exceptionalCandidate:
        growthApplied.deferredNew.length > 0
          ? {
              at: new Date().toISOString(),
              deferredNew: growthApplied.deferredNew.length,
              keptNew: growthApplied.keptNew.length,
              reason: "EXCEPTIONAL_GROWTH_REQUIRES_OWNER_OR_CUMULATIVE_UNLOCK",
            }
          : growthLedger.exceptionalCandidate || null,
      runId: env.GITHUB_RUN_ID || null,
    });
    if (resolvedGrowth.failClosed) {
      growthLedger.failClosed = growthLedger.failClosed || {
        at: new Date().toISOString(),
        reason: resolvedGrowth.reason,
        incidentClass: "GROWTH_LEDGER_FAIL_CLOSED",
      };
      // Hard stop: never promote NEW identities under fail-closed ledger.
      if (growthApplied.keptNew.length > 0) {
        throw new Error(
          "GROWTH_LEDGER_FAIL_CLOSED_BLOCKED_NEW_IDENTITIES:" + resolvedGrowth.reason
        );
      }
    }
    // Persist ledger decision snapshot (cumulativeAdded advances only on successful write below).
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(growthBudgetPath, JSON.stringify(growthLedger, null, 2) + "\n", "utf8");
    } catch {
      // best-effort
    }
    // Hook: FULL deferred-new identity keys → keys-only sidecar (+ jsonl.gz).
    // Offers JSON keeps sample only (never embed ~300k keys into Pages).
    // Does NOT unlock growth / never arms uncapped.
    try {
      const deferredPersist = await persistDeferredNewKeys(growthApplied.deferredNew, {
        dataDir,
        reason:
          growthApplied.budget?.cumulativeRemaining <= 0
            ? "CUMULATIVE_BUDGET_EXHAUSTED"
            : "PER_RUN_GROWTH_BUDGET",
        budget: growthApplied.budget,
        preferredCurrency: String(env.IU_CJ_OFFERS_PUBLIC_PREFERRED_CURRENCY || "CZK"),
        runId: env.GITHUB_RUN_ID || null,
        catalogGeneration: env.IU_CJ_CATALOG_GENERATION || "UNKNOWN",
        nowIso: new Date().toISOString(),
      });
      if (!publicationRestore) publicationRestore = {};
      publicationRestore.deferredNewLedgerPath = deferredPersist.ledgerPath;
      publicationRestore.deferredNewLedgerCount = deferredPersist.keyCount;
      publicationRestore.deferredNewKeysJsonlGzPath = deferredPersist.jsonlGzPath;
      publicationRestore.deferredNewKeysMetaPath = deferredPersist.metaPath;
      publicationRestore.deferredNewKeysPersistedSidecar = true;
      if (growthApplied.doc?.publicGrowthBudget && typeof growthApplied.doc.publicGrowthBudget === "object") {
        Object.assign(growthApplied.doc.publicGrowthBudget, deferredPersist.publicGrowthBudgetPatch);
      }
    } catch {
      // best-effort; never block promote on sidecar IO
      try {
        // Fallback: legacy fat-in-memory document only if keys-only writer failed early.
        const deferredLedgerPath = path.join(dataDir, DEFERRED_NEW_LEDGER_FILENAME);
        const ledgerDoc =
          growthApplied.deferredLedger ||
          buildDeferredNewLedgerDocument(growthApplied.deferredNew, {
            reason:
              growthApplied.budget?.cumulativeRemaining <= 0
                ? "CUMULATIVE_BUDGET_EXHAUSTED"
                : "PER_RUN_GROWTH_BUDGET",
            budget: growthApplied.budget,
            preferredCurrency: String(env.IU_CJ_OFFERS_PUBLIC_PREFERRED_CURRENCY || "CZK"),
            runId: env.GITHUB_RUN_ID || null,
          });
        // Prefer keys-only shape even in fallback (drop entries to avoid OOM/99MB omit).
        const keysOnly = {
          schema: ledgerDoc.schema,
          updatedAt: ledgerDoc.updatedAt,
          runId: ledgerDoc.runId,
          catalogGeneration: ledgerDoc.catalogGeneration,
          deferredNewCount: Array.isArray(ledgerDoc.keys) ? ledgerDoc.keys.length : 0,
          reason: ledgerDoc.reason,
          preferredCurrency: ledgerDoc.preferredCurrency,
          budget: ledgerDoc.budget,
          keys: Array.isArray(ledgerDoc.keys) ? ledgerDoc.keys : [],
          keysOnly: true,
          sampleOnlyInOffers: true,
          evidenceCompleteness: "FULL_KEYS",
        };
        fs.mkdirSync(dataDir, { recursive: true });
        fs.writeFileSync(deferredLedgerPath, JSON.stringify(keysOnly, null, 2) + "\n", "utf8");
        if (!publicationRestore) publicationRestore = {};
        publicationRestore.deferredNewLedgerPath = deferredLedgerPath;
        publicationRestore.deferredNewLedgerCount = keysOnly.deferredNewCount;
      } catch {
        // swallow
      }
    }
    if (!publicationRestore) publicationRestore = {};
    publicationRestore.publicGrowthBudget = growthApplied.doc.publicGrowthBudget || null;
    publicationRestore.publicEligibleAfter = growthApplied.publicEligibleAfter;
    publicationRestore.keptNew = growthApplied.keptNew.length;
    publicationRestore.deferredNew = growthApplied.deferredNew.length;
    publicationRestore.growthLedgerResolve = {
      failClosed: resolvedGrowth.failClosed === true,
      reason: resolvedGrowth.reason,
    };
    publicationRestore.identityReconcile = reconcilePublicationProposedVsPublished({
      publicationDelta,
      publicationRestore,
      publicGrowthBudget: growthApplied.doc.publicGrowthBudget || null,
      nowIso: new Date().toISOString(),
    });

    nextReady = readyCounts(doc);
    const lkgMerged = Number(publicationRestore?.carried || 0) > 0;
    const prevPublicEligibleN = collectPublicEligibleProductMap(prevPublic).size;
    const nextPublicEligibleN = collectPublicEligibleProductMap(doc).size;
    shrinkageGate = evaluateProductShrinkageGate(prevPublic, doc, {
      lkgMerged,
      maxDropAbs: Number(env.IU_CJ_OFFERS_MAX_UNIQUE_DROP_ABS) || 50,
      maxDropRatio: Number(env.IU_CJ_OFFERS_MAX_UNIQUE_DROP_RATIO) || 0.03,
    });
    identityChurnGate = evaluateIdentityChurnGate(publicationDelta || {}, {
      lkgMerged,
      feedsComplete: incompleteAdvertisers.size === 0,
      maxChurnRatio: Number(env.IU_CJ_OFFERS_MAX_IDENTITY_CHURN_RATIO) || 0.25,
      maxGrowthAbs: Number(env.IU_CJ_OFFERS_MAX_LKG_GROWTH_ABS) || 500,
      // After applyPublicGrowthBudget — window net must not block DEFERRED_NEW-absorbed runs.
      growthBudgetApplied: true,
      publicEligibleNetGrowth: nextPublicEligibleN - prevPublicEligibleN,
    });
    lkgGrowthGate = evaluateLkgGrowthGate(
      publicationDelta?.prevUnique || 0,
      publicationRestore?.uniqueAfter != null
        ? publicationRestore.uniqueAfter
        : collectUniqueProductMap(doc).size,
      {
        maxGrowthAbs: Number(env.IU_CJ_OFFERS_MAX_LKG_GROWTH_ABS) || 500,
        maxGrowthRatio: Number(env.IU_CJ_OFFERS_MAX_LKG_GROWTH_RATIO) || 0.2,
        carried: Number(publicationRestore?.carried) || 0,
        heldPublic: Number(publicationRestore?.heldPublic) || 0,
        addedCount: Number(publicationDelta?.addedCount) || 0,
        publicEligibleAfter:
          publicationRestore?.publicEligibleAfter != null
            ? publicationRestore.publicEligibleAfter
            : nextPublicEligibleN,
        prevPublicEligible: prevPublicEligibleN,
      }
    );
    publicPopulationGate = evaluatePublicPopulationGates(prevPublic, doc, {
      incompleteFeeds: incompleteAdvertisers.size > 0,
      maxDropAbs: Number(env.IU_CJ_OFFERS_MAX_UNIQUE_DROP_ABS) || 50,
      maxDropRatio: Number(env.IU_CJ_OFFERS_MAX_UNIQUE_DROP_RATIO) || 0.03,
      maxGrowthAbs: Number(env.IU_CJ_OFFERS_MAX_LKG_GROWTH_ABS) || 500,
      maxGrowthRatio: Number(env.IU_CJ_OFFERS_MAX_LKG_GROWTH_RATIO) || 0.2,
    });
    if (publicationRestore) publicationRestore.publicPopulationGate = publicPopulationGate;
    durableCatalogEnded = endedAdvertisers;
    durableCatalogRevoked = revokedAdvertisers;
    durableCatalogIncomplete = incompleteAdvertisers;
  }

  // Persist durable catalog BEFORE publication-gate refusal so schedule KEEP_LIVE
  // still retains catalog/checkpoints when public promote is refused.
  const durableCatalogPathEarly = path.join(dataDir, "iu-affiliate-cj-durable-catalog-v51.json");
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    // V51.8 scale: tip + HOLD/cold shards. Load full identity set (tip∪shards) before merge.
    let priorDurable = null;
    const priorLoaded = loadDurableCatalogFromDir(dataDir);
    if (priorLoaded.ok && priorLoaded.doc?.products) {
      priorDurable = priorLoaded.doc;
    } else if (fs.existsSync(durableCatalogPathEarly)) {
      // Legacy tip-only fallback when load fails without shards listed.
      priorDurable = readJson(durableCatalogPathEarly, null);
    }
    if (!priorDurable?.products && prevPublic?.sections) {
      priorDurable = seedDurableCatalogFromOffersPublic(prevPublic, {
        nowIso: new Date().toISOString(),
      }).doc;
    }
    if (prevPublic?.sections) {
      priorDurable = retainMissingPublicSnapshotIdentities(priorDurable, prevPublic, {
        nowIso: new Date().toISOString(),
      }).doc;
    }
    const sourceRowsForCatalog = [];
    for (const sp of sourceProducts || []) sourceRowsForCatalog.push(sp);
    for (const p of products || []) sourceRowsForCatalog.push(p);
    for (const sec of doc.sections || []) {
      for (const p of sec.products || []) {
        if (!p || p.publicationReady === false) continue;
        if (p.freshnessStatus === "SOURCE_VERIFIED" || p.lkgCarried !== true) {
          sourceRowsForCatalog.push(p);
        }
      }
    }
    const livePublicKeys = new Set(collectPublicEligibleProductMap(prevPublic || {}).keys());
    const durableMerge = mergeIntoDurableCatalog(priorDurable, sourceRowsForCatalog, {
      nowIso: new Date().toISOString(),
      incompleteAdvertisers: durableCatalogIncomplete,
      endedAdvertisers: durableCatalogEnded,
      revokedAdvertisers: durableCatalogRevoked,
      staleAfterHours: Number(env.IU_CJ_OFFERS_LKG_STALE_HOURS) || 72,
      livePublicKeys,
    });
    // V51.8: minify + HOLD strip; if tip still over hard max → spill cold/HOLD to shards.
    // Never throw OVER_GITHUB_LIMIT for size alone when spill keeps tip under hard max.
    const published = publishDurableCatalogAtomic(dataDir, durableMerge.doc, {
      nowIso: new Date().toISOString(),
      hardMaxBytes: DURABLE_CATALOG_GIT_HARD_MAX_BYTES,
    });
    if (!published.ok) {
      throw new Error(
        published.error ||
          `DURABLE_CATALOG_PUBLISH_FAILED reason=${published.reason} tipBytes=${published.tipBytes || "n/a"}`
      );
    }
    durableCatalogMeta = {
      ok: true,
      path: "projects/data/iu-affiliate-cj-durable-catalog-v51.json",
      bytes: published.tipBytes,
      softOk: published.softOk,
      compactActions: published.compactActions || [],
      generation: published.generation,
      shardCount: published.shardCount,
      spilled: published.spilled === true,
      tipSha256: published.tipSha256 || null,
      identityCount: published.identityCount,
      stats: durableMerge.stats,
      lastMerge: durableMerge.doc.lastMerge || null,
    };
    console.log(
      JSON.stringify({
        IU_CJ_DURABLE_CATALOG_WRITE: "OK",
        bytes: published.tipBytes,
        softOk: published.softOk,
        generation: published.generation,
        shardCount: published.shardCount,
        spilled: published.spilled === true,
        compactActions: published.compactActions || [],
        ...durableCatalogMeta.stats,
      })
    );
  } catch (e) {
    durableCatalogMeta = {
      ok: false,
      path: "projects/data/iu-affiliate-cj-durable-catalog-v51.json",
      error: String(e && e.stack ? e.stack : e).slice(0, 500),
    };
    console.error(JSON.stringify({ IU_CJ_DURABLE_CATALOG_WRITE: "FAIL", error: durableCatalogMeta.error }));
  }

  if (
    armed &&
    prevPublic?.liveEnabled === true &&
    prevReady.products > 0 &&
    shrinkageGate &&
    identityChurnGate &&
    lkgGrowthGate &&
    publicPopulationGate &&
    (!shrinkageGate.ok || !identityChurnGate.ok || !lkgGrowthGate.ok || !publicPopulationGate.ok)
  ) {
    const gateReason = !shrinkageGate?.ok
      ? shrinkageGate.reason
      : !identityChurnGate?.ok
        ? identityChurnGate.reason
        : !lkgGrowthGate?.ok
          ? lkgGrowthGate.reason
          : publicPopulationGate.reason;
    const auditPathGate = path.join(dataDir, "iu-affiliate-cj-offers-sync-audit-v1.json");
    const gateAudit = {
      at: new Date().toISOString(),
      armed,
      liveWanted,
      liveEnabled: false,
      reason: gateReason,
      wrote: false,
      promoteRefused: true,
      durableCatalog: durableCatalogMeta,
      counts: nextReady,
      prevReady,
      productMeta,
      publicationDelta: publicationDelta
        ? {
            prevUnique: publicationDelta.prevUnique,
            nextUnique: publicationDelta.nextUnique,
            removedCount: publicationDelta.removedCount,
            addedCount: publicationDelta.addedCount,
            netUnique: publicationDelta.netUnique,
            removedByClass: publicationDelta.removedByClass,
            semantics: publicationDelta.semantics || null,
          }
        : null,
      identityReconcile: publicationRestore?.identityReconcile || null,
      publicationRestore,
      shrinkageGate,
      identityChurnGate,
      lkgGrowthGate,
      publicPopulationGate,
      note: "Publication safety gate refused promote; durable catalog still written.",
    };
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(auditPathGate, JSON.stringify(gateAudit, null, 2) + "\n", "utf8");
    } catch {
      // audit best-effort
    }
    return {
      // ok:true so workflow persist/upload steps still run (exit 0 when armed).
      ok: true,
      armed,
      wrote: false,
      promoteRefused: true,
      reason: gateReason,
      liveEnabled: false,
      counts: nextReady,
      prevReady,
      productMeta,
      publicationDelta,
      publicationRestore,
      shrinkageGate,
      identityChurnGate,
      lkgGrowthGate,
      publicPopulationGate,
      durableCatalog: durableCatalogMeta,
      auditPath: auditPathGate,
      note: "Publication safety gate refused promote (shrinkage / identity churn / LKG growth / public population); durable catalog retained.",
    };
  }

  // Refuse arming LIVE with zero ready items (transparent zero, not false success).
  if (armed && liveWanted && nextReady.total === 0) {
    return {
      ok: false,
      armed,
      wrote: false,
      reason: "ZERO_PUBLICATION_READY_REFUSED",
      liveEnabled: false,
      counts: nextReady,
      productMeta,
      rejectReasons: built.rejectReasons,
    };
  }

  // V51.8: recompute stats from final sections after LKG/growth/hold mutations.
  // Without this, stats.products/uniqueProducts stayed inflated vs actual rows
  // (prod showed 6709 stats vs 2824 section placements after #13933).
  {
    const honest = computeHonestOffersStats(doc.sections || [], {
      crossCategoryOfferPlacements: doc.stats?.crossCategoryOfferPlacements,
    });
    const unique = new Set();
    const uniquePublic = new Set();
    const lkgUnique = new Set();
    const lkgHoldUnique = new Set();
    let productsPublicEligible = 0;
    for (const sec of doc.sections || []) {
      for (const p of sec.products || []) {
        const k = finalSectionProductKey(p);
        if (k === "|") continue;
        if (p.lkgCarried === true) lkgUnique.add(k);
        if (p.lkgPublicHold === true || p.hideAsCurrent === true) lkgHoldUnique.add(k);
        if (p?.publicationReady === false) continue;
        unique.add(k);
        if (isPublicOfferEligible(p)) {
          productsPublicEligible += 1;
          uniquePublic.add(k);
        }
      }
    }
    doc.stats = {
      ...(doc.stats || {}),
      ...honest,
      uniqueProducts: unique.size,
      productsPublicEligible,
      uniquePublicEligible: uniquePublic.size,
      lkgCarriedProducts: lkgUnique.size,
      lkgPublicHoldProducts: lkgHoldUnique.size,
      statsSemantics:
        (honest.statsSemantics || "") +
        "; uniqueProducts/lkg*=compound advertiserId|productId from final sections after LKG/growth/hold",
    };
  }

  // Prefer durable inventory language for public cards that already carry feedId.
  let localeBackfill = { filled: 0 };
  let localeStatus = { stamped: 0, languageFilled: 0 };
  try {
    const feedInvPath = path.join(dataDir, "iu-affiliate-cj-feed-inventory-v40.json");
    const invForLocale =
      (Array.isArray(feedInventory) && feedInventory.length ? feedInventory : null) ||
      (fs.existsSync(feedInvPath) ? readJson(feedInvPath, null)?.feeds : null) ||
      [];
    const feedLangByAdId = feedLanguageIndex(invForLocale);
    localeBackfill = backfillPublicProductLocales(doc, feedLangByAdId);
    localeStatus = ensurePublicProductLocaleStatus(doc, feedLangByAdId);
  } catch {
    localeBackfill = { filled: 0 };
    localeStatus = ensurePublicProductLocaleStatus(doc, null);
  }

  const validation = validateOffersPublicPayload(doc, {
    allowLive: doc.liveEnabled === true && armed,
  });
  // Final UTF-8 pass (LKG carry + any path that skipped toPublicProductCard).
  const utf8FinalPass = normalizeOffersPublicDocTexts(doc);
  if (!validation.ok) {
    return {
      ok: false,
      armed,
      wrote: false,
      reason: "VALIDATION_FAILED",
      errors: validation.errors,
      counts: nextReady,
      productMeta,
      utf8FinalPass,
    };
  }

  const publicPath = path.join(dataDir, path.basename(OFFERS_PUBLIC_REL));
  const lkgPath = path.join(dataDir, path.basename(OFFERS_LKG_REL));
  const auditPath = path.join(dataDir, "iu-affiliate-cj-offers-sync-audit-v1.json");
  // Durable catalog already written above (before publication-gate refusal).

  // V45: durable feed inventory (full or progressive merge) + slim cumulative + identity-repair.
  // Write errors are recorded in audit (never silent loss of 502-feed runs).
  let feedInventoryWrite = {
    ok: false,
    path: "projects/data/iu-affiliate-cj-feed-inventory-v40.json",
    bytes: null,
    error: null,
    mode: productMeta?.inventoryMode || null,
    counts: null,
  };
  let cumulativeWrite = { ok: false, path: "projects/data/iu-affiliate-cj-cumulative-coverage-v40.json", error: null };
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    const inventoryEnabled =
      opts.inventoryFeeds === true || env.IU_CJ_OFFERS_INVENTORY_FEEDS === "1";
    const inventoryProgressive =
      !inventoryEnabled &&
      (opts.inventoryFeedsProgressive === true || env.IU_CJ_OFFERS_INVENTORY_FEEDS_PROGRESSIVE === "1");
    const feedInvPath = path.join(dataDir, "iu-affiliate-cj-feed-inventory-v40.json");
    const prevInv = fs.existsSync(feedInvPath) ? readJson(feedInvPath, null) : null;
    const inventoriedIds = new Set(
      Array.isArray(productMeta?.inventoriedAdvertiserIds) ? productMeta.inventoriedAdvertiserIds.map(String) : []
    );
    const thisFeeds = Array.isArray(feedInventory) ? feedInventory : [];
    const inventoryMode = inventoryEnabled ? "full" : inventoryProgressive ? "progressive" : "disabled";
    const feedInvDoc =
      inventoryMode === "disabled" && thisFeeds.length === 0 && !prevInv
        ? buildFeedInventoryDocument({
            feeds: [],
            partners: managedPublic.partners || [],
            nowIso: new Date().toISOString(),
            runId: env.GITHUB_RUN_ID || null,
            snapshotId: doc.snapshotId || doc.updatedAt || null,
            sha: env.GITHUB_SHA || null,
            inventoryEnabled: false,
            inventoryMode: "disabled",
            evidenceClass: "CURRENT_PRODUCTION",
          })
        : mergeFeedInventoryDocuments(prevInv, thisFeeds, {
            partners: managedPublic.partners || [],
            nowIso: new Date().toISOString(),
            runId: env.GITHUB_RUN_ID || null,
            snapshotId: doc.snapshotId || doc.updatedAt || null,
            sha: env.GITHUB_SHA || null,
            inventoryEnabled,
            inventoryMode,
            progressiveLimit: productMeta?.inventoryProgressiveLimit ?? null,
            inventoriedAdvertiserIds: inventoriedIds,
            partnerErrors: productMeta?.partnerInventoryErrors || {},
            evidenceClass: "CURRENT_PRODUCTION",
          });
    const payload = JSON.stringify(feedInvDoc, null, 2) + "\n";
    fs.writeFileSync(feedInvPath, payload, "utf8");
    const st = fs.statSync(feedInvPath);
    feedInventoryWrite = {
      ok: st.size > 0,
      path: "projects/data/iu-affiliate-cj-feed-inventory-v40.json",
      bytes: st.size,
      error: st.size > 0 ? null : "zero_byte_after_write",
      mode: inventoryMode,
      counts: feedInvDoc.counts || null,
    };
    if (!feedInventoryWrite.ok) {
      console.error(JSON.stringify({ IU_CJ_FEED_INVENTORY_WRITE: "FAIL", ...feedInventoryWrite }));
    } else {
      console.log(
        JSON.stringify({
          IU_CJ_FEED_INVENTORY_WRITE: "OK",
          mode: inventoryMode,
          bytes: st.size,
          counts: feedInvDoc.counts,
        })
      );
    }
  } catch (e) {
    feedInventoryWrite = {
      ok: false,
      path: "projects/data/iu-affiliate-cj-feed-inventory-v40.json",
      bytes: null,
      error: String(e && e.stack ? e.stack : e).slice(0, 500),
      mode: productMeta?.inventoryMode || null,
      counts: null,
    };
    console.error(JSON.stringify({ IU_CJ_FEED_INVENTORY_WRITE: "FAIL", error: feedInventoryWrite.error }));
  }
  try {
    const rcpPath =
      env.IU_CJ_REFRESH_CHECKPOINT_PATH ||
      path.join(dataDir, "iu-affiliate-cj-refresh-coverage-v35.json");
    const refreshDoc = fs.existsSync(rcpPath) ? readJson(rcpPath, null) : null;
    if (refreshDoc) {
      const cumLedger = buildCumulativeCoverageLedgerV40(refreshDoc, {
        nowIso: new Date().toISOString(),
        runId: env.GITHUB_RUN_ID || null,
        snapshotId: doc.snapshotId || doc.updatedAt || null,
        sha: env.GITHUB_SHA || null,
        evidenceClass: "CURRENT_PRODUCTION",
      });
      const cumPath = path.join(dataDir, "iu-affiliate-cj-cumulative-coverage-v40.json");
      fs.writeFileSync(cumPath, JSON.stringify(cumLedger, null, 2) + "\n", "utf8");
      cumulativeWrite = {
        ok: fs.existsSync(cumPath) && fs.statSync(cumPath).size > 0,
        path: "projects/data/iu-affiliate-cj-cumulative-coverage-v40.json",
        error: null,
      };
    }
  } catch (e) {
    cumulativeWrite = {
      ok: false,
      path: "projects/data/iu-affiliate-cj-cumulative-coverage-v40.json",
      error: String(e && e.message ? e.message : e).slice(0, 240),
    };
  }
  // V46: durable FEED→PUBLISHED funnel (honest; DOM_RENDERED left null without browser proof).
  try {
    const invPath = path.join(dataDir, "iu-affiliate-cj-feed-inventory-v40.json");
    const invDoc = fs.existsSync(invPath) ? readJson(invPath, null) : null;
    const publishedByAdvertiser = {};
    for (const sec of doc.sections || []) {
      for (const pr of sec.products || []) {
        const id = String(pr.advertiserId || "");
        if (!id) continue;
        if (!publishedByAdvertiser[id]) {
          publishedByAdvertiser[id] = { occurrences: 0, unique: 0, ids: new Set(), sections: new Set() };
        }
        publishedByAdvertiser[id].occurrences += 1;
        publishedByAdvertiser[id].ids.add(String(pr.productId || ""));
        publishedByAdvertiser[id].sections.add(String(sec.sectionKey || sec.sectionId || ""));
      }
    }
    for (const id of Object.keys(publishedByAdvertiser)) {
      publishedByAdvertiser[id].unique = publishedByAdvertiser[id].ids.size;
      publishedByAdvertiser[id].sections = [...publishedByAdvertiser[id].sections];
      delete publishedByAdvertiser[id].ids;
    }
    const fetchMetaByAdvertiser =
      productMeta?.funnelFetchMeta && typeof productMeta.funnelFetchMeta === "object"
        ? productMeta.funnelFetchMeta
        : {};
    const cpPath =
      env.IU_CJ_PRODUCT_FEED_CHECKPOINT_PATH ||
      path.join(dataDir, "iu-affiliate-cj-product-feed-checkpoints-v31.json");
    const cpDoc = fs.existsSync(cpPath) ? readJson(cpPath, null) : null;
    const funnelDoc = buildProductFunnelDocument({
      inventoryPartners: invDoc?.partners || managedPublic.partners || [],
      checkpoints: cpDoc?.partners || {},
      publishedByAdvertiser,
      fetchMetaByAdvertiser,
      nowIso: new Date().toISOString(),
      runId: env.GITHUB_RUN_ID || null,
      sha: env.GITHUB_SHA || null,
      evidenceClass: "CURRENT_PRODUCTION",
    });
    fs.writeFileSync(
      path.join(dataDir, "iu-affiliate-cj-product-funnel-v46.json"),
      JSON.stringify(funnelDoc, null, 2) + "\n",
      "utf8"
    );
    // V47 continuation ledger + declared decomposition + missing-7 audit
    const contPath = path.join(dataDir, "iu-affiliate-cj-feed-continuation-v47.json");
    const continuationDoc =
      productMeta?.continuationLedger ||
      buildFeedContinuationLedger({
        previousPartners: {},
        currentPartners: cpDoc?.partners || {},
        inventoryPartners: invDoc?.partners || [],
        nowIso: new Date().toISOString(),
        runId: env.GITHUB_RUN_ID || null,
        sha: env.GITHUB_SHA || null,
      });
    fs.writeFileSync(contPath, JSON.stringify(continuationDoc, null, 2) + "\n", "utf8");
    const declaredDoc = decomposeDeclaredProductCounts(invDoc?.feeds || []);
    fs.writeFileSync(
      path.join(dataDir, "iu-affiliate-cj-declared-product-decomposition-v47.json"),
      JSON.stringify(declaredDoc, null, 2) + "\n",
      "utf8"
    );
    // Inventory byAdvertiser is stored as array of partner rows; index by advertiserId.
    const byAdv = {};
    for (const row of invDoc?.byAdvertiser || invDoc?.partners || []) {
      const id = String(row?.advertiserId || "");
      if (!id) continue;
      byAdv[id] = {
        ...row,
        feeds: (invDoc?.feeds || []).filter((f) => String(f.advertiserId || "") === id),
      };
    }
    const missingDoc = buildMissingFeedPartnersAudit({
      funnelPartners: funnelDoc.partners || [],
      inventoryByAdvertiser: byAdv,
      checkpoints: cpDoc?.partners || {},
      nowIso: new Date().toISOString(),
    });
    fs.writeFileSync(
      path.join(dataDir, "iu-affiliate-cj-missing-feed-partners-v47.json"),
      JSON.stringify(missingDoc, null, 2) + "\n",
      "utf8"
    );

    // V48: prefer durable inventory hasFeed flags when present (authoritative 87).
    const invPartnersForProgress =
      Array.isArray(invDoc?.partners) && invDoc.partners.length
        ? invDoc.partners
        : Object.values(byAdv);
    const progressDoc =
      productMeta?.productProgressLedger ||
      buildProductProgressLedger({
        previousPartners: {},
        currentPartners: cpDoc?.partners || {},
        inventoryPartners: invPartnersForProgress,
        fetchMetaByAdvertiser: productMeta?.funnelFetchMeta || {},
        nowIso: new Date().toISOString(),
        runId: env.GITHUB_RUN_ID || null,
        sha: env.GITHUB_SHA || null,
      });
    fs.writeFileSync(
      path.join(dataDir, "iu-affiliate-cj-product-progress-v48.json"),
      JSON.stringify(progressDoc, null, 2) + "\n",
      "utf8"
    );
    const honestCounts = summarizeHonestContinuationCounts(progressDoc);
    const publishedUnique = Object.values(publishedByAdvertiser || {}).reduce(
      (n, r) => n + (Number(r?.unique) || 0),
      0
    );
    const funnelFp = buildFetchedPublishedFunnel({
      fetchedRows: productMeta?.sourceProductsFetched || 0,
      uniqueInWindow: productMeta?.sourceProductsUnique || null,
      validated: productMeta?.sourceProductsPublishReady || null,
      ready: productMeta?.sourceProductsPublishReady || null,
      selected: doc.stats?.products || 0,
      published: doc.stats?.products || 0,
      publishedOccurrences: doc.stats?.products || 0,
      publishedUnique: publishedUnique || null,
      rejectReasons: {
        ...(doc.rejectReasons || {}),
        ...(productMeta?.rejectReasonCounts || {}),
      },
      duplicateApiRows:
        productMeta?.sourceProductsUnique != null && productMeta?.sourceProductsFetched != null
          ? Math.max(0, Number(productMeta.sourceProductsFetched) - Number(productMeta.sourceProductsUnique))
          : null,
      runId: env.GITHUB_RUN_ID || null,
      sha: env.GITHUB_SHA || null,
    });
    fs.writeFileSync(
      path.join(dataDir, "iu-affiliate-cj-fetched-published-funnel-v48.json"),
      JSON.stringify(funnelFp, null, 2) + "\n",
      "utf8"
    );
    const ledgerWrite = writeDurableVerificationLedgers({
      dataDir,
      env,
      doc,
      prevPublic,
      coverageByKey,
      refreshedByKey,
      productMeta,
      nowIso: new Date().toISOString(),
      evidenceClass: verificationOnly ? "VERIFY_ONLY_LKG" : "CURRENT_PRODUCTION",
      publicationGate: verificationOnly
        ? "STAGING_BLOCKED_LEDGER_ONLY"
        : "PUBLICATION_PIPELINE",
    });
    const histDoc = ledgerWrite.histDoc;
    const durableDoc = ledgerWrite.durableDoc;
    const reverifyDoc = ledgerWrite.reverifyDoc;
    const identityDoc = ledgerWrite.identityDoc;

    console.log(
      JSON.stringify({
        IU_CJ_PRODUCT_FUNNEL_V46_WRITE: "OK",
        IU_CJ_FEED_CONTINUATION_V47_WRITE: "OK",
        IU_CJ_PRODUCT_PROGRESS_V48_WRITE: "OK",
        IU_CJ_DURABLE_PRICE_V50_WRITE: ledgerWrite.ok ? "OK" : "FAIL",
        IU_CJ_PRODUCT_REVERIFY_V50_WRITE: ledgerWrite.ok ? "OK" : "FAIL",
        IU_CJ_PRODUCT_IDENTITY_V50_WRITE: ledgerWrite.ok ? "OK" : "FAIL",
        verificationOnly: verificationOnly === true,
        stagingBlockReason: stagingBlockReason || null,
        counts: funnelDoc.counts,
        continuationCounts: continuationDoc.counts,
        honestContinuationCounts: honestCounts,
        fetchedPublished: funnelFp.snapshot,
        priceAvailability: histDoc?.counts || null,
        durablePrice: durableDoc?.counts || null,
        durableReadProof: durableDoc?.readProof || null,
        reverify: reverifyDoc?.counts || null,
        reverifyCrossRun: reverifyDoc?.crossRun || null,
        identity: identityDoc?.accounting || null,
        declaredSum: declaredDoc.declaredProductCountSum,
        missingFeedPartners: missingDoc.count,
        statsPartners: doc.stats?.partners,
        productAdvertisers: doc.stats?.productAdvertisers,
        sections: doc.stats?.sections,
        verificationClass: doc.stats?.freshness?.verificationClass || null,
      })
    );
  } catch (e) {
    console.error(
      JSON.stringify({
        IU_CJ_PRODUCT_FUNNEL_V46_WRITE: "FAIL",
        error: String(e && e.message ? e.message : e).slice(0, 240),
      })
    );
  }
  try {
    const missPath =
      env.IU_CJ_MISS_AUDIT_PATH || path.join(dataDir, "iu-affiliate-cj-miss-products-v38.json");
    const missDoc = fs.existsSync(missPath) ? readJson(missPath, null) : null;
    const repairCandidates = (missDoc?.rows || [])
      .filter(
        (r) =>
          r?.decision === "REPAIR_IDENTITY" ||
          r?.decision === "HOLD_COLLISION" ||
          r?.probe?.identityRepair ||
          r?.probe?.collision
      )
      .map((r) => ({
        ...r,
        identityRepair:
          r.probe?.identityRepair ||
          r.identityRepair ||
          r.probe?.collision ||
          r.collision ||
          null,
      }));
    const joinedAdvertiserIds = new Set(
      (managedPublic.partners || [])
        .filter((p) => p && p.active !== false)
        .map((p) => String(p.advertiserId || ""))
        .filter(Boolean)
    );
    const identityLedger = evaluateIdentityRepairBatch(repairCandidates, {
      joinedAdvertiserIds,
      minTitleSimilarity: 0.55,
    });
    identityLedger.at = new Date().toISOString();
    identityLedger.runId = env.GITHUB_RUN_ID || null;
    identityLedger.snapshotId = doc.snapshotId || doc.updatedAt || null;
    identityLedger.sha = env.GITHUB_SHA || null;
    identityLedger.evidenceClass = "CURRENT_PRODUCTION";
    identityLedger.sourceMissPath = "projects/data/iu-affiliate-cj-miss-products-v38.json";
    fs.writeFileSync(
      path.join(dataDir, "iu-affiliate-cj-identity-repair-v40.json"),
      JSON.stringify(identityLedger, null, 2) + "\n",
      "utf8"
    );
  } catch {
    /* non-fatal */
  }

  // Layer loss audit: unexplained ready drop vs prior LIVE catalog (expiration is OK;
  // zero unauthorized pipeline loss is required). Does not invent offers.
  const layerLossAudit = {
    sectionMapSize: Object.keys(sectionByAdv).length,
    mainButtonSectionFillCount: mainButtonSectionFillIds.length,
    mainButtonSectionFillIdsSample: mainButtonSectionFillIds.slice(0, 20),
    rejectPartnerSectionUnmapped: built.rejectReasons?.partner_section_unmapped || 0,
    prevReadyTotal: prevReady.total,
    nextReadyTotal: nextReady.total,
    readyDelta: nextReady.total - prevReady.total,
    // Negative delta alone is not a failure (legitimate expiry). Flag only empty wipe path.
    unexplainedEmptyWipeBlocked: false,
    note:
      "Compare rejectReasons + mainButtonSectionFillCount. Legitimate expiry reduces counts; section fill recovers main-button partner offers.",
  };

  const audit = {
    at: new Date().toISOString(),
    armed,
    liveWanted,
    liveEnabled: doc.liveEnabled === true,
    reason: armed ? "ready_to_write" : "dry_run",
    counts: nextReady,
    prevReady,
    productMeta,
    refreshMeta,
    freshness: freshApplied.stats,
    sourceInventory: {
      fetched: Array.isArray(sourceProducts) ? sourceProducts.length : null,
      publishedSelected: products.length,
      feeds: Array.isArray(feedInventory) ? feedInventory.length : null,
      feedDeclaredProductCount: productMeta?.feedDeclaredProductCount ?? null,
      artificialTenCapRemoved: productMeta?.artificialTenCapRemoved === true,
      incompletePartners: productMeta?.partnersIncompletePagination ?? null,
      durableCheckpoints: productMeta?.durableCheckpoints === true,
    },
    feedInventorySample: Array.isArray(feedInventory) ? feedInventory.slice(0, 40) : null,
    feedInventoryPath: "projects/data/iu-affiliate-cj-feed-inventory-v40.json",
    feedInventoryWrite,
    cumulativeCoveragePath: "projects/data/iu-affiliate-cj-cumulative-coverage-v40.json",
    cumulativeWrite,
    identityRepairPath: "projects/data/iu-affiliate-cj-identity-repair-v40.json",
    rejectReasons: built.rejectReasons,
    layerLossAudit,
    publicationDelta: publicationDelta
      ? {
          prevUnique: publicationDelta.prevUnique,
          nextUnique: publicationDelta.nextUnique,
          removedCount: publicationDelta.removedCount,
          addedCount: publicationDelta.addedCount,
          netUnique: publicationDelta.netUnique,
          removedByClass: publicationDelta.removedByClass,
          semantics: publicationDelta.semantics || null,
        }
      : null,
    identityReconcile: publicationRestore?.identityReconcile || null,
    publicationRestore,
    shrinkageGate,
    identityChurnGate,
    lkgGrowthGate,
    publicPopulationGate,
    durableCatalog: durableCatalogMeta,
    sha256: crypto.createHash("sha256").update(JSON.stringify(doc)).digest("hex"),
  };

  if (!armed) {
    fs.writeFileSync(auditPath, JSON.stringify(audit, null, 2) + "\n", "utf8");
    return {
      ok: true,
      armed: false,
      wrote: false,
      reason: "DRY_RUN_DISARMED",
      liveEnabled: false,
      counts: nextReady,
      productMeta,
      refreshMeta,
      freshness: freshApplied.stats,
      doc,
      auditPath,
    };
  }

  // Keep taxonomy navigation shells even when LKG/growth left them out (no invented offers).
  // Re-assert on the final doc so a later LKG/growth path cannot drop empty nav keys.
  doc = ensureEmptyNavigationSectionsOnDoc(doc);

  // Slim bloated audit sidecars before LKG snapshot + public write (GitHub 100MB blob guard).
  doc = slimOffersPublicAuditSidecars(doc);
  if (fs.existsSync(publicPath)) {
    try {
      const priorRaw = JSON.parse(fs.readFileSync(publicPath, "utf8").replace(/^\uFEFF/, ""));
      const priorSlim = slimOffersPublicAuditSidecars(priorRaw);
      fs.writeFileSync(lkgPath, JSON.stringify(priorSlim, null, 2) + "\n", "utf8");
    } catch {
      fs.writeFileSync(lkgPath, fs.readFileSync(publicPath, "utf8"), "utf8");
    }
  }
  const tmp = publicPath + ".tmp." + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, publicPath);
  // Pages/PWA scale: lean client payload + per-section shards (does not unlock growth gate).
  try {
    const shardsMeta = writePagesShards(doc, dataDir, { pretty: true });
    audit.pagesShards = {
      ok: shardsMeta.ok === true,
      leanPath: "projects/data/iu-affiliate-cj-offers-pages-v1.json",
      sectionsDir: "projects/data/iu-affiliate-cj-offers-sections-v1",
      shardCount: shardsMeta.shardCount,
      leanBytes: shardsMeta.leanBytes,
      maxShardBytes: shardsMeta.maxShardBytes,
    };
  } catch (shardErr) {
    audit.pagesShards = {
      ok: false,
      error: String(shardErr && shardErr.message ? shardErr.message : shardErr),
      note: "Non-fatal: full offers-public still promoted; client falls back to monolith.",
    };
  }
  audit.reason = "PROMOTED_ATOMIC";
  audit.wrote = true;
  // Advance cumulative growth only after a real public write (blocks batching bypass).
  try {
    const growthBudgetPath = path.join(dataDir, "iu-affiliate-cj-public-growth-budget-v51.json");
    const keptNewN = Number(publicationRestore?.keptNew) || 0;
    const rawPrior = fs.existsSync(growthBudgetPath)
      ? readJson(growthBudgetPath, null)
      : null;
    const resolvedPrior = resolvePublicGrowthBudgetLedger(rawPrior, {
      nowIso: new Date().toISOString(),
      liveEnabled: doc.liveEnabled === true || prevPublic?.liveEnabled === true,
      baselineLiveUnique: Number(publicationRestore?.publicGrowthBudget?.prevPublicUnique) || 0,
      maxCumulativeAbs: Number(env.IU_CJ_OFFERS_MAX_LKG_GROWTH_ABS) || 500,
    });
    if (keptNewN > 0 && resolvedPrior.failClosed) {
      throw new Error(
        "GROWTH_LEDGER_FAIL_CLOSED_REFUSED_PROMOTE_NEW:" + resolvedPrior.reason
      );
    }
    const advanced = applyCumulativeGrowthLedger(resolvedPrior.ledger, {
      nowIso: new Date().toISOString(),
      keptNewCount: keptNewN,
      decision: publicationRestore?.publicGrowthBudget || null,
      runId: env.GITHUB_RUN_ID || null,
      exceptionalCandidate: resolvedPrior.ledger?.exceptionalCandidate || null,
    });
    fs.writeFileSync(growthBudgetPath, JSON.stringify(advanced, null, 2) + "\n", "utf8");
    audit.publicGrowthBudgetLedger = {
      cumulativeAddedSinceBaseline: advanced.cumulativeAddedSinceBaseline,
      lastAdded: advanced.lastAdded,
      maxCumulativeAbs: advanced.maxCumulativeAbs,
      failClosed: resolvedPrior.failClosed === true,
      resolveReason: resolvedPrior.reason,
    };
  } catch (err) {
    if (String(err?.message || "").startsWith("GROWTH_LEDGER_FAIL_CLOSED")) throw err;
    // non-fatal for unrelated IO
  }
  fs.writeFileSync(auditPath, JSON.stringify(audit, null, 2) + "\n", "utf8");

  return {
    ok: true,
    armed: true,
    wrote: true,
    reason: "PROMOTED_ATOMIC",
    liveEnabled: doc.liveEnabled === true,
    counts: nextReady,
    productMeta,
    refreshMeta,
    freshness: freshApplied.stats,
    publicationDelta: audit.publicationDelta,
    publicationRestore,
    shrinkageGate,
    identityChurnGate,
    lkgGrowthGate,
    publicPopulationGate,
    durableCatalog: durableCatalogMeta,
    doc,
    publicPath,
    lkgPath,
    auditPath,
  };
}

const isMain =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  runOffersLiveSync()
    .then((r) => {
      console.log(
        JSON.stringify(
          {
            ok: r.ok,
            armed: r.armed,
            wrote: r.wrote,
            reason: r.reason,
            liveEnabled: r.liveEnabled,
            counts: r.counts,
            productMeta: r.productMeta,
            refreshMeta: r.refreshMeta || null,
            freshness: r.freshness || null,
            errors: r.errors || null,
          },
          null,
          2
        )
      );
      process.exit(r.ok || !r.armed ? 0 : 1);
    })
    .catch((e) => {
      console.error(String(e && e.stack ? e.stack : e));
      process.exit(1);
    });
}
