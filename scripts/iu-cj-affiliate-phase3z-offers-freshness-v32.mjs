#!/usr/bin/env node
/**
 * V32/V33 — freshness policy for published CJ offers (products / coupons / actions).
 * Discovery must not block refresh of already-published rows.
 *
 * V33: never invent sourceUpdatedAt from fetch/check time.
 * Distinguish SOURCE_FRESH vs FETCH_RECENT_SOURCE_AGE_UNKNOWN.
 */
import {
  classifyPriceTransition,
  PRICE_CHANGE_CLASS,
} from "./iu-cj-affiliate-phase3z-price-normalize-v49.mjs";
import { computeHonestOffersStats } from "./iu-cj-affiliate-phase3z-product-funnel-v46.mjs";

export const OFFERS_FRESHNESS_SCHEMA = "iu-cj-affiliate-phase3z-offers-freshness-v33";

/** Target intervals (ms). Documented targets; infrastructure may be slower — never claim met without proof. */
export const FRESHNESS_POLICY_V32 = Object.freeze({
  productPriceAvailabilityMs: 3 * 60 * 60 * 1000, // target 1–3h → use 3h ceiling
  couponActionSourceSyncMs: 6 * 60 * 60 * 1000,
  emailIngestTargetMs: 30 * 60 * 1000,
  joinedStatusMs: 60 * 60 * 1000,
  discoveryContinueMs: 24 * 60 * 60 * 1000,
  stalePublicHideMs: 24 * 60 * 60 * 1000, // hide price if unchecked beyond this
  note:
    "Targets depend on CJ API freshness + GitHub Actions quotas. Do not present stale prices as current. Fetch time ≠ source update time.",
});

export const SOURCE_UPDATED_AT_STATUS = Object.freeze({
  PROVIDED: "PROVIDED",
  NOT_PROVIDED: "NOT_PROVIDED",
  UNKNOWN: "UNKNOWN",
  /** Legacy rows where sourceUpdatedAt was incorrectly set to fetch/check time. */
  LEGACY_FETCH_AS_SOURCE: "LEGACY_FETCH_AS_SOURCE",
});

export const FRESHNESS_STATUS = Object.freeze({
  /** Authoritative source timestamp present and within policy. */
  SOURCE_FRESH: "SOURCE_FRESH",
  /** Recently fetched/checked, but source age unknown (CJ product rows lack lastUpdated). */
  FETCH_RECENT_SOURCE_AGE_UNKNOWN: "FETCH_RECENT_SOURCE_AGE_UNKNOWN",
  /** @deprecated Prefer SOURCE_FRESH or FETCH_RECENT_SOURCE_AGE_UNKNOWN. Kept for read compat. */
  FRESH: "FRESH",
  STALE: "STALE",
  EXPIRED: "EXPIRED",
  UNVERIFIED: "UNVERIFIED",
  HIDDEN_STALE: "HIDDEN_STALE",
  REFRESH_PENDING: "REFRESH_PENDING",
  SOURCE_UNAVAILABLE: "SOURCE_UNAVAILABLE",
  SOURCE_OUTAGE_KEEP_INTERNAL_LKG: "SOURCE_OUTAGE_KEEP_INTERNAL_LKG",
});

export function parseOfferInstant(raw) {
  if (raw == null || raw === "") return null;
  const t = Date.parse(String(raw));
  return Number.isFinite(t) ? t : null;
}

/**
 * Normalize sourceUpdatedAt provenance. Never treat fetch/check clocks as source clocks.
 */
export function resolveSourceUpdatedAtProvenance(row, opts = {}) {
  const raw = row?.sourceUpdatedAt;
  const statusIn = row?.sourceUpdatedAtStatus != null ? String(row.sourceUpdatedAtStatus) : null;
  const fetchedAt = parseOfferInstant(row?.fetchedAt);
  const lastCheckedAt = parseOfferInstant(row?.lastCheckedAt);
  const lastSuccessfulRefreshAt = parseOfferInstant(row?.lastSuccessfulRefreshAt);
  const src = parseOfferInstant(raw);

  if (statusIn === SOURCE_UPDATED_AT_STATUS.PROVIDED && src != null) {
    return {
      sourceUpdatedAt: new Date(src).toISOString(),
      sourceUpdatedAtStatus: SOURCE_UPDATED_AT_STATUS.PROVIDED,
      sourceUpdatedAtMs: src,
    };
  }
  if (statusIn === SOURCE_UPDATED_AT_STATUS.NOT_PROVIDED || statusIn === SOURCE_UPDATED_AT_STATUS.UNKNOWN) {
    return {
      sourceUpdatedAt: null,
      sourceUpdatedAtStatus: statusIn,
      sourceUpdatedAtMs: null,
    };
  }

  // Heuristic: identical to fetchedAt/lastCheckedAt/lastSuccessfulRefreshAt ⇒ invented at sync.
  if (
    src != null &&
    ((fetchedAt != null && src === fetchedAt) ||
      (lastCheckedAt != null && src === lastCheckedAt) ||
      (lastSuccessfulRefreshAt != null && src === lastSuccessfulRefreshAt) ||
      opts.treatEqualCheckAsLegacy === true)
  ) {
    return {
      sourceUpdatedAt: null,
      sourceUpdatedAtStatus: SOURCE_UPDATED_AT_STATUS.LEGACY_FETCH_AS_SOURCE,
      sourceUpdatedAtMs: null,
      legacyInventedAt: new Date(src).toISOString(),
    };
  }

  if (src != null && statusIn == null) {
    // Distinct timestamp without status — treat as provided only when explicitly opted in.
    if (opts.acceptUntaggedSource === true) {
      return {
        sourceUpdatedAt: new Date(src).toISOString(),
        sourceUpdatedAtStatus: SOURCE_UPDATED_AT_STATUS.PROVIDED,
        sourceUpdatedAtMs: src,
      };
    }
    return {
      sourceUpdatedAt: null,
      sourceUpdatedAtStatus: SOURCE_UPDATED_AT_STATUS.UNKNOWN,
      sourceUpdatedAtMs: null,
      untrustedRaw: new Date(src).toISOString(),
    };
  }

  return {
    sourceUpdatedAt: null,
    sourceUpdatedAtStatus: SOURCE_UPDATED_AT_STATUS.NOT_PROVIDED,
    sourceUpdatedAtMs: null,
  };
}

