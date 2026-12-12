#!/usr/bin/env node
/**
 * V51.8 continuation-2 — publication LKG merge + product delta ledger.
 * Incomplete discovery/presentation windows must not erase LIVE products.
 * NOT_YET_SEEN ≠ CONFIRMED_REMOVED.
 */

import { normalizeCjProductText } from "./iu-cj-affiliate-utf8-title-normalize-v51-8.mjs";

export const REMOVAL_CLASS = Object.freeze({
  NOT_YET_SEEN: "NOT_YET_SEEN",
  CONFIRMED_REMOVED: "CONFIRMED_REMOVED",
  SOURCE_UNAVAILABLE: "SOURCE_UNAVAILABLE",
  PARTNER_ENDED: "PARTNER_ENDED",
  HOLD_COLLISION: "HOLD_COLLISION",
  NO_PERMISSION: "NO_PERMISSION",
  IDENTITY_CHANGED: "IDENTITY_CHANGED",
  UNKNOWN: "UNKNOWN",
});

export const PUBLICATION_LKG_SCHEMA = "iu-cj-affiliate-phase3z-publication-lkg-v51-8";

export const CATALOG_STATUS = Object.freeze({
  CATALOG_RETAINED: "CATALOG_RETAINED",
  CONFIRMED_REMOVED: "CONFIRMED_REMOVED",
});

export const PUBLICATION_ELIGIBILITY = Object.freeze({
  PUBLICATION_ELIGIBLE: "PUBLICATION_ELIGIBLE",
  PUBLICATION_HOLD: "PUBLICATION_HOLD",
  PUBLICATION_BLOCKED: "PUBLICATION_BLOCKED",
});

export const LKG_VALIDATION_CLASS = Object.freeze({
  LKG_ELIGIBLE_VERIFIED: "LKG_ELIGIBLE_VERIFIED",
  LKG_PENDING_REVERIFY: "LKG_PENDING_REVERIFY",
  LKG_STALE_PRICE: "LKG_STALE_PRICE",
  LKG_STALE_AVAILABILITY: "LKG_STALE_AVAILABILITY",
  LKG_PARTNER_ENDED: "LKG_PARTNER_ENDED",
  LKG_PERMISSION_REVOKED: "LKG_PERMISSION_REVOKED",
  LKG_INVALID_URL: "LKG_INVALID_URL",
  LKG_IDENTITY_COLLISION: "LKG_IDENTITY_COLLISION",
  LKG_CONFIRMED_REMOVED: "LKG_CONFIRMED_REMOVED",
  LKG_BLOCKED: "LKG_BLOCKED",
});

export function compoundProductKey(advertiserId, productId, productVariant) {
  const base = String(advertiserId || "") + "|" + String(productId || "");
  const variant = String(productVariant || "").trim();
  return variant ? base + "|" + variant : base;
}

export function isPublicOfferEligible(product) {
  if (!product || product.publicationReady !== true) return false;
  if (product.publicOffer === false) return false;
  if (product.hideAsCurrent === true) return false;
  if (product.lkgPublicHold === true) return false;
  const elig = String(product.publicationEligibility || "");
  if (elig === PUBLICATION_ELIGIBILITY.PUBLICATION_HOLD) return false;
  if (elig === PUBLICATION_ELIGIBILITY.PUBLICATION_BLOCKED) return false;
  return true;
}

export function collectPublicEligibleProductMap(doc) {
  const map = new Map();
  for (const [key, row] of collectUniqueProductMap(doc)) {
    if (!isPublicOfferEligible(row.product)) continue;
    map.set(key, row);
  }
  return map;
}

export function collectUniqueProductMap(doc) {
  const map = new Map();
  for (const sec of doc?.sections || []) {
    for (const p of sec.products || []) {
      // Fail-closed: missing/undefined publicationReady must not enter unique identity set.
      if (!p || p.publicationReady !== true) continue;
      const adv = String(p.advertiserId || "");
      const pid = String(p.productId || "");
      if (!adv || !pid) continue;
      const key = compoundProductKey(adv, pid, p.productVariant);
      if (!map.has(key)) {
        map.set(key, {
          key,
          advertiserId: adv,
          productId: pid,
          sectionKey: p.sectionKey || sec.sectionKey || null,
          partnerName: p.partnerName || sec.partnerName || null,
          product: p,
          sectionKeys: new Set([p.sectionKey || sec.sectionKey].filter(Boolean)),
        });
      } else {
        const cur = map.get(key);
        const sk = p.sectionKey || sec.sectionKey;
        if (sk) cur.sectionKeys.add(sk);
      }
    }
  }
  return map;
}

/**
 * Classify why a previous LIVE product is missing from the rebuilt catalog.
 */
function isTrustedAffiliateUrl(url) {
  const s = String(url || "");
  // CJ click domains use both .com and .net (anrdoezrs.net / dpbolvw.net observed in LIVE).
  return /^https:\/\/(www\.)?(kqzyfj|jdoqocy|tkqlhce|dpbolvw|anrdoezrs|pjatr)\.(com|net)\//i.test(s);
}

function productAgeHours(product, nowMs) {
  const ts =
    product?.lastSuccessfulRefreshAt ||
    product?.lastCheckedAt ||
    product?.fetchedAt ||
    product?.sourceUpdatedAt ||
    null;
  const ms = ts ? Date.parse(ts) : NaN;
  if (!Number.isFinite(ms)) return null;
  return (nowMs - ms) / 3600000;
}

export function classifyMissingPublishedProduct(prevRow, opts = {}) {
  const key = prevRow.key;
  const nowMs = opts.nowMs != null ? Number(opts.nowMs) : Date.now();
  const staleAfterHours = Math.max(1, Number(opts.staleAfterHours) || 72);
  const missByKey = opts.missByKey instanceof Map ? opts.missByKey : new Map(opts.missByKey || []);
  const incompleteAdvertisers =
    opts.incompleteAdvertisers instanceof Set
      ? opts.incompleteAdvertisers
      : new Set(opts.incompleteAdvertisers || []);
  const fetchedAdvertisers =
    opts.fetchedAdvertisers instanceof Set
      ? opts.fetchedAdvertisers
      : new Set(opts.fetchedAdvertisers || []);
  const endedAdvertisers =
    opts.endedAdvertisers instanceof Set
      ? opts.endedAdvertisers
      : new Set(opts.endedAdvertisers || []);
  const revokedAdvertisers =
    opts.revokedAdvertisers instanceof Set
      ? opts.revokedAdvertisers
      : new Set(opts.revokedAdvertisers || []);
  const holdKeys = opts.holdKeys instanceof Set ? opts.holdKeys : new Set(opts.holdKeys || []);
  const miss = missByKey.get(key) || null;
  const product = prevRow.product || {};

  if (endedAdvertisers.has(prevRow.advertiserId)) {
    return {
      classId: REMOVAL_CLASS.PARTNER_ENDED,
      carryForward: false,
      rootCauseVerified: true,
      publicationClass: "ENDED",
      note: "Partner ENDED — do not restore.",
    };
  }
  if (revokedAdvertisers.has(prevRow.advertiserId)) {
    return {
      classId: REMOVAL_CLASS.NO_PERMISSION,
      carryForward: false,
      rootCauseVerified: true,
      publicationClass: "PERMISSION_REVOKED",
      note: "Partner permission revoked — do not restore.",
    };
  }
  if (!isTrustedAffiliateUrl(product.affiliateUrl)) {
    return {
      classId: REMOVAL_CLASS.CONFIRMED_REMOVED,
      carryForward: false,
      rootCauseVerified: true,
      publicationClass: "INVALID_AFFILIATE_URL",
      note: "LKG affiliate URL missing/untrusted — do not restore.",
    };
  }
  if (holdKeys.has(key) || miss?.decision === "HOLD_COLLISION") {
    return {
      classId: REMOVAL_CLASS.HOLD_COLLISION,
      carryForward: true,
      rootCauseVerified: true,
      publicationClass: "HOLD",
      note: "HOLD_COLLISION — keep LKG visible, no remap.",
    };
  }
  if (miss?.decision === "REMOVE_CONFIRMED") {
    return {
      classId: REMOVAL_CLASS.CONFIRMED_REMOVED,
      carryForward: false,
      rootCauseVerified: true,
      publicationClass: "CONFIRMED_REMOVED",
      note: "Explicit REMOVE_CONFIRMED evidence.",
    };
  }
  const ageHours = productAgeHours(product, nowMs);
  const sourceSeenKeys =
    opts.sourceSeenKeys instanceof Set
      ? opts.sourceSeenKeys
      : new Set(opts.sourceSeenKeys || []);
  // V51.8 (18.11.2026): publishPerPartner presentation budget defers valid source-fetched
  // identities. Those must NOT hit SOURCE_STALE just because age≥72h and the partner's
  // page budget completed — that deleted LIVE in-stock products still present in the feed
  // (recon: 62/64 unexplained drops were in sourceVerifiedIdentityKeys).
  const sourceSeenThisRun = sourceSeenKeys.has(key);
  const partnerIncomplete = incompleteAdvertisers.has(prevRow.advertiserId);
  const partnerFetched = fetchedAdvertisers.has(prevRow.advertiserId);
  if (
    sourceSeenThisRun ||
    partnerIncomplete ||
    !partnerFetched ||
    miss?.decision === "KEEP_PENDING" ||
    miss?.decision === "RECOVERED"
  ) {
    // Incomplete / not-in-window / presentation-deferred: keep PUBLICATION_ELIGIBLE (pending reverify).
    // Age past staleAfterHours must forbid CURRENT labels, but must NOT force HOLD at 72h —
    // otherwise presentation rotation permanently collapses LIVE via PUBLIC_SHRINKAGE_REFUSED.
    // Chronic incomplete (incompleteHoldAfterHours, default 30d) may request HOLD; merge
    // applies it gradually (maxAgeHoldPerRun) so shrinkage stays within policy.
    const ageExceeded = ageHours != null && ageHours >= staleAfterHours;
    const incompleteHoldAfterHours = Math.max(
      staleAfterHours,
      Number(opts.incompleteHoldAfterHours) || 720,
    );
    const chronicIncomplete =
      !sourceSeenThisRun && ageHours != null && ageHours >= incompleteHoldAfterHours;
    return {
      classId: REMOVAL_CLASS.NOT_YET_SEEN,
      carryForward: true,
      rootCauseVerified: true,
      publicationClass: sourceSeenThisRun
        ? "NOT_YET_SEEN_PRESENTATION_DEFERRED"
        : chronicIncomplete
          ? "NOT_YET_SEEN_MAX_AGE_HOLD"
          : "NOT_YET_SEEN",
      ageHours,
      ageExceeded,
      incompleteHoldRequested: chronicIncomplete,
      incompleteHoldAfterHours,
      sourceSeenThisRun,
      note: sourceSeenThisRun
        ? "Identity fetched this run but outside presentation budget — carry LKG until rotation selects it; never SOURCE_STALE."
        : chronicIncomplete
          ? "Missing from incomplete window beyond incompleteHoldAfterHours — request gradual PUBLICATION_HOLD (no mass delete)."
          : ageExceeded
            ? "Missing from incomplete discovery window; LKG older than stale policy — keep public as pending reverify, forbid CURRENT price label."
            : "Missing from current discovery/presentation window — treat as NOT_YET_SEEN, carry LKG until confirmed. Stale prices must not be labeled CURRENT.",
      hideAsCurrent: false,
      sourceFreshLabelForbidden: true,
    };
  }
  // True source absence after a complete partner fetch + stale LKG → refuse silent price keep.
  if (ageHours != null && ageHours >= staleAfterHours) {
    return {
      classId: REMOVAL_CLASS.SOURCE_UNAVAILABLE,
      carryForward: false,
      rootCauseVerified: true,
      publicationClass: "SOURCE_STALE",
      ageHours,
      note: "LKG older than stale policy; partner fetch complete and identity not in source this run — refuse silent price keep.",
    };
  }
  if (miss?.decision === "TEMPORARILY_HIDE") {
    return {
      classId: REMOVAL_CLASS.SOURCE_UNAVAILABLE,
      carryForward: false,
      rootCauseVerified: true,
      publicationClass: "SOURCE_TEMPORARILY_UNAVAILABLE",
      note: "Repeated productIds miss / age hide policy.",
    };
  }
  return {
    classId: REMOVAL_CLASS.UNKNOWN,
    carryForward: true,
    rootCauseVerified: false,
    publicationClass: "UNKNOWN",
    note: "Cause unknown — fail-closed carry LKG until verified; never mark CURRENT.",
    hideAsCurrent: true,
  };
}

