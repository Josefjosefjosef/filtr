#!/usr/bin/env node
/**
 * V51.8-c4 — publication LKG merge + public/hold split + growth/restoreBudget selftest.
 */
import {
  REMOVAL_CLASS,
  PUBLICATION_ELIGIBILITY,
  LKG_VALIDATION_CLASS,
  buildPublicationDeltaLedger,
  mergeLkgPublishedProducts,
  clonePublicationDoc,
  evaluateProductShrinkageGate,
  evaluateIdentityChurnGate,
  evaluateLkgGrowthGate,
  applyPublicGrowthBudget,
  computePublicGrowthBudget,
  applyCumulativeGrowthLedger,
  emptyPublicGrowthBudgetLedger,
  resolvePublicGrowthBudgetLedger,
  classifyMissingPublishedProduct,
  buildLkgIdentityValidationLedger,
  isPublicOfferEligible,
  collectPublicEligibleProductMap,
  collectUniqueProductMap,
  releaseLkgHoldsAgainstSource,
  compoundProductKey,
} from "./iu-cj-affiliate-phase3z-publication-lkg-v51-8.mjs";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const prev = {
  liveEnabled: true,
  sections: [
    {
      sectionKey: "aff-elektro",
      advertiserId: "1",
      partnerName: "A",
      coupons: [],
      actions: [],
      products: [
        {
          advertiserId: "1",
          productId: "keep-missing",
          // CP852 mojibake for "Šatní" — must be repaired on LKG carry
          title: "┼áatn├ş sk┼Ö├ş┼ł",
          imageUrl: "https://example.com/a.jpg",
          currentPrice: 10,
          currency: "CZK",
          affiliateUrl: "https://www.kqzyfj.com/click-101883843-1",
          publicationReady: true,
          lastSuccessfulRefreshAt: new Date().toISOString(),
        },
        {
          advertiserId: "1",
          productId: "stay",
          title: "Stay",
          imageUrl: "https://example.com/b.jpg",
          currentPrice: 11,
          currency: "CZK",
          affiliateUrl: "https://www.kqzyfj.com/click-101883843-2",
          publicationReady: true,
        },
      ],
    },
  ],
};

const nextShrunk = {
  liveEnabled: false,
  sections: [
    {
      sectionKey: "aff-elektro",
      advertiserId: "1",
      partnerName: "A",
      coupons: [],
      actions: [],
      products: [
        {
          advertiserId: "1",
          productId: "stay",
          title: "Stay",
          imageUrl: "https://example.com/b.jpg",
          currentPrice: 11,
          currency: "CZK",
          affiliateUrl: "https://www.kqzyfj.com/click-101883843-2",
          publicationReady: true,
        },
        {
          advertiserId: "1",
          productId: "new",
          title: "New",
          imageUrl: "https://example.com/c.jpg",
          currentPrice: 12,
          currency: "CZK",
          affiliateUrl: "https://www.kqzyfj.com/click-101883843-3",
          publicationReady: true,
        },
      ],
    },
  ],
};

const delta = buildPublicationDeltaLedger(prev, nextShrunk, {
  incompleteAdvertisers: new Set(["1"]),
  fetchedAdvertisers: new Set(["1"]),
});
assert(delta.removedCount === 1, "one removed");
assert(delta.addedCount === 1, "one added");
assert(delta.removed[0].classId === REMOVAL_CLASS.NOT_YET_SEEN, "not yet seen");
assert(delta.removed[0].carryForward === true, "carry");

const merged = mergeLkgPublishedProducts(nextShrunk, prev, {
  incompleteAdvertisers: new Set(["1"]),
  fetchedAdvertisers: new Set(["1"]),
});
assert(merged.carried === 1, "carried one");
assert(merged.uniqueAfter === 3, "unique restored to 3");
assert(merged.heldPublic === 0, "fresh NOT_YET_SEEN stays public-eligible (final)");
assert(merged.publicEligibleAfter === 3, "public eligible includes pending-reverify LKG");
const keptProd = merged.doc.sections[0].products.find((p) => p.productId === "keep-missing");
assert(
  keptProd.publicationEligibility === PUBLICATION_ELIGIBILITY.PUBLICATION_ELIGIBLE,
  "not-yet-seen keep public"
);
assert(keptProd.title === "Šatní skříň", "LKG carry repairs CP852 mojibake title");
assert(keptProd.utf8Normalize?.titleRepaired === true, "LKG carry utf8Normalize flag");
assert(isPublicOfferEligible(keptProd) === true, "pending-reverify still public-eligible");
assert(keptProd.freshnessStatus === "LAST_KNOWN_PENDING_REVERIFY", "pending freshness");
assert(keptProd.sourceFreshLabelForbidden === true, "no CURRENT label");
assert(keptProd.freshnessStatus !== "SOURCE_VERIFIED", "pending carry is not source verified");
assert(Date.parse(keptProd.nextCheckAt) > Date.now(), "missing next check is scheduled");
const datedPrev = JSON.parse(JSON.stringify(prev));
datedPrev.sections[0].products[0].nextCheckAt = "2026-11-28T19:49:15.932Z";
const datedMerged = mergeLkgPublishedProducts(nextShrunk, datedPrev, {
  incompleteAdvertisers: new Set(["1"]),
  fetchedAdvertisers: new Set(["1"]),
  nowIso: "2026-11-28T16:49:15.932Z",
});
const datedProd = datedMerged.doc.sections[0].products.find((p) => p.productId === "keep-missing");
assert(datedProd.nextCheckAt === "2026-11-28T19:49:15.932Z", "existing next check is kept");
assert(datedProd.freshnessStatus === "LAST_KNOWN_PENDING_REVERIFY", "dated carry stays pending");
assert(datedProd.sourceFreshLabelForbidden === true, "dated carry forbids current label");
assert(collectPublicEligibleProductMap(merged.doc).size === 3, "public map size 3");