/**
 * Stamp fields after a successful CJ fetch/refresh. Does not invent sourceUpdatedAt.
 */
export function stampProductFetchClocks(row, nowIso, opts = {}) {
  const iso = nowIso || new Date().toISOString();
  const prov = resolveSourceUpdatedAtProvenance(
    {
      ...row,
      sourceUpdatedAt: opts.sourceUpdatedAt != null ? opts.sourceUpdatedAt : row?.sourceUpdatedAt,
      sourceUpdatedAtStatus:
        opts.sourceUpdatedAtStatus != null ? opts.sourceUpdatedAtStatus : row?.sourceUpdatedAtStatus,
      fetchedAt: iso,
      lastCheckedAt: iso,
    },
    { acceptUntaggedSource: opts.acceptUntaggedSource === true }
  );
  const hasAuthoritativeSource = prov.sourceUpdatedAtStatus === SOURCE_UPDATED_AT_STATUS.PROVIDED;
  return {
    ...row,
    fetchedAt: iso,
    lastCheckedAt: iso,
    lastSuccessfulRefreshAt: iso,
    sourceUpdatedAt: prov.sourceUpdatedAt,
    sourceUpdatedAtStatus: hasAuthoritativeSource
      ? SOURCE_UPDATED_AT_STATUS.PROVIDED
      : SOURCE_UPDATED_AT_STATUS.NOT_PROVIDED,
    freshnessStatus: hasAuthoritativeSource
      ? FRESHNESS_STATUS.SOURCE_FRESH
      : FRESHNESS_STATUS.FETCH_RECENT_SOURCE_AGE_UNKNOWN,
    freshnessReason: hasAuthoritativeSource
      ? "authoritative_source_timestamp"
      : "fetched_recent_source_age_unknown",
    sourceFreshLabelForbidden: !hasAuthoritativeSource,
  };
}

/**
 * Render-time / sync-time expiry for coupons/actions.
 * end exclusive unless endsAtInclusive=true.
 * Missing end date ⇒ not treated as unlimited (unknownValidity).
 */
export function isOfferExpiredAt(offer, nowMs = Date.now(), opts = {}) {
  const startRaw = offer?.validFrom || offer?.validFromDate || offer?.startDate || null;
  const endRaw = offer?.validTo || offer?.validUntil || offer?.endDate || offer?.expiresAt || null;
  const start = parseOfferInstant(startRaw);
  const end = parseOfferInstant(endRaw);
  if (start != null && nowMs < start) {
    return {
      expired: false,
      notYetActive: true,
      unknownValidity: false,
      reason: "before_valid_from",
      endMs: end,
      startMs: start,
    };
  }
  if (end == null) {
    return {
      expired: false,
      notYetActive: false,
      unknownValidity: true,
      reason: "no_end_date_not_unlimited",
      endMs: null,
      startMs: start,
    };
  }
  const inclusive = opts.endsAtInclusive === true;
  const expired = inclusive ? nowMs > end : nowMs >= end;
  return {
    expired,
    notYetActive: false,
    unknownValidity: false,
    reason: expired ? "past_valid_to" : "within_window",
    endMs: end,
    startMs: start,
  };
}

function retainUnpublishedOffer(row, status) {
  return {
    ...row,
    publicationReady: false,
    publishable: false,
    blockers: [status],
    freshnessStatus: status === "EXPIRED" ? FRESHNESS_STATUS.EXPIRED : FRESHNESS_STATUS.UNVERIFIED,
    freshnessReason: status,
    validityStatus: status,
  };
}