/**
 * Full before/after publication delta.
 */
export function buildPublicationDeltaLedger(prevDoc, nextDoc, opts = {}) {
  const prevMap = collectUniqueProductMap(prevDoc);
  const nextMap = collectUniqueProductMap(nextDoc);
  const removed = [];
  const added = [];
  const retained = [];
  for (const [key, row] of prevMap.entries()) {
    if (nextMap.has(key)) {
      retained.push({ key, advertiserId: row.advertiserId, productId: row.productId });
      continue;
    }
    const classified = classifyMissingPublishedProduct(row, opts);
    removed.push({
      key,
      advertiserId: row.advertiserId,
      productId: row.productId,
      partnerName: row.partnerName,
      sectionKey: row.sectionKey,
      classId: classified.classId,
      publicationClass: classified.publicationClass || classified.classId,
      carryForward: classified.carryForward,
      rootCauseVerified: classified.rootCauseVerified,
      hideAsCurrent: classified.hideAsCurrent === true,
      ageHours: classified.ageHours ?? null,
      ageExceeded: classified.ageExceeded === true,
      sourceFreshLabelForbidden: classified.sourceFreshLabelForbidden === true,
      note: classified.note,
      lastConfirmedPrice: row.product?.currentPrice ?? null,
      lastConfirmedAvailability: row.product?.availability ?? null,
    });
  }
  for (const [key, row] of nextMap.entries()) {
    if (prevMap.has(key)) continue;
    added.push({
      key,
      advertiserId: row.advertiserId,
      productId: row.productId,
      partnerName: row.partnerName,
      sectionKey: row.sectionKey,
    });
  }
  const byClass = {};
  for (const r of removed) byClass[r.classId] = (byClass[r.classId] || 0) + 1;
  return {
    schema: PUBLICATION_LKG_SCHEMA + "-delta",
    at: opts.nowIso || new Date().toISOString(),
    prevUnique: prevMap.size,
    nextUnique: nextMap.size,
    netUnique: nextMap.size - prevMap.size,
    removedCount: removed.length,
    addedCount: added.length,
    retainedCount: retained.length,
    removedByClass: byClass,
    removed,
    added,
    semantics: {
      stage: "PRE_LKG_WINDOW_ONLY",
      proposedRemovalsAreNotLiveUnpublish: true,
      proposedAddsAreNotLivePublish: true,
      identityKey: "advertiserId|productId",
      note:
        "removed/added compare prev LIVE unique vs this-run presentation window BEFORE LKG merge + growth budget.",
    },
    note:
      "Net unique change ≠ removedCount. Presentation rotation can churn many identities with small net.",
  };
}

/**
 * Explain proposed publicationDelta vs post-LKG / post-growth published LIVE.
 * Large NOT_YET_SEEN remove/add with stable LIVE is EXPECTED when LKG carries.
 */
export function reconcilePublicationProposedVsPublished(opts = {}) {
  const delta = opts.publicationDelta || {};
  const restore = opts.publicationRestore || {};
  const growth = opts.publicGrowthBudget || restore.publicGrowthBudget || {};
  const removedByClass = delta.removedByClass || {};
  const notYetSeen = Number(removedByClass.NOT_YET_SEEN || 0);
  const carried = Number(restore.carried || restore.lkgCarriedProducts || 0);
  const proposedRemovals = Number(delta.removedCount || 0);
  const proposedAdds = Number(delta.addedCount || 0);
  const prevUnique = Number(delta.prevUnique || 0);
  const nextUniqueWindow = Number(delta.nextUnique || 0);
  const uniqueAfterMerge = Number(
    restore.uniqueAfter ?? restore.nextUniqueAfterMerge ?? nextUniqueWindow + carried,
  );
  const publishedLive = Number(
    growth.publicEligibleAfter ?? restore.publicEligibleAfter ?? null,
  );
  const deferredNew = Number(growth.deferredNew ?? restore.deferredNew ?? 0);
  const keptNew = Number(growth.keptNew ?? restore.keptNew ?? 0);
  const liveStable =
    publishedLive != null &&
    prevUnique > 0 &&
    Math.abs(publishedLive - prevUnique) <= Math.max(50, Math.floor(prevUnique * 0.05));
  const expectedWindowChurnAbsorbed =
    proposedRemovals >= 100 &&
    notYetSeen >= Math.floor(proposedRemovals * 0.8) &&
    carried >= Math.floor(notYetSeen * 0.8) &&
    liveStable;
  return {
    schema: PUBLICATION_LKG_SCHEMA + "-reconcile-v51-8",
    at: opts.nowIso || new Date().toISOString(),
    identityKey: "advertiserId|productId",
    proposed: {
      stage: "PRE_LKG_WINDOW_ONLY",
      prevUnique,
      nextUniqueWindow,
      removedCount: proposedRemovals,
      addedCount: proposedAdds,
      removedByClass,
      notYetSeen,
    },
    afterLkg: {
      carried,
      uniqueAfterMerge,
    },
    published: {
      LIVE: publishedLive,
      keptNew,
      deferredNew,
      ownerGate: growth.exceptionalGrowthRequiresOwner === true,
      growthCum: growth.cumulativeAddedSinceBaseline ?? null,
      growthRem: growth.cumulativeRemaining ?? null,
    },
    classification: expectedWindowChurnAbsorbed
      ? "EXPECTED_INCOMPLETE_WINDOW_CHURN_ABSORBED_BY_LKG"
      : liveStable
        ? "LIVE_STABLE_REVIEW_DELTA_SEMANTICS"
        : "LIVE_MOVED_OR_INCOMPLETE_EVIDENCE",
    unauthorizedMassRemoval: expectedWindowChurnAbsorbed
      ? false
      : publishedLive != null &&
        prevUnique > 0 &&
        publishedLive < prevUnique * 0.7,
    falseNewIdentitiesSuspected: false,
    note:
      "Proposed remove/add is window ledger, not LIVE unpublish/publish. LKG carries NOT_YET_SEEN; growth budget caps NEW public identities.",
  };
}

/**
 * Clone publication docs without JSON.stringify (V8 "Invalid string length") and without
 * structuredClone (ValueDeserializer OOM on ~4GB runner heaps for large LIVE catalogs).
 * Section-wise clone: shallow-copy top-level metadata (shared growth ledger refs OK) and
 * deep-copy only sections/coupons/actions/products that LKG merge mutates.
 */
export function clonePublicationDoc(nextDoc) {
  const src = nextDoc && typeof nextDoc === "object" ? nextDoc : {};
  const out = { ...src };
  out.sections = Array.isArray(src.sections)
    ? src.sections.map((sec) => ({
        ...sec,
        coupons: Array.isArray(sec?.coupons) ? sec.coupons.map((c) => ({ ...c })) : [],
        actions: Array.isArray(sec?.actions) ? sec.actions.map((a) => ({ ...a })) : [],
        products: Array.isArray(sec?.products) ? sec.products.map((p) => ({ ...p })) : [],
      }))
    : [];
  return out;
}

/**
 * Merge previous LIVE products into rebuilt doc when classified as carry-forward.
 */