// Incomplete-window + age exceeded → keep PUBLIC_ELIGIBLE (forbid CURRENT), do not HOLD.
// Holding here permanently collapses LIVE under presentation rotation → PUBLIC_SHRINKAGE_REFUSED.
const stalePrev = JSON.parse(JSON.stringify(prev));
stalePrev.sections[0].products[0].lastSuccessfulRefreshAt = new Date(
  Date.now() - 100 * 3600 * 1000
).toISOString();
const staleMerged = mergeLkgPublishedProducts(nextShrunk, stalePrev, {
  incompleteAdvertisers: new Set(["1"]),
  fetchedAdvertisers: new Set(["1"]),
  staleAfterHours: 72,
});
const staleProd = staleMerged.doc.sections[0].products.find((p) => p.productId === "keep-missing");
assert(
  staleProd.publicationEligibility === PUBLICATION_ELIGIBILITY.PUBLICATION_ELIGIBLE,
  "incomplete+age-exceeded NOT_YET_SEEN stays public-eligible"
);
assert(isPublicOfferEligible(staleProd) === true, "incomplete stale pending-reverify still public");
assert(staleProd.sourceFreshLabelForbidden === true, "age-exceeded forbids CURRENT label");
assert(
  staleProd.freshnessStatus === "LAST_KNOWN_STALE_PENDING_REVERIFY",
  "age-exceeded freshness class"
);
assert(staleMerged.heldPublic === 0, "incomplete stale must not inflate heldPublic");

// Chronic incomplete (default 720h) → gradual HOLD (cap per run), no mass delete.
const chronicPrev = JSON.parse(JSON.stringify(prev));
chronicPrev.sections[0].products[0].lastSuccessfulRefreshAt = new Date(
  Date.now() - 800 * 3600 * 1000
).toISOString();
const chronicMerged = mergeLkgPublishedProducts(nextShrunk, chronicPrev, {
  incompleteAdvertisers: new Set(["1"]),
  fetchedAdvertisers: new Set(["1"]),
  staleAfterHours: 72,
  incompleteHoldAfterHours: 720,
  maxAgeHoldPerRun: 25,
});
const chronicProd = chronicMerged.doc.sections[0].products.find((p) => p.productId === "keep-missing");
assert(
  chronicProd.publicationEligibility === PUBLICATION_ELIGIBILITY.PUBLICATION_HOLD,
  "chronic incomplete → gradual HOLD"
);
assert(chronicMerged.heldPublic === 1, "chronic hold counted");
assert(chronicProd.publicationReady === false, "chronic hold is not publication ready");
assert(chronicProd.publicOffer === false, "chronic hold is not a public offer");
assert(chronicProd.freshnessReason === "LKG_NOT_YET_SEEN_MAX_AGE_GRADUAL_HOLD", "chronic hold reason");

// Complete feed (not incomplete) + age exceeded → do not silent-carry as public LKG
const staleCompleteDelta = buildPublicationDeltaLedger(stalePrev, nextShrunk, {
  incompleteAdvertisers: new Set(),
  fetchedAdvertisers: new Set(["1"]),
  staleAfterHours: 72,
});
assert(staleCompleteDelta.removed[0].classId === REMOVAL_CLASS.SOURCE_UNAVAILABLE, "complete+stale → unavailable");
assert(staleCompleteDelta.removed[0].carryForward === false, "complete+stale no carry");

const nextOnlyStay = {
  liveEnabled: false,
  sections: [
    {
      sectionKey: "aff-elektro",
      products: [nextShrunk.sections[0].products[0]],
      coupons: [],
      actions: [],
    },
  ],
};
const gateFail = evaluateProductShrinkageGate(prev, nextOnlyStay, {
  maxDropAbs: 0,
  maxDropRatio: 0,
  lkgMerged: false,
});
assert(gateFail.ok === false, "shrink refused without merge");