function nextCheckIsoFrom(lastCheckMs, nowMs, policy) {
  if (!Number.isFinite(lastCheckMs)) {
    return new Date(nowMs + (policy.productPriceAvailabilityMs || 0)).toISOString();
  }
  const due = lastCheckMs + (policy.productPriceAvailabilityMs || 0);
  return new Date(Math.max(nowMs, due)).toISOString();
}

/**
 * Measurable currency clocks for a published product.
 * Distinguishes sourceUpdatedAt (CJ) vs lastVerified* (our successful fetch).
 * Missing CJ source timestamp → SOURCE_TIMESTAMP_UNAVAILABLE (not inventable as SOURCE_FRESH).
 */
export function productCurrencyClocks(row, nowMs = Date.now(), policy = FRESHNESS_POLICY_V32) {
  const lastVerifiedAt =
    row?.lastVerifiedAt || row?.lastSuccessfulRefreshAt || row?.lastCheckedAt || row?.fetchedAt || null;
  const lastVerifiedMs = parseOfferInstant(lastVerifiedAt);
  const prov = resolveSourceUpdatedAtProvenance(row, { treatEqualCheckAsLegacy: true });
  const sourceStatus =
    prov.sourceUpdatedAtStatus === SOURCE_UPDATED_AT_STATUS.PROVIDED
      ? "SOURCE_TIMESTAMP_PROVIDED"
      : "SOURCE_TIMESTAMP_UNAVAILABLE";
  return {
    lastObtainedAt: lastVerifiedAt,
    lastVerifiedAt,
    priceVerifiedAt: row?.priceVerifiedAt || lastVerifiedAt,
    availabilityVerifiedAt: row?.availabilityVerifiedAt || lastVerifiedAt,
    sourceUpdatedAt: prov.sourceUpdatedAt,
    sourceUpdatedAtStatus: sourceStatus,
    sourceTrusted: sourceStatus === "SOURCE_TIMESTAMP_PROVIDED",
    publicationEligible:
      row?.publicationReady === true &&
      row?.publicationEligibility !== "PUBLICATION_BLOCKED" &&
      row?.lkgPublicHold !== true,
    nextCheckAt: nextCheckIsoFrom(lastVerifiedMs, nowMs, policy),
  };
}

export function classifyProductFreshness(row, nowMs = Date.now(), policy = FRESHNESS_POLICY_V32) {
  const lastCheck = parseOfferInstant(row?.lastSuccessfulRefreshAt || row?.lastCheckedAt || row?.fetchedAt);
  const prov = resolveSourceUpdatedAtProvenance(row, { treatEqualCheckAsLegacy: true });
  const clocks = productCurrencyClocks(row, nowMs, policy);
  if (lastCheck == null) {
    return {
      freshnessStatus: FRESHNESS_STATUS.UNVERIFIED,
      freshnessReason: "never_refreshed",
      ageMs: null,
      hidePublicPrice: false,
      sourceUpdatedAtStatus: prov.sourceUpdatedAtStatus,
      nextCheckAt: clocks.nextCheckAt,
      currency: clocks,
    };
  }
  const ageMs = Math.max(0, nowMs - lastCheck);
  if (ageMs > policy.stalePublicHideMs) {
    return {
      freshnessStatus: FRESHNESS_STATUS.HIDDEN_STALE,
      freshnessReason: "unchecked_beyond_stale_public_hide",
      ageMs,
      hidePublicPrice: true,
      sourceUpdatedAtStatus: prov.sourceUpdatedAtStatus,
      sourceUpdatedAt: prov.sourceUpdatedAt,
      nextCheckAt: clocks.nextCheckAt,
      currency: clocks,
    };
  }
  if (ageMs > policy.productPriceAvailabilityMs) {
    return {
      freshnessStatus: FRESHNESS_STATUS.STALE,
      freshnessReason: "beyond_target_refresh_interval",
      ageMs,
      hidePublicPrice: false,
      sourceUpdatedAtStatus: prov.sourceUpdatedAtStatus,
      sourceUpdatedAt: prov.sourceUpdatedAt,
      nextCheckAt: clocks.nextCheckAt,
      currency: clocks,
    };
  }
  if (prov.sourceUpdatedAtStatus === SOURCE_UPDATED_AT_STATUS.PROVIDED && prov.sourceUpdatedAtMs != null) {
    const sourceAge = Math.max(0, nowMs - prov.sourceUpdatedAtMs);
    if (sourceAge > policy.stalePublicHideMs) {
      return {
        freshnessStatus: FRESHNESS_STATUS.HIDDEN_STALE,
        freshnessReason: "authoritative_source_too_old",
        ageMs,
        hidePublicPrice: true,
        sourceUpdatedAtStatus: prov.sourceUpdatedAtStatus,
        sourceUpdatedAt: prov.sourceUpdatedAt,
        nextCheckAt: clocks.nextCheckAt,
        currency: clocks,
      };
    }
    if (sourceAge > policy.productPriceAvailabilityMs) {
      return {
        freshnessStatus: FRESHNESS_STATUS.STALE,
        freshnessReason: "authoritative_source_beyond_target",
        ageMs,
        hidePublicPrice: false,
        sourceUpdatedAtStatus: prov.sourceUpdatedAtStatus,
        sourceUpdatedAt: prov.sourceUpdatedAt,
        nextCheckAt: clocks.nextCheckAt,
        currency: clocks,
      };
    }
    return {
      freshnessStatus: FRESHNESS_STATUS.SOURCE_FRESH,
      freshnessReason: "authoritative_source_within_target",
      ageMs,
      hidePublicPrice: false,
      sourceUpdatedAtStatus: prov.sourceUpdatedAtStatus,
      sourceUpdatedAt: prov.sourceUpdatedAt,
      nextCheckAt: clocks.nextCheckAt,
      currency: clocks,
    };
  }
  return {
    freshnessStatus: FRESHNESS_STATUS.FETCH_RECENT_SOURCE_AGE_UNKNOWN,
    freshnessReason: "fetch_recent_source_age_unknown",
    ageMs,
    hidePublicPrice: false,
    sourceUpdatedAtStatus: prov.sourceUpdatedAtStatus,
    sourceUpdatedAt: null,
    nextCheckAt: clocks.nextCheckAt,
    currency: clocks,
  };
}