export function mergeLkgPublishedProducts(nextDoc, prevDoc, opts = {}) {
  const doc = clonePublicationDoc(nextDoc || {});
  if (!doc.sections) doc.sections = [];
  const delta = buildPublicationDeltaLedger(prevDoc, doc, opts);
  const decisions = [];
  let carried = 0;
  let blocked = 0;

  const sectionIndex = new Map();
  for (const sec of doc.sections) {
    if (sec?.sectionKey) sectionIndex.set(String(sec.sectionKey), sec);
  }
  function ensureSection(sectionKey, advertiserId, partnerName) {
    const sk = String(sectionKey || "aff-ostatni");
    if (sectionIndex.has(sk)) return sectionIndex.get(sk);
    const sec = {
      sectionKey: sk,
      partnerSlug: null,
      partnerName: partnerName || null,
      advertiserId: advertiserId || null,
      coupons: [],
      actions: [],
      products: [],
    };
    doc.sections.push(sec);
    sectionIndex.set(sk, sec);
    return sec;
  }

  const prevMap = collectUniqueProductMap(prevDoc);
  const carryNowIso = opts.nowIso || new Date().toISOString();
  const carryNowMs = Date.parse(carryNowIso);
  const carryRetryMs = 3 * 60 * 60 * 1000;
  let heldPublic = 0;
  let publicEligibleCarried = 0;
  for (const row of delta.removed) {
    const decision = {
      key: row.key,
      classId: row.classId,
      publicationClass: row.publicationClass || row.classId,
      action: row.carryForward ? "RESTORE_LKG" : "DO_NOT_RESTORE",
      rootCauseVerified: row.rootCauseVerified,
      note: row.note,
    };
    if (!row.carryForward) {
      blocked += 1;
      decision.catalogStatus = CATALOG_STATUS.CONFIRMED_REMOVED;
      decision.publicationEligibility = PUBLICATION_ELIGIBILITY.PUBLICATION_BLOCKED;
      decisions.push(decision);
      continue;
    }
    const prev = prevMap.get(row.key);
    if (!prev?.product) {
      decision.action = "SKIP_MISSING_PREV_PAYLOAD";
      decisions.push(decision);
      continue;
    }
    const pubClass = String(row.publicationClass || row.classId || "");
    const classId = String(row.classId || "");
    // V51.8-final: incomplete-window NOT_YET_SEEN keeps PUBLIC_ELIGIBLE (last-known,
    // no CURRENT claim) even when age exceeds staleAfterHours. HOLD only for true
    // hold/collision/unknown/unavailable classes — not for presentation-window misses.
    // V51.8-stab: chronic incomplete (NOT_YET_SEEN_MAX_AGE_HOLD) may HOLD gradually.
    const maxAgeHoldPerRun = Math.max(0, Number(opts.maxAgeHoldPerRun) || 25);
    if (opts._ageHoldApplied == null) opts._ageHoldApplied = 0;
    const isNotYetSeen =
      classId === REMOVAL_CLASS.NOT_YET_SEEN ||
      pubClass === "NOT_YET_SEEN" ||
      pubClass === "NOT_YET_SEEN_MAX_AGE_HOLD" ||
      /NOT_YET_SEEN/i.test(pubClass);
    const chronicAgeHoldRequested =
      row.incompleteHoldRequested === true ||
      pubClass === "NOT_YET_SEEN_MAX_AGE_HOLD";
    const applyChronicAgeHold =
      chronicAgeHoldRequested && opts._ageHoldApplied < maxAgeHoldPerRun;
    if (applyChronicAgeHold) opts._ageHoldApplied += 1;
    const forceHold =
      applyChronicAgeHold ||
      (!isNotYetSeen &&
        (row.hideAsCurrent === true ||
          pubClass === "SOURCE_STALE" ||
          pubClass === "UNKNOWN" ||
          pubClass === "HOLD" ||
          pubClass === REMOVAL_CLASS.UNKNOWN ||
          pubClass === REMOVAL_CLASS.HOLD_COLLISION ||
          pubClass === REMOVAL_CLASS.SOURCE_UNAVAILABLE ||
          classId === REMOVAL_CLASS.SOURCE_UNAVAILABLE ||
          classId === REMOVAL_CLASS.HOLD_COLLISION ||
          classId === REMOVAL_CLASS.UNKNOWN ||
          /SOURCE_STALE|STALE_PRICE|HOLD_COLLISION/i.test(pubClass)));
    const pendingReverify = !forceHold && isNotYetSeen;
    const holdPublic = forceHold;
    const ageExceeded = row.ageExceeded === true || (Number(row.ageHours) >= 72);
    const recoveryMode = opts.recoveryMode === true;
    const priorNextMs = Date.parse(prev.product?.nextCheckAt || "");
    const nextCheckAt = Number.isFinite(priorNextMs)
      ? prev.product.nextCheckAt
      : Number.isFinite(carryNowMs)
        ? new Date(carryNowMs + carryRetryMs).toISOString()
        : null;
    // LKG carry must re-apply UTF-8 normalize: prior public titles may still hold
    // CP852 mojibake and toPublicProductCard is not re-run on carried rows.
    const titleN = normalizeCjProductText(prev.product?.title ?? prev.product?.name ?? null);
    const descN = normalizeCjProductText(prev.product?.description ?? null);
    const product = {
      ...prev.product,
      title: titleN.text,
      name: titleN.text ?? prev.product?.name ?? null,
      description: descN.text,
      utf8Normalize: {
        ...(prev.product?.utf8Normalize && typeof prev.product.utf8Normalize === "object"
          ? prev.product.utf8Normalize
          : {}),
        titleRepaired: titleN.repaired === true,
        descriptionRepaired: descN.repaired === true,
        titleReason: titleN.reason,
        descriptionReason: descN.reason,
        appliedAt: "lkg_carry",
      },
      publicationReady: !holdPublic,
      publishable: !holdPublic,
      publicOffer: !holdPublic,
      lkgCarried: true,
      lkgRecovered: recoveryMode ? true : prev.product?.lkgRecovered === true,
      lkgPublicHold: holdPublic,
      hideAsCurrent: holdPublic,
      catalogStatus: CATALOG_STATUS.CATALOG_RETAINED,
      publicationEligibility: holdPublic
        ? PUBLICATION_ELIGIBILITY.PUBLICATION_HOLD
        : PUBLICATION_ELIGIBILITY.PUBLICATION_ELIGIBLE,
      refreshResult: row.classId,
      refreshReason: applyChronicAgeHold
        ? "lkg_incomplete_max_age_gradual_hold"
        : pendingReverify
          ? ageExceeded
            ? "lkg_carry_not_yet_seen_age_exceeded_keep_public_forbid_current"
            : "lkg_carry_not_yet_seen_keep_public_pending_reverify"
          : "lkg_carry_incomplete_discovery_or_unverified",
      freshnessStatus: holdPublic
        ? "UNKNOWN"
        : pendingReverify
          ? ageExceeded
            ? "LAST_KNOWN_STALE_PENDING_REVERIFY"
            : "LAST_KNOWN_PENDING_REVERIFY"
          : "UNKNOWN",
      freshnessReason: applyChronicAgeHold
        ? "LKG_NOT_YET_SEEN_MAX_AGE_GRADUAL_HOLD"
        : holdPublic
          ? "LKG_CATALOG_RETAINED_PUBLICATION_HOLD"
          : pendingReverify
            ? ageExceeded
              ? "LKG_NOT_YET_SEEN_AGE_EXCEEDED_KEEP_PUBLIC_NO_CURRENT"
              : "LKG_NOT_YET_SEEN_KEEP_PUBLIC_WITHIN_STALE_POLICY"
            : "LKG_CARRIED_PUBLICATION_ELIGIBLE",
      publicationClass: pubClass,
      sourceFreshLabelForbidden: true,
      nextCheckAt,
    };
    const sectionKeys =
      prev.sectionKeys && prev.sectionKeys.size
        ? [...prev.sectionKeys]
        : [prev.sectionKey || "aff-ostatni"];
    for (const sk of sectionKeys) {
      const sec = ensureSection(sk, prev.advertiserId, prev.partnerName);
      const exists = (sec.products || []).some(
        (p) =>
          String(p.advertiserId) === String(prev.advertiserId) &&
          String(p.productId) === String(prev.productId)
      );
      if (exists) continue;
      sec.products.push({ ...product, sectionKey: sk });
    }
    carried += 1;
    if (holdPublic) heldPublic += 1;
    else publicEligibleCarried += 1;
    decision.catalogStatus = CATALOG_STATUS.CATALOG_RETAINED;
    decision.publicationEligibility = product.publicationEligibility;
    decision.lkgValidationClass = holdPublic
      ? pubClass === "SOURCE_STALE" || /STALE/i.test(pubClass)
        ? LKG_VALIDATION_CLASS.LKG_STALE_PRICE
        : LKG_VALIDATION_CLASS.LKG_PENDING_REVERIFY
      : pendingReverify
        ? LKG_VALIDATION_CLASS.LKG_PENDING_REVERIFY
        : LKG_VALIDATION_CLASS.LKG_ELIGIBLE_VERIFIED;
    decisions.push(decision);
  }

  let products = 0;
  let productsPublicEligible = 0;
  const unique = new Set();
  const uniquePublic = new Set();
  for (const sec of doc.sections) {
    for (const p of sec.products || []) {
      if (p.publicationReady !== true) continue;
      products += 1;
      unique.add(compoundProductKey(p.advertiserId, p.productId, p.productVariant));
      if (isPublicOfferEligible(p)) {
        productsPublicEligible += 1;
        uniquePublic.add(compoundProductKey(p.advertiserId, p.productId, p.productVariant));
      }
    }
  }
  // Recompute unique-advertiser offer stats from final sections (do not freeze historical 93).
  let partners = 0;
  let productAdvertisers = 0;
  let couponAdvertisers = 0;
  let actionAdvertisers = 0;
  let coupons = 0;
  let actions = 0;
  {
    const productAdv = new Set();
    const couponAdv = new Set();
    const actionAdv = new Set();
    for (const sec of doc.sections || []) {
      for (const c of sec.coupons || []) {
        coupons += 1;
        if (c.advertiserId != null) couponAdv.add(String(c.advertiserId));
      }
      for (const a of sec.actions || []) {
        actions += 1;
        if (a.advertiserId != null) actionAdv.add(String(a.advertiserId));
      }
      for (const p of sec.products || []) {
        if (p.advertiserId != null) productAdv.add(String(p.advertiserId));
      }
    }
    productAdvertisers = productAdv.size;
    couponAdvertisers = couponAdv.size;
    actionAdvertisers = actionAdv.size;
    partners = new Set([...productAdv, ...couponAdv, ...actionAdv]).size;
  }
  doc.stats = {
    ...(doc.stats || {}),
    partners,
    advertisersWithOffers: partners,
    joinedPartnersNotImplied: true,
    productAdvertisers,
    couponAdvertisers,
    actionAdvertisers,
    coupons,
    actions,
    products,
    uniqueProducts: unique.size,
    productsPublicEligible,
    uniquePublicEligible: uniquePublic.size,
    lkgCarriedProducts: carried,
    lkgPublicHoldProducts: heldPublic,
    statsSemantics:
      "partners(=advertisersWithOffers)=unique advertisers with ≥1 coupon/action/product in published offers — NOT CJ JOINED count; productAdvertisers=unique product advertisers",
  };
  doc.lkgMerge = {
    schema: PUBLICATION_LKG_SCHEMA,
    carried,
    blocked,
    heldPublic,
    publicEligibleCarried,
    ageHoldApplied: Number(opts._ageHoldApplied) || 0,
    maxAgeHoldPerRun: Math.max(0, Number(opts.maxAgeHoldPerRun) || 25),
    prevUnique: delta.prevUnique,
    nextUniqueBeforeMerge: delta.nextUnique,
    nextUniqueAfterMerge: unique.size,
    publicEligibleAfterMerge: uniquePublic.size,
  };
  doc.note =
    (doc.note ? String(doc.note) + " | " : "") +
    "V51.8-final: NOT_YET_SEEN within freshness → CATALOG_RETAINED + PUBLICATION_ELIGIBLE (pending reverify, no CURRENT label); SOURCE_STALE/collision → PUBLICATION_HOLD; chronic incomplete → gradual HOLD.";

  return {
    doc,
    delta,
    decisions,
    carried,
    blocked,
    heldPublic,
    publicEligibleCarried,
    uniqueAfter: unique.size,
    publicEligibleAfter: uniquePublic.size,
  };
}