const gatePass = evaluateProductShrinkageGate(prev, merged.doc, {
  maxDropAbs: 0,
  maxDropRatio: 0,
  lkgMerged: true,
});
assert(gatePass.ok === true, "shrink ok after merge flag");

const prevOos = {
  sections: [
    {
      products: [
        {
          advertiserId: "1",
          productId: "a",
          publicationReady: true,
          availability: "in stock",
          currentPrice: 10,
          affiliateUrl: "https://www.kqzyfj.com/click-1-1",
        },
        {
          advertiserId: "1",
          productId: "oos",
          publicationReady: true,
          availability: "out_of_stock",
          currentPrice: 20,
          affiliateUrl: "https://www.kqzyfj.com/click-1-2",
        },
      ],
    },
  ],
};
const nextNoOos = {
  sections: [
    {
      products: [
        {
          advertiserId: "1",
          productId: "a",
          publicationReady: true,
          availability: "in stock",
          currentPrice: 10,
          affiliateUrl: "https://www.kqzyfj.com/click-1-1",
        },
      ],
    },
  ],
};
const gateOosRemediation = evaluateProductShrinkageGate(prevOos, nextNoOos, {
  maxDropAbs: 0,
  maxDropRatio: 0,
  lkgMerged: false,
});
assert(gateOosRemediation.ok === true, "oos remediation shrink ok");
assert(gateOosRemediation.oosRemediationRemoved === 1, "oos remediation counted");

const churnBad = evaluateIdentityChurnGate(
  {
    prevUnique: 3174,
    removedCount: 3050,
    addedCount: 2979,
    netUnique: -71,
    removedByClass: { [REMOVAL_CLASS.NOT_YET_SEEN]: 3050 },
  },
  { lkgMerged: false, maxChurnRatio: 0.25 }
);
assert(churnBad.ok === false, "massive not-yet-seen churn refused");
const churnOk = evaluateIdentityChurnGate(
  {
    prevUnique: 3174,
    removedCount: 3050,
    addedCount: 2979,
    netUnique: -71,
    removedByClass: { [REMOVAL_CLASS.NOT_YET_SEEN]: 3050 },
  },
  { lkgMerged: true, maxChurnRatio: 0.25 }
);
assert(churnOk.ok === true, "churn allowed after LKG merge");

// V51.8: presentation-deferred source-seen identity must carry, not SOURCE_STALE.
{
  const aged = new Date(Date.now() - 100 * 3600 * 1000).toISOString();
  const deferred = classifyMissingPublishedProduct(
    {
      key: "5929753|2152N",
      advertiserId: "5929753",
      product: {
        advertiserId: "5929753",
        productId: "2152N",
        affiliateUrl: "https://www.kqzyfj.com/click-101883843-5929753",
        lastSuccessfulRefreshAt: aged,
        currentPrice: 10,
      },
    },
    {
      fetchedAdvertisers: new Set(["5929753"]),
      incompleteAdvertisers: new Set(),
      sourceSeenKeys: new Set(["5929753|2152N"]),
      staleAfterHours: 72,
    }
  );
  assert(deferred.carryForward === true, "presentation deferred must carry");
  assert(
    deferred.publicationClass === "NOT_YET_SEEN_PRESENTATION_DEFERRED",
    "presentation deferred class"
  );
  const trulyAbsentStale = classifyMissingPublishedProduct(
    {
      key: "5929753|GONE",
      advertiserId: "5929753",
      product: {
        advertiserId: "5929753",
        productId: "GONE",
        affiliateUrl: "https://www.kqzyfj.com/click-101883843-5929753",
        lastSuccessfulRefreshAt: aged,
        currentPrice: 10,
      },
    },
    {
      fetchedAdvertisers: new Set(["5929753"]),
      incompleteAdvertisers: new Set(),
      sourceSeenKeys: new Set(["5929753|OTHER"]),
      staleAfterHours: 72,
    }
  );
  assert(trulyAbsentStale.carryForward === false, "true stale absence refuses carry");
  assert(trulyAbsentStale.publicationClass === "SOURCE_STALE", "true stale class");
}