/**
 * A coupon or action validity window is not an authoritative source time.
 * SOURCE_FRESH requires a provided sourceUpdatedAt inside the coupon/action target.
 */
function classifyBoundedOfferSource(row, nowMs, policy) {
  const prov = resolveSourceUpdatedAtProvenance(row, { treatEqualCheckAsLegacy: true });
  const lastCheck = parseOfferInstant(row?.lastSuccessfulRefreshAt || row?.lastCheckedAt || row?.fetchedAt);
  if (prov.sourceUpdatedAtStatus === SOURCE_UPDATED_AT_STATUS.PROVIDED && prov.sourceUpdatedAtMs != null) {
    const sourceAge = Math.max(0, nowMs - prov.sourceUpdatedAtMs);
    const fresh = sourceAge <= policy.couponActionSourceSyncMs;
    return {
      freshnessStatus: fresh ? FRESHNESS_STATUS.SOURCE_FRESH : FRESHNESS_STATUS.STALE,
      freshnessReason: fresh ? "authoritative_source_within_target" : "authoritative_source_beyond_target",
      sourceUpdatedAt: prov.sourceUpdatedAt,
      sourceUpdatedAtStatus: SOURCE_UPDATED_AT_STATUS.PROVIDED,
      sourceFreshLabelForbidden: !fresh,
    };
  }
  return {
    freshnessStatus: lastCheck == null
      ? FRESHNESS_STATUS.UNVERIFIED
      : FRESHNESS_STATUS.FETCH_RECENT_SOURCE_AGE_UNKNOWN,
    freshnessReason: lastCheck == null ? "never_refreshed" : "fetch_recent_source_age_unknown",
    sourceUpdatedAt: null,
    sourceUpdatedAtStatus: prov.sourceUpdatedAtStatus,
    sourceFreshLabelForbidden: true,
  };
}


function offerRetryClock(row, policy, nowMs = null) {
  const existing = row && row.nextCheckAt ? Date.parse(String(row.nextCheckAt)) : NaN;
  if (Number.isFinite(existing)) return String(row.nextCheckAt);
  const basis = row?.lastCheckedAt || row?.fetchedAt || row?.offerLoadedAt || row?.sourceBatchFetchedAt || null;
  const basisMs = basis ? Date.parse(String(basis)) : NaN;
  const startMs = Number.isFinite(basisMs)
    ? basisMs
    : Number.isFinite(Number(nowMs))
      ? Number(nowMs)
      : Date.now();
  return new Date(startMs + policy.couponActionSourceSyncMs).toISOString();
}

function offerSyncCheckedAt(row, nowMs) {
  const existing =
    row?.lastCheckedAt || row?.fetchedAt || row?.offerLoadedAt || row?.sourceBatchFetchedAt || null;
  if (existing && Number.isFinite(Date.parse(String(existing)))) return String(existing);
  return new Date(Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now()).toISOString();
}

/**
 * Keep expired and not-yet-started coupons and actions in the document, unpublished.
 * Does not invent a source-verification clock or a price.
 */