/**
 * Fail-closed gate: refuse promote when unique identities shrink without LKG merge recovery.
 * Confirmed out-of-stock / empty / unrecognized availability removals do not consume the
 * ordinary shrinkage budget (otherwise invalid LIVE cards could never be cleared).
 */
export function evaluateProductShrinkageGate(prevDoc, nextDoc, opts = {}) {
  const prevMap = collectUniqueProductMap(prevDoc);
  const nextMap = collectUniqueProductMap(nextDoc);
  const prev = prevMap.size;
  const next = nextMap.size;
  const maxDropAbs =
    opts.maxDropAbs != null && Number.isFinite(Number(opts.maxDropAbs))
      ? Math.max(0, Number(opts.maxDropAbs))
      : 50;
  const maxDropRatio =
    opts.maxDropRatio != null && Number.isFinite(Number(opts.maxDropRatio))
      ? Math.min(1, Math.max(0, Number(opts.maxDropRatio)))
      : 0.03;
  let oosRemediationRemoved = 0;
  for (const [key, row] of prevMap) {
    if (nextMap.has(key)) continue;
    const raw = row?.product?.availability;
    const n =
      raw == null
        ? ""
        : String(raw)
            .trim()
            .toLowerCase()
            .replace(/[_-]+/g, " ")
            .replace(/\s+/g, " ");
    if (!n) {
      // empty string only — null legacy absences are not auto-remediation
      if (raw != null && String(raw).trim() === "") oosRemediationRemoved += 1;
      continue;
    }
    if (/(^|\b)(out of stock|outofstock|sold out|nedostupn)/.test(n)) {
      oosRemediationRemoved += 1;
      continue;
    }
    if (!/(^|\b)(in stock|instock|available|skladem|preorder|pre order|backorder|back order)\b/.test(n)) {
      oosRemediationRemoved += 1;
    }
  }
  const drop = Math.max(0, prev - next);
  const effectiveDrop = Math.max(0, drop - oosRemediationRemoved);
  const ratio = prev > 0 ? effectiveDrop / prev : 0;
  const merged = opts.lkgMerged === true;
  const ok = effectiveDrop <= maxDropAbs || ratio <= maxDropRatio || merged;
  return {
    ok,
    prevUnique: prev,
    nextUnique: next,
    drop,
    effectiveDrop,
    oosRemediationRemoved,
    ratio,
    maxDropAbs,
    maxDropRatio,
    lkgMerged: merged,
    reason: ok
      ? oosRemediationRemoved > 0
        ? "PRODUCT_SHRINKAGE_WITHIN_POLICY_AVAILABILITY_REMEDIATION"
        : "PRODUCT_SHRINKAGE_WITHIN_POLICY"
      : "PRODUCT_UNIQUE_SHRINKAGE_REFUSED",
    note: "Incomplete discovery must merge LKG or stay under drop thresholds before LIVE promote. OOS remediation drops are excluded from the ordinary budget.",
  };
}

/**
 * Identity churn gate: net-stable catalogs can still be unsafe if most identities rotate.
 * Legitimate confirmed removals are allowed when classified and feed-complete.
 */
export function evaluateIdentityChurnGate(delta = {}, opts = {}) {
  const prevUnique = Math.max(0, Number(delta.prevUnique) || 0);
  const removed = Math.max(0, Number(delta.removedCount) || 0);
  const added = Math.max(0, Number(delta.addedCount) || 0);
  const net = Number(delta.netUnique);
  const maxChurnRatio =
    opts.maxChurnRatio != null && Number.isFinite(Number(opts.maxChurnRatio))
      ? Math.min(1, Math.max(0, Number(opts.maxChurnRatio)))
      : 0.25;
  const maxGrowthAbs =
    opts.maxGrowthAbs != null && Number.isFinite(Number(opts.maxGrowthAbs))
      ? Math.max(0, Number(opts.maxGrowthAbs))
      : 500;
  const churnDenom = Math.max(1, prevUnique);
  const removedRatio = removed / churnDenom;
  const addedRatio = added / churnDenom;
  const churnRatio = Math.max(removedRatio, addedRatio);
  const removedByClass = delta.removedByClass || {};
  const confirmedRemoved =
    Number(removedByClass[REMOVAL_CLASS.CONFIRMED_REMOVED] || 0) +
    Number(removedByClass[REMOVAL_CLASS.PARTNER_ENDED] || 0);
  const notYetSeen = Number(removedByClass[REMOVAL_CLASS.NOT_YET_SEEN] || 0);
  const unknown = Number(removedByClass[REMOVAL_CLASS.UNKNOWN] || 0);
  const lkgMerged = opts.lkgMerged === true;
  const feedsComplete = opts.feedsComplete === true;

  // High NOT_YET_SEEN churn without LKG merge is unsafe even if net≈0.
  const unsafePresentationChurn =
    !lkgMerged && notYetSeen + unknown >= Math.max(20, Math.floor(prevUnique * maxChurnRatio));
  // V51.8 (18.11.2026): publicationDelta.netUnique is PRE_LKG_WINDOW_ONLY and can exceed
  // maxGrowthAbs even when applyPublicGrowthBudget deferred all NEW identities (keptNew=0).
  // Public growth is enforced by evaluateLkgGrowthGate + cumulative ledger; do not refuse
  // coupon/price/availability updates of already-approved identities on catalog-window net.
  const publicNetRaw = opts.publicEligibleNetGrowth;
  const publicNet =
    publicNetRaw != null && Number.isFinite(Number(publicNetRaw)) ? Number(publicNetRaw) : null;
  const growthBudgetApplied = opts.growthBudgetApplied === true;
  const unsafeGrowth =
    publicNet != null
      ? publicNet > maxGrowthAbs
      : !growthBudgetApplied && Number.isFinite(net) && net > maxGrowthAbs && lkgMerged;
  const ok =
    !unsafePresentationChurn &&
    !unsafeGrowth &&
    (churnRatio <= maxChurnRatio ||
      lkgMerged ||
      (feedsComplete && confirmedRemoved >= removed * 0.8));

  return {
    ok,
    prevUnique,
    removed,
    added,
    netUnique: Number.isFinite(net) ? net : added - removed,
    publicEligibleNetGrowth: publicNet,
    growthBudgetApplied,
    removedRatio,
    addedRatio,
    churnRatio,
    maxChurnRatio,
    maxGrowthAbs,
    notYetSeen,
    unknown,
    confirmedRemoved,
    lkgMerged,
    feedsComplete,
    unsafePresentationChurn,
    unsafeGrowth,
    reason: ok
      ? "IDENTITY_CHURN_WITHIN_POLICY"
      : unsafeGrowth
        ? "PRODUCT_LKG_GROWTH_REFUSED"
        : "PRODUCT_IDENTITY_CHURN_REFUSED",
    note: "Net-stable promote with massive identity rotation is refused unless LKG-merged or confirmed removals dominate. Public growth uses publicEligibleNetGrowth after growth budget when provided.",
  };
}