// V51.8: run 44212353872 — PRE_LKG window net>500 with LKG merge must NOT refuse when
// public growth budget already deferred NEW (publicEligibleNetGrowth <= 0).
const churnGrowthBudgetAbsorbed = evaluateIdentityChurnGate(
  {
    prevUnique: 3071,
    removedCount: 2956,
    addedCount: 3586,
    netUnique: 630,
    removedByClass: {
      [REMOVAL_CLASS.NOT_YET_SEEN]: 2500,
      [REMOVAL_CLASS.SOURCE_UNAVAILABLE]: 456,
    },
  },
  {
    lkgMerged: true,
    feedsComplete: false,
    maxChurnRatio: 0.25,
    maxGrowthAbs: 500,
    growthBudgetApplied: true,
    publicEligibleNetGrowth: -433,
  }
);
assert(
  churnGrowthBudgetAbsorbed.ok === true && churnGrowthBudgetAbsorbed.unsafeGrowth === false,
  "deferred-new absorbed window net must not PRODUCT_LKG_GROWTH_REFUSED"
);
const churnPublicBypassStillRefused = evaluateIdentityChurnGate(
  {
    prevUnique: 3071,
    removedCount: 100,
    addedCount: 900,
    netUnique: 800,
    removedByClass: { [REMOVAL_CLASS.NOT_YET_SEEN]: 100 },
  },
  {
    lkgMerged: true,
    maxGrowthAbs: 500,
    growthBudgetApplied: true,
    publicEligibleNetGrowth: 800,
  }
);
assert(
  churnPublicBypassStillRefused.ok === false &&
    churnPublicBypassStillRefused.reason === "PRODUCT_LKG_GROWTH_REFUSED",
  "publicEligible net above abs still refused"
);

const ended = classifyMissingPublishedProduct(
  {
    key: "9|x",
    advertiserId: "9",
    product: {
      affiliateUrl: "https://www.kqzyfj.com/click-101883843-9",
      lastSuccessfulRefreshAt: new Date().toISOString(),
    },
  },
  { endedAdvertisers: new Set(["9"]) }
);
assert(ended.carryForward === false && ended.classId === REMOVAL_CLASS.PARTNER_ENDED, "ended blocked");

const badUrl = classifyMissingPublishedProduct(
  {
    key: "1|y",
    advertiserId: "1",
    product: { affiliateUrl: "https://evil.example/click" },
  },
  { incompleteAdvertisers: new Set(["1"]) }
);
assert(badUrl.carryForward === false, "bad affiliate url blocked");
const netUrl = classifyMissingPublishedProduct(
  {
    key: "1|z",
    advertiserId: "1",
    product: {
      affiliateUrl: "https://www.anrdoezrs.net/click-101883843-1",
      lastSuccessfulRefreshAt: new Date().toISOString(),
    },
  },
  { incompleteAdvertisers: new Set(["1"]) }
);
assert(netUrl.carryForward === true, "CJ .net click domains trusted");

const growthBad = evaluateLkgGrowthGate(100, 900, {
  maxGrowthAbs: 500,
  maxGrowthRatio: 0.2,
  carried: 0,
  addedCount: 0,
  publicEligibleAfter: 900,
});
assert(growthBad.ok === false, "unbounded public growth refused");

// 94% catalog union with HOLD must not inflate public-eligible.
const growth94 = evaluateLkgGrowthGate(3174, 6153, {
  maxGrowthAbs: 500,
  maxGrowthRatio: 0.2,
  carried: 3050,
  heldPublic: 3050,
  addedCount: 2979,
  publicEligibleAfter: 3103,
  prevPublicEligible: 3174,
});
assert(growth94.ok === true, "catalog retain + public hold OK");
assert(growth94.restoreBudgetScope === "CATALOG_RETENTION_ONLY", "restoreBudget not public bypass");

const growth94PublicBypass = evaluateLkgGrowthGate(3174, 6153, {
  maxGrowthAbs: 500,
  maxGrowthRatio: 0.2,
  carried: 3050,
  heldPublic: 0,
  addedCount: 2979,
  publicEligibleAfter: 6153,
  prevPublicEligible: 3174,
});
assert(growth94PublicBypass.ok === false, "94% public growth refused");

const forged = evaluateLkgGrowthGate(3174, 6153, {
  maxGrowthAbs: 500,
  maxGrowthRatio: 0.2,
  carried: 3050,
  heldPublic: 3050,
  addedCount: 2979,
  publicEligibleAfter: 3103,
  allowRestoreBudgetPublicBypass: true,
});
assert(forged.ok === false, "forged restoreBudget public bypass refused");

for (const ratio of [0.1, 0.2, 0.5, 0.94, 2.0]) {
  const after = Math.round(1000 * (1 + ratio));
  const g = evaluateLkgGrowthGate(1000, after, {
    maxGrowthAbs: 500,
    maxGrowthRatio: 0.2,
    publicEligibleAfter: after,
    prevPublicEligible: 1000,
  });
  const expectOk = after - 1000 <= 500 || (after - 1000) / 1000 <= 0.2;
  assert(g.ok === expectOk, "growth ratio " + ratio + " expected " + expectOk);
}

const ledger = buildLkgIdentityValidationLedger(delta, merged.decisions);
assert(ledger.count === 1, "ledger rows");
assert(
  ledger.rows[0].lkgValidationClass === LKG_VALIDATION_CLASS.LKG_ELIGIBLE_VERIFIED ||
    ledger.rows[0].lkgValidationClass === LKG_VALIDATION_CLASS.LKG_PENDING_REVERIFY,
  "eligible/pending class for fresh not-yet-seen"
);