export function applyFreshnessToOffersDocument(doc, opts = {}) {
  const nowMs = opts.nowMs != null ? Number(opts.nowMs) : Date.now();
  const policy = opts.policy || FRESHNESS_POLICY_V32;
  const hideStalePrices = opts.hideStalePrices !== false;
  const hideUnknownValidity = opts.hideUnknownValidity !== false;
  const out = {
    ...doc,
    sections: [],
    freshnessAppliedAt: new Date(nowMs).toISOString(),
    freshnessPolicy: {
      productPriceAvailabilityMs: policy.productPriceAvailabilityMs,
      stalePublicHideMs: policy.stalePublicHideMs,
      couponRenderTimeExpiry: true,
      unknownValidityNotUnlimited: true,
      sourceUpdatedAtNeverInventedFromFetch: true,
    },
  };
  const stats = {
    couponsExpiredHidden: 0,
    couponsNotYetActiveRetained: 0,
    couponsUnknownValidityHidden: 0,
    actionsExpiredHidden: 0,
    actionsNotYetActiveRetained: 0,
    actionsUnknownValidityHidden: 0,
    productsPriceHidden: 0,
    productsStaleMarked: 0,
    productsSourceFresh: 0,
    productsFetchRecentSourceAgeUnknown: 0,
    productsLegacyFetchAsSourceCleared: 0,
  };
  for (const sec of doc?.sections || []) {
    const next = {
      ...sec,
      coupons: [],
      actions: [],
      products: [],
    };
    for (const c of sec.coupons || []) {
      const ex = isOfferExpiredAt(c, nowMs);
      const hasId = c.offerId != null && String(c.offerId).trim() !== "";
      if (!hasId) {
        stats.couponsUnknownValidityHidden += 1;
        next.coupons.push(retainUnpublishedOffer(c, "UNKNOWN_VALIDITY"));
        continue;
      }
      if (ex.notYetActive) {
        stats.couponsNotYetActiveRetained += 1;
        next.coupons.push(retainUnpublishedOffer(c, "NOT_YET_ACTIVE"));
        continue;
      }
      if (ex.expired) {
        stats.couponsExpiredHidden += 1;
        next.coupons.push(retainUnpublishedOffer(c, "EXPIRED"));
        continue;
      }
      if (ex.unknownValidity && hideUnknownValidity) {
        stats.couponsUnknownValidityHidden += 1;
        next.coupons.push(retainUnpublishedOffer(c, "UNKNOWN_VALIDITY"));
        continue;
      }
      // publicationReady must not follow from mere existence — require identity + bounded (or explicit) validity.
      const validityStatus = ex.unknownValidity ? "UNKNOWN" : "BOUNDED";
      const checkedAt = offerSyncCheckedAt(c, nowMs);
      const couponForFreshness = { ...c, lastCheckedAt: checkedAt, fetchedAt: c.fetchedAt || checkedAt };
      const source = classifyBoundedOfferSource(couponForFreshness, nowMs, policy);
      next.coupons.push({
        ...c,
        offerId: String(c.offerId),
        validFrom: c.validFrom || c.validFromDate || c.startDate || null,
        validTo: c.validTo || c.validUntil || c.endDate || null,
        lastCheckedAt: checkedAt,
        fetchedAt: c.fetchedAt || checkedAt,
        sourceUpdatedAt: source.sourceUpdatedAt,
        sourceUpdatedAtStatus: source.sourceUpdatedAtStatus,
        freshnessStatus: ex.unknownValidity ? FRESHNESS_STATUS.UNVERIFIED : source.freshnessStatus,
        freshnessReason: ex.unknownValidity ? ex.reason : source.freshnessReason,
        validityReason: ex.reason,
        validityStatus,
        sourceFreshLabelForbidden: ex.unknownValidity ? true : source.sourceFreshLabelForbidden,
        publicationReady: c.publicationReady === true && !ex.unknownValidity && hasId,
        nextCheckAt: offerRetryClock(couponForFreshness, policy, nowMs),
      });
    }
    for (const a of sec.actions || []) {
      const ex = isOfferExpiredAt(a, nowMs);
      const hasId = a.offerId != null && String(a.offerId).trim() !== "";
      if (!hasId) {
        stats.actionsUnknownValidityHidden += 1;
        next.actions.push(retainUnpublishedOffer(a, "UNKNOWN_VALIDITY"));
        continue;
      }
      if (ex.notYetActive) {
        stats.actionsNotYetActiveRetained += 1;
        next.actions.push(retainUnpublishedOffer(a, "NOT_YET_ACTIVE"));
        continue;
      }
      if (ex.expired) {
        stats.actionsExpiredHidden += 1;
        next.actions.push(retainUnpublishedOffer(a, "EXPIRED"));
        continue;
      }
      if (ex.unknownValidity && hideUnknownValidity) {
        stats.actionsUnknownValidityHidden += 1;
        next.actions.push(retainUnpublishedOffer(a, "UNKNOWN_VALIDITY"));
        continue;
      }
      const validityStatus = ex.unknownValidity ? "UNKNOWN" : "BOUNDED";
      const checkedAt = offerSyncCheckedAt(a, nowMs);
      const actionForFreshness = { ...a, lastCheckedAt: checkedAt, fetchedAt: a.fetchedAt || checkedAt };
      const source = classifyBoundedOfferSource(actionForFreshness, nowMs, policy);
      next.actions.push({
        ...a,
        offerId: String(a.offerId),
        validFrom: a.validFrom || a.validFromDate || a.startDate || null,
        validTo: a.validTo || a.validUntil || a.endDate || null,
        lastCheckedAt: checkedAt,
        fetchedAt: a.fetchedAt || checkedAt,
        sourceUpdatedAt: source.sourceUpdatedAt,
        sourceUpdatedAtStatus: source.sourceUpdatedAtStatus,
        freshnessStatus: ex.unknownValidity ? FRESHNESS_STATUS.UNVERIFIED : source.freshnessStatus,
        freshnessReason: ex.unknownValidity ? ex.reason : source.freshnessReason,
        validityReason: ex.reason,
        validityStatus,
        sourceFreshLabelForbidden: ex.unknownValidity ? true : source.sourceFreshLabelForbidden,
        publicationReady: a.publicationReady === true && !ex.unknownValidity && hasId,
        nextCheckAt: offerRetryClock(actionForFreshness, policy, nowMs),
      });
    }
    for (const p of sec.products || []) {
      const fr = classifyProductFreshness(p, nowMs, policy);
      if (fr.sourceUpdatedAtStatus === SOURCE_UPDATED_AT_STATUS.LEGACY_FETCH_AS_SOURCE) {
        stats.productsLegacyFetchAsSourceCleared += 1;
      }
      if (fr.freshnessStatus === FRESHNESS_STATUS.SOURCE_FRESH) stats.productsSourceFresh += 1;
      if (fr.freshnessStatus === FRESHNESS_STATUS.FETCH_RECENT_SOURCE_AGE_UNKNOWN) {
        stats.productsFetchRecentSourceAgeUnknown += 1;
      }
      let row = {
        ...p,
        freshnessStatus: fr.freshnessStatus,
        freshnessReason: fr.freshnessReason,
        lastCheckedAt: p.lastCheckedAt || null,
        lastSuccessfulRefreshAt: p.lastSuccessfulRefreshAt || null,
        lastVerifiedAt: p.lastVerifiedAt || p.lastSuccessfulRefreshAt || p.lastCheckedAt || null,
        priceVerifiedAt: p.priceVerifiedAt || p.lastVerifiedAt || p.lastSuccessfulRefreshAt || null,
        availabilityVerifiedAt:
          p.availabilityVerifiedAt || p.lastVerifiedAt || p.lastSuccessfulRefreshAt || null,
        fetchedAt: p.fetchedAt || p.lastCheckedAt || null,
        sourceUpdatedAt: fr.sourceUpdatedAt != null ? fr.sourceUpdatedAt : null,
        sourceUpdatedAtStatus: fr.sourceUpdatedAtStatus || SOURCE_UPDATED_AT_STATUS.NOT_PROVIDED,
        nextCheckAt: p.nextCheckAt || fr.nextCheckAt || null,
        sourceTimestampLabel:
          fr.sourceUpdatedAtStatus === SOURCE_UPDATED_AT_STATUS.PROVIDED
            ? "SOURCE_TIMESTAMP_PROVIDED"
            : "SOURCE_TIMESTAMP_UNAVAILABLE",
        sourceFreshLabelForbidden:
          fr.freshnessStatus === FRESHNESS_STATUS.FETCH_RECENT_SOURCE_AGE_UNKNOWN
            ? true
            : fr.freshnessStatus === FRESHNESS_STATUS.SOURCE_FRESH
              ? false
              : p.sourceFreshLabelForbidden === true,
      };
      if (fr.freshnessStatus === FRESHNESS_STATUS.STALE) stats.productsStaleMarked += 1;
      if (hideStalePrices && fr.hidePublicPrice) {
        stats.productsPriceHidden += 1;
        row = {
          ...row,
          currentPrice: null,
          originalPrice: null,
          priceHiddenReason: fr.freshnessReason,
          publicationReady: false,
          freshnessStatus: FRESHNESS_STATUS.HIDDEN_STALE,
        };
        continue;
      }
      next.products.push(row);
    }
    out.sections.push(next);
  }
  // V51.8: always recompute advertiser stats from final sections.
  // Never preserve stale partners/productAdvertisers (was mistaken for JOINED=93 cap).
  const prevStats = doc?.stats && typeof doc.stats === "object" ? doc.stats : {};
  const honest = computeHonestOffersStats(out.sections, {
    crossCategoryOfferPlacements: prevStats.crossCategoryOfferPlacements,
  });
  out.stats = {
    ...prevStats,
    ...honest,
    freshness: {
      ...stats,
      displayClass: {
        CURRENT: stats.productsSourceFresh,
        STALE: (stats.productsStaleMarked || 0) + (stats.productsPriceHidden || 0),
        UNKNOWN: stats.productsFetchRecentSourceAgeUnknown || 0,
        UNAVAILABLE: 0,
        note:
          "CURRENT=SOURCE_FRESH only (authoritative sourceUpdatedAt). UNKNOWN must never be presented as CURRENT. Fetch time ≠ source time.",
      },
      // V47: verification clock ≠ source freshness. VERIFIED_RECENT uses lastSuccessfulRefreshAt only.
      verificationClass: {
        VERIFIED_RECENT: stats.productsFetchRecentSourceAgeUnknown || 0,
        SOURCE_CURRENT: stats.productsSourceFresh || 0,
        STALE: (stats.productsStaleMarked || 0) + (stats.productsPriceHidden || 0),
        UNAVAILABLE: 0,
        note:
          "VERIFIED_RECENT=successful fetch/refresh within policy window (not inventable as CURRENT). SOURCE_CURRENT requires CJ sourceUpdatedAt.",
      },
    },
  };
  return { doc: out, stats: out.stats.freshness };
}