/**
 * Growth protection after LKG merge.
 *
 * Catalog retention may temporarily union prev LIVE + new window identities.
 * PUBLIC offer growth must NOT be bypassed via restoreBudget — HOLD retains
 * identity without counting toward public-eligible growth.
 */
export function evaluateLkgGrowthGate(prevUnique, afterUnique, opts = {}) {
  const prev = Math.max(0, Number(prevUnique) || 0);
  const afterCatalog = Math.max(0, Number(afterUnique) || 0);
  const afterPublic =
    opts.publicEligibleAfter != null && Number.isFinite(Number(opts.publicEligibleAfter))
      ? Math.max(0, Number(opts.publicEligibleAfter))
      : afterCatalog;
  const prevPublic =
    opts.prevPublicEligible != null && Number.isFinite(Number(opts.prevPublicEligible))
      ? Math.max(0, Number(opts.prevPublicEligible))
      : prev;
  const maxGrowthAbs =
    opts.maxGrowthAbs != null && Number.isFinite(Number(opts.maxGrowthAbs))
      ? Math.max(0, Number(opts.maxGrowthAbs))
      : 500;
  const maxGrowthRatio =
    opts.maxGrowthRatio != null && Number.isFinite(Number(opts.maxGrowthRatio))
      ? Math.min(1, Math.max(0, Number(opts.maxGrowthRatio)))
      : 0.2;
  const carried = Math.max(0, Number(opts.carried) || 0);
  const heldPublic = Math.max(0, Number(opts.heldPublic) || 0);
  const addedCount = Math.max(0, Number(opts.addedCount) || 0);
  const catalogGrowth = Math.max(0, afterCatalog - prev);
  const publicGrowth = Math.max(0, afterPublic - prevPublic);
  const publicRatio = prevPublic > 0 ? publicGrowth / prevPublic : publicGrowth > 0 ? 1 : 0;
  // restoreBudget is an audit bound for CATALOG retention accounting only — never a public bypass.
  const restoreBudgetCatalog = carried + addedCount + maxGrowthAbs;
  const catalogWithinRetention =
    carried > 0 && catalogGrowth <= restoreBudgetCatalog && heldPublic >= Math.min(carried, catalogGrowth);
  const publicOk = publicGrowth <= maxGrowthAbs || publicRatio <= maxGrowthRatio;
  const forgedRestoreBypass = opts.allowRestoreBudgetPublicBypass === true;
  const ok = publicOk && !forgedRestoreBypass;
  return {
    ok,
    prevUnique: prev,
    afterUnique: afterCatalog,
    publicEligibleAfter: afterPublic,
    prevPublicEligible: prevPublic,
    growth: catalogGrowth,
    publicGrowth,
    publicRatio,
    carried,
    heldPublic,
    addedCount,
    restoreBudget: restoreBudgetCatalog,
    restoreBudgetScope: "CATALOG_RETENTION_ONLY",
    catalogWithinRetention,
    publicOk,
    forgedRestoreBypass,
    maxGrowthAbs,
    maxGrowthRatio,
    reason: ok
      ? publicOk && catalogWithinRetention
        ? "LKG_GROWTH_WITHIN_POLICY"
        : "LKG_PUBLIC_GROWTH_WITHIN_POLICY_CATALOG_RETAINED"
      : forgedRestoreBypass
        ? "PRODUCT_LKG_RESTORE_BUDGET_PUBLIC_BYPASS_REFUSED"
        : "PRODUCT_LKG_PUBLIC_GROWTH_REFUSED",
    note: "Catalog may retain NOT_YET_SEEN via PUBLICATION_HOLD; public-eligible growth uses maxGrowthAbs/ratio only.",
  };
}

/**
 * Build per-identity LKG validation rows for a removed/carried delta.
 */
export function buildLkgIdentityValidationLedger(delta = {}, decisions = []) {
  const byKey = new Map((decisions || []).map((d) => [d.key, d]));
  const rows = [];
  for (const r of delta.removed || []) {
    const d = byKey.get(r.key) || {};
    let lkgClass = d.lkgValidationClass || null;
    if (!lkgClass) {
      if (!r.carryForward) {
        if (r.classId === REMOVAL_CLASS.PARTNER_ENDED) lkgClass = LKG_VALIDATION_CLASS.LKG_PARTNER_ENDED;
        else if (r.classId === REMOVAL_CLASS.NO_PERMISSION)
          lkgClass = LKG_VALIDATION_CLASS.LKG_PERMISSION_REVOKED;
        else if (r.publicationClass === "INVALID_AFFILIATE_URL")
          lkgClass = LKG_VALIDATION_CLASS.LKG_INVALID_URL;
        else if (r.classId === REMOVAL_CLASS.HOLD_COLLISION)
          lkgClass = LKG_VALIDATION_CLASS.LKG_IDENTITY_COLLISION;
        else if (r.classId === REMOVAL_CLASS.CONFIRMED_REMOVED)
          lkgClass = LKG_VALIDATION_CLASS.LKG_CONFIRMED_REMOVED;
        else lkgClass = LKG_VALIDATION_CLASS.LKG_BLOCKED;
      } else if (r.publicationClass === "SOURCE_STALE" || r.hideAsCurrent) {
        lkgClass = LKG_VALIDATION_CLASS.LKG_STALE_PRICE;
      } else if (r.classId === REMOVAL_CLASS.NOT_YET_SEEN) {
        lkgClass = LKG_VALIDATION_CLASS.LKG_PENDING_REVERIFY;
      } else {
        lkgClass = LKG_VALIDATION_CLASS.LKG_PENDING_REVERIFY;
      }
    }
    rows.push({
      compoundIdentity: r.key,
      advertiserId: r.advertiserId,
      productId: r.productId,
      partnerName: r.partnerName || null,
      classId: r.classId,
      publicationClass: r.publicationClass || null,
      carryForward: r.carryForward === true,
      catalogStatus: d.catalogStatus || null,
      publicationEligibility: d.publicationEligibility || null,
      lkgValidationClass: lkgClass,
      lastConfirmedPrice: r.lastConfirmedPrice ?? null,
      lastConfirmedAvailability: r.lastConfirmedAvailability ?? null,
      ageHours: r.ageHours ?? null,
      note: r.note || d.note || null,
      decisionAction: d.action || null,
    });
  }
  const byClass = {};
  for (const row of rows) {
    byClass[row.lkgValidationClass] = (byClass[row.lkgValidationClass] || 0) + 1;
  }
  return {
    schema: PUBLICATION_LKG_SCHEMA + "-identity-validation",
    count: rows.length,
    byClass,
    rows,
  };
}

/**
 * Release PUBLICATION_HOLD when the identity is present in the current fetch window.
 * Presence is not an authoritative source age. A verified price label stays forbidden
 * unless the row already carries one. Does not invent products.
 */
export function releaseLkgHoldsAgainstSource(doc, sourceVerifiedKeys, opts = {}) {
  const keys =
    sourceVerifiedKeys instanceof Set
      ? sourceVerifiedKeys
      : new Set(sourceVerifiedKeys || []);
  const endedAdvertisers =
    opts.endedAdvertisers instanceof Set
      ? opts.endedAdvertisers
      : new Set(opts.endedAdvertisers || []);
  const revokedAdvertisers =
    opts.revokedAdvertisers instanceof Set
      ? opts.revokedAdvertisers
      : new Set(opts.revokedAdvertisers || []);
  const out = clonePublicationDoc(doc || {});
  const seen = new Set();
  let holdTotal = 0;
  let reverifyAttempted = 0;
  let reverified = 0;
  let released = 0;
  let remainingHold = 0;
  let confirmedRemoved = 0;
  let blocked = 0;
  const releases = [];

  for (const sec of out.sections || []) {
    for (const p of sec.products || []) {
      if (!p) continue;
      const isHold =
        p.lkgPublicHold === true ||
        p.publicOffer === false ||
        p.hideAsCurrent === true ||
        p.publicationEligibility === PUBLICATION_ELIGIBILITY.PUBLICATION_HOLD;
      // Fail-closed: missing/undefined publicationReady is not reverify material unless hold.
      if (p.publicationReady !== true && !isHold) continue;
      const key = compoundProductKey(p.advertiserId, p.productId, p.productVariant);
      if (!isHold && !p.lkgCarried) continue;
      const firstSeen = !seen.has(key);
      if (firstSeen) seen.add(key);
      if (firstSeen && isHold) holdTotal += 1;
      if (firstSeen) reverifyAttempted += 1;
      if (endedAdvertisers.has(String(p.advertiserId))) {
        if (firstSeen) blocked += 1;
        if (firstSeen && isHold) remainingHold += 1;
        p.publicationEligibility = PUBLICATION_ELIGIBILITY.PUBLICATION_BLOCKED;
        p.lkgValidationClass = LKG_VALIDATION_CLASS.LKG_PARTNER_ENDED;
        continue;
      }
      if (revokedAdvertisers.has(String(p.advertiserId))) {
        if (firstSeen) blocked += 1;
        if (firstSeen && isHold) remainingHold += 1;
        p.publicationEligibility = PUBLICATION_ELIGIBILITY.PUBLICATION_BLOCKED;
        p.lkgValidationClass = LKG_VALIDATION_CLASS.LKG_PERMISSION_REVOKED;
        continue;
      }
      if (!isTrustedAffiliateUrl(p.affiliateUrl)) {
        if (firstSeen) blocked += 1;
        if (firstSeen && isHold) remainingHold += 1;
        p.publicationEligibility = PUBLICATION_ELIGIBILITY.PUBLICATION_BLOCKED;
        p.lkgValidationClass = LKG_VALIDATION_CLASS.LKG_INVALID_URL;
        continue;
      }
      if (!keys.has(key)) {
        if (firstSeen && isHold) remainingHold += 1;
        continue;
      }
      if (firstSeen) reverified += 1;
      if (!isHold) continue;
      p.lkgPublicHold = false;
      p.hideAsCurrent = false;
      p.publicOffer = true;
      p.publishable = true;
      p.publicationReady = true;
      p.publicationEligibility = PUBLICATION_ELIGIBILITY.PUBLICATION_ELIGIBLE;
      const authoritativeFresh =
        p.sourceFreshLabelForbidden !== true &&
        (p.freshnessStatus === "SOURCE_FRESH" || p.freshnessStatus === "SOURCE_VERIFIED");
      p.lkgValidationClass = authoritativeFresh
        ? LKG_VALIDATION_CLASS.LKG_ELIGIBLE_VERIFIED
        : LKG_VALIDATION_CLASS.LKG_PENDING_REVERIFY;
      if (!authoritativeFresh) {
        if (
          !p.freshnessStatus ||
          p.freshnessStatus === "UNKNOWN" ||
          p.freshnessStatus === "SOURCE_VERIFIED"
        ) {
          p.freshnessStatus = "LAST_KNOWN_PENDING_REVERIFY";
        }
        p.freshnessReason = "LKG_HOLD_RELEASED_SEEN_WITHOUT_AUTHORITATIVE_SOURCE_AGE";
        p.sourceFreshLabelForbidden = true;
      }
      if (firstSeen) {
        released += 1;
        releases.push({ key, action: "RELEASE_HOLD_TO_PUBLIC_ELIGIBLE" });
      }
    }
  }

  const progress = {
    schema: PUBLICATION_LKG_SCHEMA + "-hold-reverify-progress",
    LKG_HOLD_TOTAL: holdTotal,
    LKG_REVERIFY_ATTEMPTED: reverifyAttempted,
    LKG_REVERIFIED: reverified,
    LKG_RELEASED_TO_PUBLIC: released,
    LKG_REMAINING_HOLD: Math.max(0, holdTotal - released),
    LKG_CONFIRMED_REMOVED: confirmedRemoved,
    LKG_BLOCKED: blocked,
    releasesSample: releases.slice(0, 40),
  };
  out.lkgHoldReverify = progress;
  // Refresh public-eligible stats
  let productsPublicEligible = 0;
  const uniquePublic = new Set();
  for (const sec of out.sections || []) {
    for (const p of sec.products || []) {
      if (!isPublicOfferEligible(p)) continue;
      productsPublicEligible += 1;
      uniquePublic.add(compoundProductKey(p.advertiserId, p.productId, p.productVariant));
    }
  }
  out.stats = {
    ...(out.stats || {}),
    productsPublicEligible,
    uniquePublicEligible: uniquePublic.size,
  };
  return { doc: out, progress, publicEligibleAfter: uniquePublic.size };
}