// releaseLkgHoldsAgainstSource only clears true HOLD rows — build one via HOLD_COLLISION.
const holdCollisionPrev = JSON.parse(JSON.stringify(prev));
const holdNext = JSON.parse(JSON.stringify(nextShrunk));
const holdMerged = mergeLkgPublishedProducts(holdNext, holdCollisionPrev, {
  incompleteAdvertisers: new Set(["1"]),
  fetchedAdvertisers: new Set(["1"]),
  holdKeys: new Set([compoundProductKey("1", "keep-missing")]),
});
const holdProd = holdMerged.doc.sections[0].products.find((p) => p.productId === "keep-missing");
assert(holdProd.publicationEligibility === PUBLICATION_ELIGIBILITY.PUBLICATION_HOLD, "collision → HOLD");
assert(holdProd.publicationReady === false, "collision hold is not publication ready");
assert(staleProd.publicationReady === true, "pending reverify stays publication ready");
const released = releaseLkgHoldsAgainstSource(
  holdMerged.doc,
  new Set([compoundProductKey("1", "keep-missing")]),
  {}
);
assert(released.progress.LKG_RELEASED_TO_PUBLIC === 1, "hold released on source match");
assert(released.publicEligibleAfter >= 3, "public eligible after release");
const releasedProd = released.doc.sections[0].products.find((p) => p.productId === "keep-missing");
assert(releasedProd.lkgPublicHold === false, "hold flag cleared");
assert(releasedProd.freshnessStatus !== "SOURCE_VERIFIED", "seen key is not a verified source age");
assert(releasedProd.sourceFreshLabelForbidden === true, "released hold still forbids a verified price label");
assert(
  releasedProd.lkgValidationClass === LKG_VALIDATION_CLASS.LKG_PENDING_REVERIFY,
  "seen hold is not labeled verified"
);
const freshHeld = {
  sections: [
    {
      sectionKey: "aff-test",
      products: [
        {
          advertiserId: "1",
          productId: "already-fresh",
          lkgPublicHold: true,
          hideAsCurrent: true,
          publicOffer: false,
          publicationReady: false,
          publicationEligibility: PUBLICATION_ELIGIBILITY.PUBLICATION_HOLD,
          freshnessStatus: "SOURCE_FRESH",
          sourceFreshLabelForbidden: false,
          affiliateUrl: "https://www.kqzyfj.com/click-101883843-1",
        },
      ],
    },
  ],
};
const freshReleased = releaseLkgHoldsAgainstSource(
  freshHeld,
  new Set([compoundProductKey("1", "already-fresh")]),
  {}
);
const freshProd = freshReleased.doc.sections[0].products[0];
assert(freshProd.lkgPublicHold === false, "authoritative hold can clear");
assert(freshProd.freshnessStatus === "SOURCE_FRESH", "authoritative freshness stays");
assert(freshProd.sourceFreshLabelForbidden === false, "authoritative row may keep a verified label");
assert(
  freshProd.lkgValidationClass === LKG_VALIDATION_CLASS.LKG_ELIGIBLE_VERIFIED,
  "authoritative hold stays verified"
);
const stillHeld = releaseLkgHoldsAgainstSource(holdMerged.doc, new Set(), {});
assert(stillHeld.progress.LKG_RELEASED_TO_PUBLIC === 0, "no release without source");
// incomplete+age-exceeded product remains eligible without needing hold-release
assert(isPublicOfferEligible(staleProd) === true, "stale incomplete already public before release path");

const budgetMeta = computePublicGrowthBudget(3174, {
  maxGrowthAbs: 500,
  maxGrowthRatio: 0.2,
  cumulativeAddedSinceBaseline: 0,
  maxCumulativeAbs: 500,
});
assert(budgetMeta.allowedNew === 500, "auto budget 500");
const budgetExhausted = computePublicGrowthBudget(3174, {
  maxGrowthAbs: 500,
  maxGrowthRatio: 0.2,
  cumulativeAddedSinceBaseline: 500,
  maxCumulativeAbs: 500,
});
assert(budgetExhausted.allowedNew === 0, "cumulative blocks batching");
assert(budgetExhausted.exceptionalGrowthRequiresOwner === true, "owner required after cumulative cap");