/**
 * Collect published product keys from offers-public for prioritized refresh.
 */
export function collectPublishedProductKeys(doc) {
  const keys = [];
  const seen = new Set();
  for (const sec of doc?.sections || []) {
    for (const p of sec.products || []) {
      const adv = p.advertiserId != null ? String(p.advertiserId) : "";
      const pid = p.productId != null ? String(p.productId) : "";
      const variant = String(p.productVariant || "").trim();
      if (!adv || !pid) continue;
      const k = variant ? adv + "|" + pid + "|" + variant : adv + "|" + pid;
      if (seen.has(k)) continue;
      seen.add(k);
      keys.push({
        advertiserId: adv,
        productId: pid,
        productVariant: variant || null,
        currency: p.currency || null,
        feedId: p.feedId != null ? String(p.feedId) : null,
        sectionKey: sec.sectionKey || null,
      });
    }
  }
  return keys;
}

/**
 * Merge refreshed product fields into public cards.
 * Never invent sourceUpdatedAt. Never regress with older authoritative source timestamps.
 * An explicit language or country is kept. A currency is not a language, and a language code is not a country.
 */
const LANGUAGE_NOT_COUNTRY = new Set(["CS", "EN", "EL"]);
const UNKNOWN_COUNTRY_TOKEN = new Set(["NA"]);
const CURRENCY_NOT_LANGUAGE = new Set([
  "CZK", "EUR", "USD", "GBP", "PLN", "HUF", "RON", "BGN", "CHF", "DKK", "SEK", "RSD",
]);