export function summarizeLkgHoldProgress(doc) {
  let hold = 0;
  let eligible = 0;
  let blocked = 0;
  for (const sec of doc?.sections || []) {
    for (const p of sec.products || []) {
      if (!p || p.publicationReady !== true) continue;
      if (p.publicationEligibility === PUBLICATION_ELIGIBILITY.PUBLICATION_BLOCKED) blocked += 1;
      else if (
        p.lkgPublicHold === true ||
        p.publicationEligibility === PUBLICATION_ELIGIBILITY.PUBLICATION_HOLD
      )
        hold += 1;
      else if (isPublicOfferEligible(p)) eligible += 1;
    }
  }
  return {
    LKG_HOLD_TOTAL: hold,
    PUBLICATION_ELIGIBLE: eligible,
    PUBLICATION_BLOCKED: blocked,
  };
}

export const PUBLIC_GROWTH_BUDGET_SCHEMA = "iu-cj-affiliate-phase3z-public-growth-budget-v51";

/** Sidecar artifact — full deferred-new keys (offers JSON keeps sample ≤200). */
export const DEFERRED_NEW_LEDGER_SCHEMA = "iu-affiliate-cj-deferred-new-ledger-v51";
export const DEFERRED_NEW_LEDGER_FILENAME = "iu-affiliate-cj-deferred-new-ledger-v51.json";
/** Keys-only gzip companion (see iu-cj-affiliate-deferred-new-keys-persist-v51-8.mjs). */
export const DEFERRED_NEW_KEYS_JSONL_GZ = "iu-affiliate-cj-deferred-new-keys-v51.jsonl.gz";
export const DEFERRED_NEW_KEYS_META_FILENAME = "iu-affiliate-cj-deferred-new-keys-v51.meta.json";

/**
 * Build durable deferred-new ledger document (keys + reasons).
 * Prefer writing this sidecar over embedding full keys into offers-public JSON.
 */
export function buildDeferredNewLedgerDocument(deferredNewKeys, opts = {}) {
  const keys = Array.isArray(deferredNewKeys) ? deferredNewKeys.map(String) : [];
  const reason = String(opts.reason || "PER_RUN_GROWTH_BUDGET");
  const budget = opts.budget || null;
  const productsByKey =
    opts.productsByKey instanceof Map
      ? opts.productsByKey
      : opts.productsByKey && typeof opts.productsByKey === "object"
        ? new Map(Object.entries(opts.productsByKey))
        : null;
  const catalogGeneration =
    opts.catalogGeneration != null && Number.isFinite(Number(opts.catalogGeneration))
      ? Number(opts.catalogGeneration)
      : opts.catalogGeneration === null
        ? null
        : "UNKNOWN";
  return {
    schema: DEFERRED_NEW_LEDGER_SCHEMA,
    updatedAt: opts.nowIso || new Date().toISOString(),
    runId: opts.runId != null && String(opts.runId).trim() ? String(opts.runId) : "UNKNOWN",
    catalogGeneration,
    deferredNewCount: keys.length,
    reason,
    preferredCurrency: String(opts.preferredCurrency || "CZK").toUpperCase(),
    budget: budget
      ? {
          allowedNew: budget.allowedNew,
          cumulativeAddedSinceBaseline: budget.cumulativeAddedSinceBaseline,
          cumulativeRemaining: budget.cumulativeRemaining,
          uncappedMode: budget.uncappedMode === true,
          maxCumulativeAbs: budget.maxCumulativeAbs,
          maxGrowthAbs: budget.maxGrowthAbs,
          maxGrowthRatio: budget.maxGrowthRatio,
        }
      : null,
    keys,
    entries: keys.map((key) => {
      const [advertiserId, productId] = String(key).split("|");
      const src = productsByKey ? productsByKey.get(key) : null;
      const affiliateUrl = src?.affiliateUrl || null;
      const affiliateUrlOk =
        typeof affiliateUrl === "string" &&
        /^https:\/\/(www\.)?(kqzyfj|jdoqocy|tkqlhce|dpbolvw|anrdoezrs|pjatr)\.(com|net)\//i.test(
          affiliateUrl
        );
      return {
        key,
        advertiserId: advertiserId || null,
        productId: productId || null,
        stableProductKey: key,
        partnership: src?.partnerName || src?.partnership || null,
        sourceFeedId: src?.feedId || null,
        category: src?.sectionKey || src?.category || null,
        currency: src?.currency || null,
        currentPrice: src?.currentPrice ?? null,
        availability: src?.availability ?? null,
        czEligibility:
          src?.czEligibility != null
            ? src.czEligibility
            : src?.currency
              ? String(src.currency).toUpperCase() === "CZK"
                ? "CURRENCY_CZK"
                : "CURRENCY_NON_CZK"
              : "UNKNOWN",
        affiliateUrlPresent: Boolean(affiliateUrl),
        affiliateUrlValidated: affiliateUrlOk,
        lkgHold: src?.lkgPublicHold === true,
        publicationEligibility: src?.publicationEligibility || "UNKNOWN",
        publicationDecision: "DEFERRED_NEW",
        decision: "DEFERRED_NEW",
        reason,
        deferredAt: opts.nowIso || new Date().toISOString(),
      };
    }),
    sampleOnlyInOffers: true,
    uncappedMode: budget?.uncappedMode === true,
    growthGateLocked: budget?.uncappedMode !== true,
    evidenceCompleteness: "FULL_KEYS",
    note:
      "Full deferred-new identity ledger. Offers publicGrowthBudget keeps sample≤200 for size. When ledger is missing historically, reconstruct via durable PUBLICATION_ELIGIBLE not-in-public (expect small gap vs deferredNew count). Never invent SOURCE_CURRENT. Missing enrichment fields are UNKNOWN — never undefined.",
  };
}

/**
 * Per-run + cumulative public growth budget.
 * Prevents splitting one exceptional +47% candidate into repeated +500 batches.
 */