const fatPrev = {
  sections: [
    {
      products: Array.from({ length: 10 }, (_, i) => ({
        advertiserId: "1",
        productId: "p" + i,
        publicationReady: true,
        currentPrice: 10 + i,
        currency: "CZK",
        affiliateUrl: "https://www.kqzyfj.com/click-1-" + i,
      })),
    },
  ],
};
const fatNext = {
  sections: [
    {
      products: [
        ...fatPrev.sections[0].products,
        ...Array.from({ length: 20 }, (_, i) => ({
          advertiserId: "2",
          productId: "n" + i,
          publicationReady: true,
          currentPrice: 100 + i,
          currency: i < 5 ? "CZK" : "EUR",
          affiliateUrl: "https://www.kqzyfj.com/click-2-" + i,
          lastSourceMatchAt: "2026-11-09T01:00:00.000Z",
        })),
      ],
    },
  ],
};
const capped = applyPublicGrowthBudget(fatNext, fatPrev, {
  maxGrowthAbs: 3,
  maxGrowthRatio: 1,
  preferredCurrency: "CZK",
  cumulativeAddedSinceBaseline: 0,
  maxCumulativeAbs: 3,
});
assert(capped.keptNew.length === 3, "kept 3 new");
assert(capped.deferredNew.length === 17, "deferred remainder");
assert(capped.publicGrowth === 3, "public growth capped");
assert(
  capped.keptNew.every((k) => k.startsWith("2|n") && Number(k.split("|")[1].slice(1)) < 5),
  "prefer CZK new slots"
);
const ledger1 = applyCumulativeGrowthLedger(emptyPublicGrowthBudgetLedger({ maxCumulativeAbs: 3 }), {
  keptNewCount: 3,
  nowIso: "2026-11-09T02:00:00.000Z",
});
assert(ledger1.cumulativeAddedSinceBaseline === 3, "ledger advanced");
const afterCum = applyPublicGrowthBudget(fatNext, fatPrev, {
  maxGrowthAbs: 3,
  maxGrowthRatio: 1,
  preferredCurrency: "CZK",
  cumulativeAddedSinceBaseline: ledger1.cumulativeAddedSinceBaseline,
  maxCumulativeAbs: 3,
});
assert(afterCum.keptNew.length === 0, "second batch blocked by cumulative");

// #13843 regression: missing / zero / corrupt ledger while LIVE must exhaust budget.
const miss = resolvePublicGrowthBudgetLedger(null, {
  liveEnabled: true,
  maxCumulativeAbs: 500,
  baselineLiveUnique: 3425,
});
assert(miss.failClosed === true, "missing ledger fail-closed");
assert(miss.ledger.cumulativeAddedSinceBaseline === 500, "missing → exhausted");
const zeroLive = resolvePublicGrowthBudgetLedger(
  emptyPublicGrowthBudgetLedger({ maxCumulativeAbs: 500, baselineLiveUnique: 3425 }),
  { liveEnabled: true, maxCumulativeAbs: 500 }
);
assert(zeroLive.failClosed === true, "zero cumulative while LIVE fail-closed");
assert(zeroLive.reason === "FAIL_CLOSED_ZERO_CUMULATIVE_WHILE_LIVE", "zero reason");
const badSchema = resolvePublicGrowthBudgetLedger(
  { schema: "nope", cumulativeAddedSinceBaseline: 0 },
  { liveEnabled: true, maxCumulativeAbs: 500 }
);
assert(badSchema.failClosed === true, "bad schema fail-closed");
const corrupt = resolvePublicGrowthBudgetLedger(
  {
    schema: "iu-cj-affiliate-phase3z-public-growth-budget-v51",
    cumulativeAddedSinceBaseline: "NaN",
    maxCumulativeAbs: 500,
  },
  { liveEnabled: true, maxCumulativeAbs: 500 }
);
assert(corrupt.failClosed === true, "corrupt cumulative fail-closed");
const okLedger = resolvePublicGrowthBudgetLedger(
  {
    schema: "iu-cj-affiliate-phase3z-public-growth-budget-v51",
    cumulativeAddedSinceBaseline: 500,
    maxCumulativeAbs: 500,
    baselineLiveUnique: 3174,
  },
  { liveEnabled: true, maxCumulativeAbs: 500 }
);
assert(okLedger.failClosed === false && okLedger.reason === "LEDGER_OK", "valid 500/500 ok");

// Routine update of already-LIVE identity must survive exhausted cumulative budget.
const livePrev = {
  liveEnabled: true,
  sections: [
    {
      products: [
        {
          advertiserId: "9",
          productId: "p1",
          publicationReady: true,
          currentPrice: 100,
          currency: "CZK",
          availability: "in stock",
          affiliateUrl: "https://www.kqzyfj.com/click-9-p1",
        },
      ],
    },
  ],
};
const liveNext = {
  liveEnabled: true,
  sections: [
    {
      products: [
        {
          advertiserId: "9",
          productId: "p1",
          publicationReady: true,
          currentPrice: 120,
          currency: "CZK",
          availability: "preorder",
          affiliateUrl: "https://www.kqzyfj.com/click-9-p1",
        },
        {
          advertiserId: "9",
          productId: "NEW",
          publicationReady: true,
          currentPrice: 50,
          currency: "CZK",
          availability: "in stock",
          affiliateUrl: "https://www.kqzyfj.com/click-9-NEW",
        },
      ],
    },
  ],
};
const routine = applyPublicGrowthBudget(liveNext, livePrev, {
  maxGrowthAbs: 500,
  maxGrowthRatio: 0.2,
  preferredCurrency: "CZK",
  cumulativeAddedSinceBaseline: 500,
  maxCumulativeAbs: 500,
});
assert(routine.keptNew.length === 0, "no new identity under exhausted budget");
assert(routine.deferredNew.includes("9|NEW"), "new identity deferred");
assert(
  routine.doc.sections[0].products.some(
    (p) => p.productId === "p1" && p.currentPrice === 120 && p.availability === "preorder"
  ),
  "routine price/availability update kept"
);
assert(
  !routine.doc.sections[0].products.some((p) => p.productId === "NEW"),
  "new identity not smuggled as routine update"
);