function explicitRefreshedCountry(raw) {
  const text = String(raw ?? "").trim().toUpperCase();
  if (!text || /[,;/|]/.test(text) || !/^[A-Z]{2}$/.test(text)) return null;
  if (LANGUAGE_NOT_COUNTRY.has(text) || CURRENCY_NOT_LANGUAGE.has(text) || UNKNOWN_COUNTRY_TOKEN.has(text)) return null;
  return text;
}

function explicitRefreshedLanguage(raw) {
  const text = String(raw ?? "").trim().toLowerCase();
  if (!text || /[,;/|]/.test(text) || !/^[a-z]{2,3}([_-][a-z]{2})?$/.test(text)) return null;
  if (CURRENCY_NOT_LANGUAGE.has(text.toUpperCase())) return null;
  return text;
}

export function mergeRefreshedProductIntoCard(card, refreshed, nowIso) {
  if (!card || !refreshed) return { card, changed: false, skipped: "missing" };
  const prevProv = resolveSourceUpdatedAtProvenance(card, { treatEqualCheckAsLegacy: true });
  const nextProv = resolveSourceUpdatedAtProvenance(
    {
      sourceUpdatedAt: refreshed.sourceUpdatedAt,
      sourceUpdatedAtStatus: refreshed.sourceUpdatedAtStatus,
      fetchedAt: refreshed.fetchedAt || nowIso,
      lastCheckedAt: refreshed.lastCheckedAt || nowIso,
    },
    { acceptUntaggedSource: refreshed.sourceUpdatedAtStatus === SOURCE_UPDATED_AT_STATUS.PROVIDED }
  );

  if (
    prevProv.sourceUpdatedAtStatus === SOURCE_UPDATED_AT_STATUS.PROVIDED &&
    nextProv.sourceUpdatedAtStatus === SOURCE_UPDATED_AT_STATUS.PROVIDED &&
    prevProv.sourceUpdatedAtMs != null &&
    nextProv.sourceUpdatedAtMs != null &&
    nextProv.sourceUpdatedAtMs < prevProv.sourceUpdatedAtMs
  ) {
    return {
      card: {
        ...card,
        fetchedAt: nowIso,
        lastCheckedAt: nowIso,
        freshnessStatus: FRESHNESS_STATUS.FETCH_RECENT_SOURCE_AGE_UNKNOWN,
        freshnessReason: "kept_newer_authoritative_sourceUpdatedAt",
        sourceFreshLabelForbidden: true,
        sourceUpdatedAt: prevProv.sourceUpdatedAt,
        sourceUpdatedAtStatus: SOURCE_UPDATED_AT_STATUS.PROVIDED,
      },
      changed: false,
      skipped: "older_source",
    };
  }

  // V49: economic price compare via normalized minor units (format-only ≠ change).
  const priceClass = classifyPriceTransition(
    card.currentPrice,
    refreshed.currentPrice != null ? refreshed.currentPrice : card.currentPrice,
    card.currency,
    refreshed.currency || card.currency
  );
  const priceChanged = priceClass.economicChange === true;
  const formatOnly = priceClass.class === PRICE_CHANGE_CLASS.FORMAT_ONLY;
  const currencyChanged = priceClass.class === PRICE_CHANGE_CLASS.CURRENCY_CHANGED;
  const availChanged =
    refreshed.availability != null &&
    String(refreshed.availability) !== String(card.availability ?? "");

  // Product country comes only from an explicit country field. Offer/market
  // targetedCountries must not invent a product.country.
  const countrySource = refreshed.country != null ? refreshed.country : null;
  const country =
    explicitRefreshedCountry(refreshed.country) ||
    explicitRefreshedCountry(card.country);
  const countryToken = String(countrySource ?? "").trim().toUpperCase();
  const nextFeedId = refreshed.feedId != null && String(refreshed.feedId).trim() !== ""
    ? refreshed.feedId
    : card.feedId ?? null;
  const nextFeedPresent = nextFeedId != null && String(nextFeedId).trim() !== "";
  const stamped = stampProductFetchClocks(
    {
      ...card,
      currentPrice: refreshed.currentPrice != null ? refreshed.currentPrice : card.currentPrice,
      originalPrice: refreshed.originalPrice != null ? refreshed.originalPrice : card.originalPrice,
      currency: refreshed.currency || card.currency,
      availability: refreshed.availability != null ? refreshed.availability : card.availability,
      imageUrl: refreshed.imageUrl || card.imageUrl,
      affiliateUrl: refreshed.affiliateUrl || card.affiliateUrl,
      feedId: nextFeedId,
      feedIdStatus: nextFeedPresent ? "PROVIDED" : (refreshed.feedIdStatus || card.feedIdStatus || null),
      language: explicitRefreshedLanguage(refreshed.language != null ? refreshed.language : card.language),
      country,
    },
    nowIso,
    {
      sourceUpdatedAt: nextProv.sourceUpdatedAt,
      sourceUpdatedAtStatus: nextProv.sourceUpdatedAtStatus,
      acceptUntaggedSource: nextProv.sourceUpdatedAtStatus === SOURCE_UPDATED_AT_STATUS.PROVIDED,
    }
  );

  // V47/V49: durable per-product price/availability change trail (compound identity unchanged).
  if (country == null && countryToken === "NA") stamped.countryUnknownReason = "AMBIGUOUS_TOKEN_NA";
  else if (country && stamped.countryUnknownReason === "AMBIGUOUS_TOKEN_NA") delete stamped.countryUnknownReason;
  stamped.verifiedAt = nowIso;
  stamped.priceChangeClassification = priceClass.class;
  if (priceChanged) {
    stamped.previousPrice = card.currentPrice;
    stamped.previousNormalizedPrice = priceClass.prev?.decimalString ?? null;
    stamped.currentNormalizedPrice = priceClass.next?.decimalString ?? null;
    stamped.priceChangedAt = nowIso;
    stamped.priceChangeSource = "cj_product_refresh";
  } else if (formatOnly) {
    // Diagnostic only — do not invent an economic previousPrice trail.
    stamped.priceFormatOnlyAt = nowIso;
    stamped.previousRawPriceFormatOnly = card.currentPrice;
    stamped.currentRawPriceFormatOnly = refreshed.currentPrice;
  } else if (currencyChanged) {
    stamped.currencyChangedAt = nowIso;
    stamped.previousCurrency = card.currency || null;
  }
  if (availChanged) {
    stamped.previousAvailability = card.availability ?? null;
    stamped.availabilityChangedAt = nowIso;
    stamped.availabilityChangeSource = "cj_product_refresh";
  }

  if (refreshed.gone === true || refreshed.removeFromPublic === true) {
    stamped.publicationReady = false;
    stamped.freshnessStatus = FRESHNESS_STATUS.SOURCE_UNAVAILABLE;
    stamped.freshnessReason = refreshed.rejectReason || "source_unavailable";
    stamped.rejectReason = refreshed.rejectReason || "source_unavailable";
  }
  return {
    card: stamped,
    changed: priceChanged || availChanged,
    priceChanged,
    availChanged,
    formatOnly,
    currencyChanged,
    priceChangeClassification: priceClass.class,
  };
}

export function describeFreshnessPolicy() {
  return {
    schema: OFFERS_FRESHNESS_SCHEMA,
    policy: FRESHNESS_POLICY_V32,
    statuses: FRESHNESS_STATUS,
    sourceUpdatedAtStatus: SOURCE_UPDATED_AT_STATUS,
    separation: {
      discovery: "continueable feed paging via checkpoints",
      refresh: "prioritized re-check of published product/coupon/action keys",
      renderExpiry: "coupons/actions filtered by validTo at sync and client render; unknown end ≠ unlimited",
      clocks:
        "sourceUpdatedAt (authoritative only) ≠ fetchedAt ≠ lastCheckedAt ≠ lastSuccessfulRefreshAt ≠ publishedAt",
    },
  };
}