export function computePublicGrowthBudget(prevPublicUnique, opts = {}) {
  const prev = Math.max(0, Number(prevPublicUnique) || 0);
  const uncappedMode = opts.uncappedMode === true;
  const maxGrowthAbs =
    opts.maxGrowthAbs != null && Number.isFinite(Number(opts.maxGrowthAbs))
      ? Math.max(0, Number(opts.maxGrowthAbs))
      : 500;
  const maxGrowthRatio =
    opts.maxGrowthRatio != null && Number.isFinite(Number(opts.maxGrowthRatio))
      ? Math.min(1, Math.max(0, Number(opts.maxGrowthRatio)))
      : 0.2;
  const surgeRatio =
    opts.surgeRatio != null && Number.isFinite(Number(opts.surgeRatio))
      ? Math.min(1, Math.max(0, Number(opts.surgeRatio)))
      : 0.5;
  const newCandidates = Math.max(0, Number(opts.newCandidatesCount) || 0);
  const surgePause =
    uncappedMode && prev > 0 && newCandidates / prev > surgeRatio;
  // Default (capped): min(abs, ratio*prev). Uncapped (opt-in only): ratio-only per run; no fixed 500 cumulative.
  const perRun = uncappedMode
    ? Math.floor(prev * maxGrowthRatio + 1e-9)
    : Math.min(maxGrowthAbs, Math.floor(prev * maxGrowthRatio + 1e-9));
  const cumulativeAdded = Math.max(0, Number(opts.cumulativeAddedSinceBaseline) || 0);
  const maxCumulativeAbs = uncappedMode
    ? Number.MAX_SAFE_INTEGER
    : opts.maxCumulativeAbs != null && Number.isFinite(Number(opts.maxCumulativeAbs))
      ? Math.max(0, Number(opts.maxCumulativeAbs))
      : maxGrowthAbs;
  const cumulativeRemaining = uncappedMode
    ? perRun
    : Math.max(0, maxCumulativeAbs - cumulativeAdded);
  // Surge must NOT zero the per-run drip. Legitimate large backlogs (1k/10k) continue
  // gradually via ratio budget + checkpoints; surge only flags owner review / anomaly.
  // True dump protection remains the per-run ratio bound (never admit the whole surge).
  let allowedNew = Math.min(perRun, cumulativeRemaining);
  // Optional hard clamp (e.g. first production batch max 25) — never raises budget.
  if (opts.maxAllowedNew != null && Number.isFinite(Number(opts.maxAllowedNew))) {
    allowedNew = Math.min(allowedNew, Math.max(0, Math.floor(Number(opts.maxAllowedNew))));
  }
  return {
    prevPublicUnique: prev,
    maxGrowthAbs: uncappedMode ? null : maxGrowthAbs,
    maxGrowthRatio,
    perRunBudget: perRun,
    maxCumulativeAbs: uncappedMode ? null : maxCumulativeAbs,
    cumulativeAddedSinceBaseline: cumulativeAdded,
    cumulativeRemaining: uncappedMode ? null : cumulativeRemaining,
    allowedNew,
    maxAllowedNew:
      opts.maxAllowedNew != null && Number.isFinite(Number(opts.maxAllowedNew))
        ? Math.max(0, Math.floor(Number(opts.maxAllowedNew)))
        : null,
    uncappedMode,
    surgeRatio,
    surgePause,
    exceptionalGrowthRequiresOwner: uncappedMode
      ? surgePause === true
      : cumulativeRemaining <= 0 && cumulativeAdded >= maxCumulativeAbs,
    note: uncappedMode
      ? surgePause
        ? "UNCAPPED_SURGE_DRIP — candidate surge exceeds surgeRatio; per-run ratio drip continues; remainder deferred for checkpoints; owner review for anomaly vs backlog."
        : "UNCAPPED_RATIO_BOUNDED — no fixed absolute cumulative; per-run still ratio-capped."
      : undefined,
  };
}

function placedRowId(kind, row) {
  const advertiserId = String(row && row.advertiserId || "");
  const itemId = String(row && (row.productId || row.offerId) || "");
  const variant = String(row && row.productVariant || "");
  return kind + "\n" + advertiserId + "\n" + itemId + "\n" + variant;
}

/**
 * Keep sectionKeys equal to sections that still contain the row.
 * A growth trim can drop one placement and leave the other row listing it.
 */
export function reconcileSectionKeysToPlacedRows(doc) {
  const placed = new Map();
  for (const section of doc?.sections || []) {
    const parent = section.sectionKey || "";
    for (const kind of ["products", "coupons", "actions"]) {
      for (const row of section[kind] || []) {
        if (!row) continue;
        const id = placedRowId(kind, row);
        const own = row.sectionKey || parent;
        if (!placed.has(id)) placed.set(id, []);
        const list = placed.get(id);
        if (own && !list.includes(own)) list.push(own);
      }
    }
  }
  for (const section of doc?.sections || []) {
    const parent = section.sectionKey || "";
    for (const kind of ["products", "coupons", "actions"]) {
      for (const row of section[kind] || []) {
        if (!row || !Array.isArray(row.sectionKeys)) continue;
        const actual = placed.get(placedRowId(kind, row)) || [];
        const own = row.sectionKey || parent;
        const next = [];
        if (own && actual.includes(own)) next.push(own);
        for (const key of actual) {
          if (key && !next.includes(key)) next.push(key);
        }
        row.sectionKeys = next;
      }
    }
  }
  return doc;
}

/**
 * Trim NEXT public doc so newly added identities respect growth budget.
 * Always keeps previously-LIVE public identities. Prefers preferredCurrency for new slots.
 */
export function applyPublicGrowthBudget(nextDoc, prevDoc, opts = {}) {
  const doc = clonePublicationDoc(nextDoc || {});
  const prevMap = collectPublicEligibleProductMap(prevDoc);
  const preferredCurrency = String(opts.preferredCurrency || "CZK").toUpperCase();
  const requirePrice = opts.requirePrice !== false;

  const newCandidates = [];
  const seenNew = new Set();
  for (const sec of doc.sections || []) {
    for (const p of sec.products || []) {
      if (!isPublicOfferEligible(p)) continue;
      const key = compoundProductKey(p.advertiserId, p.productId, p.productVariant);
      if (!key || key === "|" || prevMap.has(key) || seenNew.has(key)) continue;
      if (requirePrice && !(Number(p.currentPrice) > 0)) continue;
      seenNew.add(key);
      const cur = String(p.currency || "").toUpperCase();
      newCandidates.push({
        key,
        product: p,
        prefer: cur === preferredCurrency ? 1 : 0,
        ts: String(p.lastSourceMatchAt || p.priceVerifiedAt || p.updatedAt || ""),
      });
    }
  }
  newCandidates.sort((a, b) => {
    if (b.prefer !== a.prefer) return b.prefer - a.prefer;
    return String(b.ts).localeCompare(String(a.ts));
  });

  // Budget after candidate enumeration so uncapped surgePause can see the batch size.
  const budget = computePublicGrowthBudget(prevMap.size, {
    ...opts,
    newCandidatesCount: newCandidates.length,
  });

  const keepNew = new Set(newCandidates.slice(0, budget.allowedNew).map((r) => r.key));
  const deferredNew = newCandidates.slice(budget.allowedNew).map((r) => r.key);

  for (const sec of doc.sections || []) {
    if (!Array.isArray(sec.products)) continue;
    sec.products = sec.products.filter((p) => {
      // Fail-closed: missing/undefined publicationReady stays out of public growth budget.
      if (!p || p.publicationReady !== true) return true;
      const key = compoundProductKey(p.advertiserId, p.productId, p.productVariant);
      if (prevMap.has(key)) return true;
      // LKG carry / unauthorized-loss recovery restores prior public identities — not DEFERRED_NEW growth.
      if (p.lkgCarried === true || p.lkgRecovered === true) return true;
      // Non-eligible rows (HOLD/BLOCKED) may remain for audit; they are not public growth.
      if (!isPublicOfferEligible(p)) return true;
      // Any NEW public-eligible identity must be explicitly inside the budgeted keep set.
      return keepNew.has(key);
    });
  }

  let uniquePublic = 0;
  const u = new Set();
  for (const sec of doc.sections || []) {
    for (const p of sec.products || []) {
      if (!isPublicOfferEligible(p)) continue;
      u.add(compoundProductKey(p.advertiserId, p.productId, p.productVariant));
    }
  }
  uniquePublic = u.size;

  const deferReason =
    budget.cumulativeRemaining <= 0
      ? "CUMULATIVE_BUDGET_EXHAUSTED"
      : "PER_RUN_GROWTH_BUDGET";
  const deferredLedgerSample = deferredNew.slice(0, 200).map((key) => {
    const [advertiserId, productId] = String(key).split("|");
    return {
      PRODUCT_ID: productId || null,
      ADVERTISER_ID: advertiserId || null,
      PREVIOUS_STATE: "NOT_IN_PUBLIC",
      CANDIDATE_STATE: "PUBLICATION_ELIGIBLE_NEW",
      GROWTH_CLASS: "EXCEPTIONAL_NEW",
      DECISION: "DEFERRED_NEW",
      REASON: deferReason,
    };
  });
  const productsByKey = new Map();
  for (const sec of doc.sections || []) {
    for (const p of sec.products || []) {
      if (!p) continue;
      const k = compoundProductKey(p.advertiserId, p.productId, p.productVariant);
      if (k && k !== "|") productsByKey.set(k, p);
    }
  }
  if (opts.productsByKey instanceof Map) {
    for (const [k, v] of opts.productsByKey) productsByKey.set(k, v);
  }
  const deferredLedger = buildDeferredNewLedgerDocument(deferredNew, {
    reason: deferReason,
    budget,
    preferredCurrency,
    nowIso: opts.nowIso,
    runId: opts.runId || null,
    catalogGeneration: opts.catalogGeneration != null ? opts.catalogGeneration : "UNKNOWN",
    productsByKey,
  });
  doc.publicGrowthBudget = {
    schema: PUBLIC_GROWTH_BUDGET_SCHEMA,
    ...budget,
    preferredCurrency,
    newCandidates: newCandidates.length,
    keptNew: keepNew.size,
    deferredNew: deferredNew.length,
    publicEligibleAfter: uniquePublic,
    deferredDecisionLedgerSample: deferredLedgerSample,
    deferredNewLedgerSchema: DEFERRED_NEW_LEDGER_SCHEMA,
    deferredNewLedgerFile: DEFERRED_NEW_LEDGER_FILENAME,
    deferredNewKeysFile: DEFERRED_NEW_KEYS_JSONL_GZ,
    deferredNewKeysMetaFile: DEFERRED_NEW_KEYS_META_FILENAME,
    deferredNewKeysPersistedInOffers: opts.attachDeferredNewKeys === true,
    deferredNewKeysPersistedSidecar: false,
    deferredNewKeysForPublicPages: false,
    note:
      deferredNew.length > 0
        ? "ROUTINE_SAFE_NEW_PRODUCT capped; remainder is EXCEPTIONAL_GROWTH (owner approval / cumulative budget)."
        : "Within routine public growth budget",
  };
  if (opts.attachDeferredNewKeys === true) {
    doc.publicGrowthBudget.deferredNewKeys = deferredNew;
  }
  reconcileSectionKeysToPlacedRows(doc);

  return {
    doc,
    budget,
    keptNew: [...keepNew],
    deferredNew,
    deferredNewKeys: deferredNew.slice(),
    deferReason,
    deferredLedger,
    publicEligibleAfter: uniquePublic,
    prevPublicEligible: prevMap.size,
    publicGrowth: Math.max(0, uniquePublic - prevMap.size),
  };
}