// V51.8: unauthorized-loss recovery from trusted older public is LKG restore, not DEFERRED_NEW.
{
  const cur = {
    liveEnabled: true,
    sections: [
      {
        sectionKey: "aff-a",
        products: [
          {
            advertiserId: "1",
            productId: "keep",
            publicationReady: true,
            currentPrice: 10,
            currency: "CZK",
            availability: "in stock",
            affiliateUrl: "https://www.kqzyfj.com/click-1-keep",
          },
        ],
      },
    ],
  };
  const recovery = {
    liveEnabled: true,
    sections: [
      {
        sectionKey: "aff-a",
        products: [
          {
            advertiserId: "1",
            productId: "keep",
            publicationReady: true,
            currentPrice: 10,
            currency: "CZK",
            availability: "in stock",
            affiliateUrl: "https://www.kqzyfj.com/click-1-keep",
          },
          {
            advertiserId: "1",
            productId: "lost",
            publicationReady: true,
            currentPrice: 20,
            currency: "CZK",
            availability: "in stock",
            affiliateUrl: "https://www.kqzyfj.com/click-1-lost",
            lastSuccessfulRefreshAt: new Date(Date.now() - 100 * 3600 * 1000).toISOString(),
          },
        ],
      },
    ],
  };
  const recovered = mergeLkgPublishedProducts(cur, recovery, {
    fetchedAdvertisers: new Set(["1"]),
    incompleteAdvertisers: new Set(),
    sourceSeenKeys: new Set(["1|lost"]),
    staleAfterHours: 72,
    recoveryMode: true,
  });
  assert(recovered.carried >= 1, "recovery must carry sourceSeen lost identity");
  assert(
    recovered.doc.sections.some((s) =>
      (s.products || []).some((p) => p.productId === "lost" && p.lkgRecovered === true)
    ),
    "recovered product marked lkgRecovered"
  );
  const afterGrowth = applyPublicGrowthBudget(recovered.doc, cur, {
    maxGrowthAbs: 0,
    maxGrowthRatio: 0,
    preferredCurrency: "CZK",
    cumulativeAddedSinceBaseline: 500,
    maxCumulativeAbs: 500,
  });
  assert(
    afterGrowth.doc.sections.some((s) =>
      (s.products || []).some((p) => p.productId === "lost" && isPublicOfferEligible(p))
    ),
    "lkgRecovered must not be stripped by exhausted growth budget"
  );
}

// Large-catalog clone must not use JSON.stringify (Invalid string length).
{
  const bigProducts = [];
  for (let i = 0; i < 8000; i++) {
    bigProducts.push({
      advertiserId: "9",
      productId: "big-" + i,
      title: "T".repeat(40) + i,
      imageUrl: "https://example.com/" + i + ".jpg",
      currentPrice: i,
      currency: "CZK",
      affiliateUrl: "https://www.kqzyfj.com/click-101883843-9-" + i,
      publicationReady: true,
    });
  }
  const bigDoc = {
    liveEnabled: true,
    sections: [
      {
        sectionKey: "aff-elektro",
        advertiserId: "9",
        partnerName: "Big",
        coupons: [],
        actions: [],
        products: bigProducts,
      },
    ],
  };
  const cloned = clonePublicationDoc(bigDoc);
  assert(cloned.sections[0].products.length === 8000, "clonePublicationDoc keeps 8000 products");
  const emptyNext = {
    liveEnabled: false,
    sections: [
      {
        sectionKey: "aff-elektro",
        advertiserId: "9",
        partnerName: "Big",
        coupons: [],
        actions: [],
        products: [],
      },
    ],
  };
  const bigMerge = mergeLkgPublishedProducts(emptyNext, bigDoc, {
    nowIso: new Date().toISOString(),
    sourceSeenKeys: new Set(),
  });
  assert(bigMerge.carried >= 1, "large LKG merge carries without Invalid string length");
}

{
  assert(isPublicOfferEligible({ publicationReady: true }) === true, "explicit true eligible");
  assert(isPublicOfferEligible({}) === false, "omitted publicationReady not eligible");
  for (const value of [false, null, "", "true", "false", 0, 1]) {
    assert(
      isPublicOfferEligible({ publicationReady: value }) === false,
      "probe " + String(value) + " not eligible"
    );
  }
}