/** @deprecated alias — prefer buildDeferredNewLedgerDocument */
export function buildDeferredNewLedgerArtifact(opts = {}) {
  return buildDeferredNewLedgerDocument(opts.deferredNewKeys || opts.keys || [], opts);
}

export function emptyPublicGrowthBudgetLedger(opts = {}) {
  return {
    schema: PUBLIC_GROWTH_BUDGET_SCHEMA,
    updatedAt: opts.nowIso || new Date().toISOString(),
    baselineLiveUnique: Number(opts.baselineLiveUnique) || 0,
    baselineSnapshotAt: opts.baselineSnapshotAt || null,
    baselineSnapshotId: opts.baselineSnapshotId || null,
    maxCumulativeAbs: opts.maxCumulativeAbs != null ? Number(opts.maxCumulativeAbs) : 500,
    cumulativeAddedSinceBaseline: 0,
    lastAdded: 0,
    lastRunId: null,
    lastDecision: null,
    exceptionalCandidate: null,
    ownerUnlock: null,
  };
}

/**
 * Normalize + fail-closed resolve for the cumulative public growth ledger.
 * Missing / empty / corrupt / zero-while-LIVE must NEVER reopen +500 after first LIVE
 * (incident #13843). Owner unlock is the only intentional reopen path.
 */
export function resolvePublicGrowthBudgetLedger(rawLedger, opts = {}) {
  const nowIso = opts.nowIso || new Date().toISOString();
  const maxCum =
    opts.maxCumulativeAbs != null && Number.isFinite(Number(opts.maxCumulativeAbs))
      ? Math.max(0, Number(opts.maxCumulativeAbs))
      : 500;
  const liveEnabled = opts.liveEnabled === true;
  const baselineLiveUnique = Number(opts.baselineLiveUnique) || 0;
  const baselineSnapshotAt = opts.baselineSnapshotAt || null;
  const baselineSnapshotId = opts.baselineSnapshotId || null;

  const exhaust = (reason, base = null) => {
    const ledger = emptyPublicGrowthBudgetLedger({
      nowIso,
      baselineLiveUnique:
        Number(base?.baselineLiveUnique) || baselineLiveUnique || 0,
      baselineSnapshotAt: base?.baselineSnapshotAt || baselineSnapshotAt,
      baselineSnapshotId: base?.baselineSnapshotId || baselineSnapshotId,
      maxCumulativeAbs: Number(base?.maxCumulativeAbs) || maxCum,
    });
    ledger.cumulativeAddedSinceBaseline = Number(ledger.maxCumulativeAbs) || maxCum;
    ledger.lastDecision = {
      note: reason,
      maxCumulativeAbs: ledger.maxCumulativeAbs,
      cumulativeAddedSinceBaseline: ledger.cumulativeAddedSinceBaseline,
      cumulativeRemaining: 0,
      allowedNew: 0,
    };
    ledger.failClosed = {
      at: nowIso,
      reason,
      incidentClass: "GROWTH_LEDGER_FAIL_CLOSED",
    };
    if (base?.exceptionalCandidate) ledger.exceptionalCandidate = base.exceptionalCandidate;
    if (base?.ownerUnlock) ledger.ownerUnlock = base.ownerUnlock;
    if (base?.restoration) ledger.restoration = base.restoration;
    return { ledger, failClosed: true, reason };
  };

  if (rawLedger == null || typeof rawLedger !== "object" || Array.isArray(rawLedger)) {
    if (liveEnabled) return exhaust("FAIL_CLOSED_MISSING_OR_NULL_GROWTH_LEDGER");
    return {
      ledger: emptyPublicGrowthBudgetLedger({
        nowIso,
        baselineLiveUnique,
        baselineSnapshotAt,
        baselineSnapshotId,
        maxCumulativeAbs: maxCum,
      }),
      failClosed: false,
      reason: "BOOTSTRAP_EMPTY_LEDGER_PRE_LIVE",
    };
  }

  if (String(rawLedger.schema || "") !== PUBLIC_GROWTH_BUDGET_SCHEMA) {
    if (liveEnabled) return exhaust("FAIL_CLOSED_INVALID_GROWTH_LEDGER_SCHEMA", rawLedger);
    return {
      ledger: emptyPublicGrowthBudgetLedger({
        nowIso,
        baselineLiveUnique,
        baselineSnapshotAt,
        baselineSnapshotId,
        maxCumulativeAbs: maxCum,
      }),
      failClosed: false,
      reason: "BOOTSTRAP_INVALID_SCHEMA_PRE_LIVE",
    };
  }

  const ledger = {
    ...emptyPublicGrowthBudgetLedger({
      nowIso,
      baselineLiveUnique: Number(rawLedger.baselineLiveUnique) || baselineLiveUnique,
      baselineSnapshotAt: rawLedger.baselineSnapshotAt || baselineSnapshotAt,
      baselineSnapshotId: rawLedger.baselineSnapshotId || baselineSnapshotId,
      maxCumulativeAbs:
        Number.isFinite(Number(rawLedger.maxCumulativeAbs)) && Number(rawLedger.maxCumulativeAbs) >= 0
          ? Number(rawLedger.maxCumulativeAbs)
          : maxCum,
    }),
    lastAdded: Number(rawLedger.lastAdded) || 0,
    lastRunId: rawLedger.lastRunId || null,
    lastDecision: rawLedger.lastDecision || null,
    exceptionalCandidate: rawLedger.exceptionalCandidate || null,
    ownerUnlock: rawLedger.ownerUnlock || null,
    restoration: rawLedger.restoration || null,
  };

  const cumRaw = rawLedger.cumulativeAddedSinceBaseline;
  const cum = Number(cumRaw);
  const ownerAllows =
    ledger.ownerUnlock &&
    (ledger.ownerUnlock.allowNewGrowth === true ||
      ledger.ownerUnlock.allowGrowth === true ||
      Number(ledger.ownerUnlock.additionalAbs) > 0);

  if (!Number.isFinite(cum) || cum < 0) {
    if (liveEnabled) return exhaust("FAIL_CLOSED_CORRUPT_CUMULATIVE", ledger);
    ledger.cumulativeAddedSinceBaseline = 0;
    return { ledger, failClosed: false, reason: "CORRUPT_CUMULATIVE_RESET_PRE_LIVE" };
  }
  if (cum > ledger.maxCumulativeAbs) {
    ledger.cumulativeAddedSinceBaseline = ledger.maxCumulativeAbs;
    ledger.failClosed = {
      at: nowIso,
      reason: "FAIL_CLOSED_CUMULATIVE_CLAMP",
      incidentClass: "GROWTH_LEDGER_FAIL_CLOSED",
    };
    return { ledger, failClosed: true, reason: "FAIL_CLOSED_CUMULATIVE_CLAMP" };
  }

  // #13843: empty/zero cumulative while LIVE must not reopen a fresh +500 batch.
  if (liveEnabled && cum === 0 && !ownerAllows) {
    return exhaust("FAIL_CLOSED_ZERO_CUMULATIVE_WHILE_LIVE", ledger);
  }

  ledger.cumulativeAddedSinceBaseline = cum;
  return { ledger, failClosed: false, reason: "LEDGER_OK" };
}

export function applyCumulativeGrowthLedger(ledger, applied) {
  const out = {
    ...(ledger && typeof ledger === "object" ? ledger : emptyPublicGrowthBudgetLedger()),
  };
  out.schema = PUBLIC_GROWTH_BUDGET_SCHEMA;
  out.updatedAt = applied?.nowIso || new Date().toISOString();
  if (!out.baselineSnapshotAt && applied?.baselineSnapshotAt) {
    out.baselineSnapshotAt = applied.baselineSnapshotAt;
    out.baselineLiveUnique = Number(applied.baselineLiveUnique) || out.baselineLiveUnique || 0;
    out.baselineSnapshotId = applied.baselineSnapshotId || null;
  }
  const added = Math.max(0, Number(applied?.keptNewCount) || 0);
  // Never advance cumulative from a fail-closed exhausted placeholder using keptNew>0
  // without an explicit owner unlock (blocks #13843-class writes).
  const ownerAllows =
    out.ownerUnlock &&
    (out.ownerUnlock.allowNewGrowth === true ||
      out.ownerUnlock.allowGrowth === true ||
      Number(out.ownerUnlock.additionalAbs) > 0);
  if (added > 0 && out.failClosed && !ownerAllows) {
    out.lastAdded = 0;
    out.lastRunId = applied?.runId || null;
    out.lastDecision = {
      note: "FAIL_CLOSED_REFUSED_CUMULATIVE_ADVANCE_WITH_NEW_GROWTH",
      refusedKeptNew: added,
      cumulativeAddedSinceBaseline: out.cumulativeAddedSinceBaseline,
    };
    if (applied?.exceptionalCandidate) out.exceptionalCandidate = applied.exceptionalCandidate;
    return out;
  }
  out.cumulativeAddedSinceBaseline = Math.max(0, Number(out.cumulativeAddedSinceBaseline) || 0) + added;
  out.lastAdded = added;
  out.lastRunId = applied?.runId || null;
  out.lastDecision = applied?.decision || null;
  if (applied?.exceptionalCandidate) out.exceptionalCandidate = applied.exceptionalCandidate;
  if (applied?.ownerUnlock) out.ownerUnlock = applied.ownerUnlock;
  return out;
}