{
  const uniqueProbe = collectUniqueProductMap({
    sections: [
      {
        sectionKey: "aff-probe",
        products: [
          {
            advertiserId: "9",
            productId: "ready",
            publicationReady: true,
          },
          {
            advertiserId: "9",
            productId: "missing-flag",
          },
          {
            advertiserId: "9",
            productId: "false-flag",
            publicationReady: false,
          },
          {
            advertiserId: "9",
            productId: "truthy-string",
            publicationReady: "true",
          },
        ],
      },
    ],
  });
  assert(uniqueProbe.size === 1, "unique map keeps only explicit publicationReady===true");
  assert(uniqueProbe.has(compoundProductKey("9", "ready")), "ready product retained in unique map");
  assert(!uniqueProbe.has(compoundProductKey("9", "missing-flag")), "missing publicationReady excluded");
  assert(!uniqueProbe.has(compoundProductKey("9", "false-flag")), "false publicationReady excluded");
  assert(!uniqueProbe.has(compoundProductKey("9", "truthy-string")), "string publicationReady excluded");
}

{
  const holdDoc = {
    sections: [
      {
        sectionKey: "aff-probe",
        products: [
          {
            advertiserId: "8",
            productId: "hold-ready-missing",
            lkgPublicHold: true,
            publicOffer: false,
            hideAsCurrent: true,
            publicationEligibility: PUBLICATION_ELIGIBILITY.PUBLICATION_HOLD,
            lkgCarried: true,
            affiliateUrl: "https://www.kqzyfj.com/click-101883843-9",
            currentPrice: 12,
            currency: "CZK",
            lastSuccessfulRefreshAt: new Date().toISOString(),
          },
          {
            advertiserId: "8",
            productId: "nonhold-missing",
            lkgCarried: true,
            affiliateUrl: "https://www.kqzyfj.com/click-101883843-10",
            currentPrice: 13,
            currency: "CZK",
          },
        ],
      },
    ],
  };
  const holdOut = releaseLkgHoldsAgainstSource(
    holdDoc,
    new Set([compoundProductKey("8", "hold-ready-missing")]),
    {}
  );
  assert(
    holdOut.progress.LKG_HOLD_TOTAL >= 1,
    "missing publicationReady hold still enters reverify"
  );
  assert(
    holdOut.doc.sections[0].products.some((p) => p.productId === "nonhold-missing"),
    "non-hold missing-ready row remains in doc without reverify mutation requirement"
  );

  const growthDoc = {
    sections: [
      {
        sectionKey: "aff-probe",
        products: [
          {
            advertiserId: "7",
            productId: "prev",
            publicationReady: true,
            affiliateUrl: "https://www.kqzyfj.com/click-101883843-11",
            currentPrice: 1,
            currency: "CZK",
          },
          {
            advertiserId: "7",
            productId: "new-missing-ready",
            affiliateUrl: "https://www.kqzyfj.com/click-101883843-12",
            currentPrice: 2,
            currency: "CZK",
          },
        ],
      },
    ],
  };
  const growthPrev = {
    sections: [
      {
        sectionKey: "aff-probe",
        products: [
          {
            advertiserId: "7",
            productId: "prev",
            publicationReady: true,
            affiliateUrl: "https://www.kqzyfj.com/click-101883843-11",
            currentPrice: 1,
            currency: "CZK",
          },
        ],
      },
    ],
  };
  const growth = applyPublicGrowthBudget(growthDoc, growthPrev, {
    maxGrowthAbs: 0,
    maxGrowthRatio: 0,
    preferredCurrency: "CZK",
    cumulativeAddedSinceBaseline: 0,
    maxCumulativeAbs: 0,
  });
  assert(
    growth.doc.sections[0].products.some((p) => p.productId === "new-missing-ready"),
    "missing publicationReady new row is kept and not treated as budgeted public growth"
  );
  assert(growth.publicGrowth === 0, "missing-ready row does not consume public growth budget");
}

console.log(
  JSON.stringify({
    IU_CJ_PUBLICATION_LKG_V51_8_SELFTEST: "PASS",
    delta: { removed: delta.removedCount, added: delta.addedCount, net: delta.netUnique },
    carried: merged.carried,
    heldPublic: merged.heldPublic,
    uniqueAfter: merged.uniqueAfter,
    publicEligibleAfter: merged.publicEligibleAfter,
    staleHeld: staleProd.publicationEligibility,
    releasedToPublic: released.progress.LKG_RELEASED_TO_PUBLIC,
    churnBad: churnBad.reason,
    growth94: growth94.reason,
    growth94PublicBypass: growth94PublicBypass.reason,
    growth13843: {
      missing: miss.reason,
      zeroLive: zeroLive.reason,
      ok: okLedger.reason,
      routineKept: routine.doc.sections[0].products.length,
    },
    largeCatalogClone: "PASS",
    publicationReadyOnlyBooleanTrue: true,
  })
);
