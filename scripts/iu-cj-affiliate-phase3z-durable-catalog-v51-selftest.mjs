#!/usr/bin/env node
/**
 * V51.8-final — durable catalog vs public selection selftest.
 */
import {
  emptyDurableCatalog,
  mergeIntoDurableCatalog,
  selectPublicProductsFromDurableCatalog,
  evaluatePublicPopulationGates,
  seedDurableCatalogFromOffersPublic,
  retainMissingPublicSnapshotIdentities,
  summarizeDurableCatalog,
  normalizePublicationAvailability,
  publicationEligibilityFromAvailability,
  applyAvailabilityPublicationHolds,
  compactDurableCatalogForGitTip,
  normalizeDurableCatalogEntry,
  DURABLE_CATALOG_GIT_HARD_MAX_BYTES,
  DURABLE_CATALOG_GIT_SOFT_MAX_BYTES,
  DURABLE_CATALOG_GIT_WORKFLOW_GATE_BYTES,
} from "./iu-cj-affiliate-phase3z-durable-catalog-v51.mjs";
import { PUBLICATION_ELIGIBILITY } from "./iu-cj-affiliate-phase3z-publication-lkg-v51-8.mjs";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const now = new Date().toISOString();
const seed = seedDurableCatalogFromOffersPublic({
  liveEnabled: true,
  sections: [
    {
      sectionKey: "aff-elektro",
      advertiserId: "1",
      partnerName: "A",
      products: [
        {
          advertiserId: "1",
          productId: "a",
          title: "A",
          currentPrice: 10,
          currency: "CZK",
          affiliateUrl: "https://www.kqzyfj.com/click-1-1",
          publicationReady: true,
          imageUrl: "https://example.com/a.jpg",
        },
        {
          advertiserId: "1",
          productId: "b",
          title: "B",
          currentPrice: 20,
          currency: "CZK",
          affiliateUrl: "https://www.kqzyfj.com/click-1-2",
          publicationReady: true,
          imageUrl: "https://example.com/b.jpg",
        },
      ],
    },
  ],
}, { nowIso: now });

assert(seed.stats.catalogUnique === 2, "seed 2");
assert(seed.stats.publicEligible === 2, "seed public 2");

function blockedUrlRow(productId, affiliateUrl, currency) {
  return mergeIntoDurableCatalog(emptyDurableCatalog(now), [
    {
      advertiserId: "1",
      productId,
      title: productId,
      currentPrice: "10.00",
      currency,
      availability: "in stock",
      affiliateUrl,
    },
  ], { nowIso: now });
}
const missingWww = blockedUrlRow("missing-www", "https://kqzyfj.com/click-101883843-1", "CZK");
const outsideHost = blockedUrlRow("outside-host", "https://www.pjatr.com/click-101883843-1", "EUR");
const notAClick = blockedUrlRow("not-a-click", "https://www.kqzyfj.com/catalog/item", "CZK");
for (const [label, result] of [
  ["missing-www", missingWww],
  ["outside-host", outsideHost],
  ["not-a-click", notAClick],
]) {
  const row = result.doc.products["1|" + label];
  assert(row, label + " identity stays in the catalog");
  assert(row.publicOffer === false, label + " is not public");
  assert(
    row.publicationEligibility === PUBLICATION_ELIGIBILITY.PUBLICATION_BLOCKED,
    label + " is blocked"
  );
}
assert(outsideHost.doc.products["1|outside-host"].currency === "EUR", "foreign currency stays on the blocked row");
assert(missingWww.doc.products["1|missing-www"].lastSourceMatchAt === now, "blocked upsert still records the source match");

const heldBadUrl = blockedUrlRow("bad-hold", "https://www.kqzyfj.com/click-101883843-9", "CZK");
heldBadUrl.doc.products["1|bad-hold"].affiliateUrl = "https://example.com/not-cj";
heldBadUrl.doc.products["1|bad-hold"].lkgPublicHold = true;
heldBadUrl.doc.products["1|bad-hold"].hideAsCurrent = false;
const clearedHold = mergeIntoDurableCatalog(heldBadUrl.doc, [], { nowIso: now, staleAfterHours: 72 });
const clearedRow = clearedHold.doc.products["1|bad-hold"];
assert(clearedRow.publicationEligibility === PUBLICATION_ELIGIBILITY.PUBLICATION_BLOCKED, "untrusted unseen url is blocked");
assert(clearedRow.publicOffer === false, "untrusted unseen url is not a public offer");
assert(clearedRow.publicationReady === false, "untrusted unseen url is not publication ready");
assert(clearedRow.lkgPublicHold === false, "untrusted unseen url clears a previous public hold");
assert(clearedRow.hideAsCurrent === true, "untrusted unseen url stays hidden");
assert(
  selectPublicProductsFromDurableCatalog(clearedHold.doc).every((row) => row.productId !== "bad-hold"),
  "untrusted unseen url is not selected"
);

const windowOnlyA = [
  {
    advertiserId: "1",
    productId: "a",
    title: "A2",
    currentPrice: 11,
    currency: "CZK",
    affiliateUrl: "https://www.kqzyfj.com/click-1-1",
    imageUrl: "https://example.com/a.jpg",
  },
  {
    advertiserId: "1",
    productId: "c",
    title: "C",
    currentPrice: 30,
    currency: "CZK",
    affiliateUrl: "https://www.kqzyfj.com/click-1-3",
    imageUrl: "https://example.com/c.jpg",
  },
];

const merged = mergeIntoDurableCatalog(seed.doc, windowOnlyA, {
  nowIso: now,
  incompleteAdvertisers: new Set(["1"]),
  staleAfterHours: 72,
  livePublicKeys: new Set(["1|a", "1|b"]),
});
assert(merged.stats.catalogUnique === 3, "catalog retains b + adds c");
assert(merged.doc.products["1|b"].publicationEligibility === PUBLICATION_ELIGIBILITY.PUBLICATION_ELIGIBLE, "b kept public");
assert(merged.doc.products["1|b"].freshnessStatus === "LAST_KNOWN_PENDING_REVERIFY", "b pending");
assert(merged.doc.products["1|a"].freshnessStatus === "SOURCE_VERIFIED", "a verified");
assert(merged.doc.products["1|a"].currentPrice === 11, "price updated");
const unknownAge = mergeIntoDurableCatalog(
  seed.doc,
  [
    {
      advertiserId: "1",
      productId: "a",
      title: "A2",
      currentPrice: 11,
      currency: "EUR",
      affiliateUrl: "https://www.kqzyfj.com/click-1-1",
      imageUrl: "https://example.com/a.jpg",
      freshnessStatus: "FETCH_RECENT_SOURCE_AGE_UNKNOWN",
      sourceFreshLabelForbidden: true,
    },
  ],
  { nowIso: now, staleAfterHours: 72 }
);
assert(
  unknownAge.doc.products["1|a"].freshnessStatus === "FETCH_RECENT_SOURCE_AGE_UNKNOWN",
  "unknown age stays"
);
assert(unknownAge.doc.products["1|a"].sourceFreshLabelForbidden === true, "unknown age forbids verified label");
assert(unknownAge.doc.products["1|a"].currency === "EUR", "currency stays currency");
assert(
  unknownAge.doc.products["1|a"].priceVerifiedAt === seed.doc.products["1|a"].priceVerifiedAt,
  "unknown age does not write a new price verification"
);
assert(merged.stats.publicEligible === 3, "a+b keep-live + c verified eligible");

// Never-LIVE unseen must HOLD (catalog retain ≠ public eligible).
const neverLive = mergeIntoDurableCatalog(seed.doc, windowOnlyA, {
  nowIso: now,
  incompleteAdvertisers: new Set(["1"]),
  staleAfterHours: 72,
  livePublicKeys: new Set(["1|a"]), // b was in catalog seed but NOT in current LIVE keys
});
assert(
  neverLive.doc.products["1|b"].publicationEligibility === PUBLICATION_ELIGIBILITY.PUBLICATION_HOLD,
  "never-live unseen held"
);
assert(neverLive.doc.products["1|b"].publicOffer === false, "never-live not publicOffer");
assert(neverLive.doc.products["1|c"].freshnessStatus === "SOURCE_VERIFIED", "c still verified");

const selected = selectPublicProductsFromDurableCatalog(merged.doc, { publishPerPartner: 2 });
assert(selected.length === 2, "presentation budget 2");
assert(selected.every((p) => Number(p.currentPrice) > 0), "prices present");

const prevPublic = {
  sections: [
    {
      products: [
        { advertiserId: "1", productId: "a", publicationReady: true, currentPrice: 10, affiliateUrl: "https://www.kqzyfj.com/click-1-1" },
        { advertiserId: "1", productId: "b", publicationReady: true, currentPrice: 20, affiliateUrl: "https://www.kqzyfj.com/click-1-2" },
      ],
    },
  ],
};
const nextPublic = {
  sections: [
    {
      products: selected.map((p) => ({
        ...p,
        publicationReady: true,
      })),
    },
  ],
};
const gates = evaluatePublicPopulationGates(prevPublic, nextPublic, {
  incompleteFeeds: true,
  maxDropAbs: 50,
  maxDropRatio: 0.03,
});
assert(gates.ok === true, "public population ok under incomplete");

const empty = emptyDurableCatalog(now);
assert(summarizeDurableCatalog(empty).catalogUnique === 0, "empty");

// Availability normalization + publication gate matrix
const availCases = [
  ["out of stock", "OUT_OF_STOCK", true],
  ["out_of_stock", "OUT_OF_STOCK", true],
  ["in stock", "IN_STOCK", false],
  ["in_stock", "IN_STOCK", false],
  ["preorder", "PREORDER", false],
  ["backorder", "BACKORDER", false],
  ["unknown-xyz", "UNKNOWN_UNRECOGNIZED", true],
  ["", "UNKNOWN_EMPTY", true],
  [null, "UNKNOWN_NULL", false],
];
for (const [raw, expectClass, expectHold] of availCases) {
  const n = normalizePublicationAvailability(raw);
  assert(n.class === expectClass, "avail class " + String(raw));
  const g = publicationEligibilityFromAvailability(raw, PUBLICATION_ELIGIBILITY.PUBLICATION_ELIGIBLE);
  assert(Boolean(g.availabilityHoldReason) === expectHold, "avail hold " + String(raw));
}
const nullFailClosed = publicationEligibilityFromAvailability(
  null,
  PUBLICATION_ELIGIBILITY.PUBLICATION_ELIGIBLE,
  { failClosedNullAvailability: true }
);
assert(nullFailClosed.availabilityHoldReason === "AVAILABILITY_NULL", "null fail-closed");

const oosMerge = mergeIntoDurableCatalog(emptyDurableCatalog(now), [
  {
    advertiserId: "9",
    productId: "oos1",
    title: "OOS",
    currentPrice: 10,
    currency: "CZK",
    availability: "out_of_stock",
    affiliateUrl: "https://www.kqzyfj.com/click-1-1",
  },
  {
    advertiserId: "9",
    productId: "pre1",
    title: "PRE",
    currentPrice: 20,
    currency: "CZK",
    availability: "preorder",
    affiliateUrl: "https://www.kqzyfj.com/click-1-2",
  },
  {
    advertiserId: "9",
    productId: "ok1",
    title: "OK",
    currentPrice: 30,
    currency: "CZK",
    availability: "in_stock",
    affiliateUrl: "https://www.kqzyfj.com/click-1-3",
  },
], { nowIso: now });
assert(
  oosMerge.doc.products["9|oos1"].publicationEligibility === PUBLICATION_ELIGIBILITY.PUBLICATION_HOLD,
  "oos held"
);
assert(
  oosMerge.doc.products["9|pre1"].publicationEligibility === PUBLICATION_ELIGIBILITY.PUBLICATION_ELIGIBLE,
  "preorder eligible"
);
assert(
  oosMerge.doc.products["9|ok1"].publicationEligibility === PUBLICATION_ELIGIBILITY.PUBLICATION_ELIGIBLE,
  "in_stock eligible"
);
const oosSelected = selectPublicProductsFromDurableCatalog(oosMerge.doc, { publishPerPartner: 10 });
assert(oosSelected.every((p) => p.productId !== "oos1"), "oos excluded from public select");
assert(oosSelected.some((p) => p.productId === "pre1"), "preorder selectable");

const prevWithOos = {
  sections: [
    {
      products: [
        {
          advertiserId: "9",
          productId: "oos1",
          publicationReady: true,
          availability: "out of stock",
          currentPrice: 10,
          affiliateUrl: "https://www.kqzyfj.com/click-1-1",
        },
        {
          advertiserId: "9",
          productId: "ok1",
          publicationReady: true,
          availability: "in stock",
          currentPrice: 30,
          affiliateUrl: "https://www.kqzyfj.com/click-1-3",
        },
      ],
    },
  ],
};
const nextWithoutOos = {
  sections: [
    {
      products: [
        {
          advertiserId: "9",
          productId: "ok1",
          publicationReady: true,
          availability: "in stock",
          currentPrice: 30,
          affiliateUrl: "https://www.kqzyfj.com/click-1-3",
        },
      ],
    },
  ],
};
const remGate = evaluatePublicPopulationGates(prevWithOos, nextWithoutOos, {
  maxDropAbs: 0,
  maxDropRatio: 0,
});
assert(remGate.ok === true, "oos remediation does not trip shrinkage");
assert(remGate.oosRemediationRemoved === 1, "oos remediation counted");

const holdDoc = JSON.parse(JSON.stringify(prevWithOos));
holdDoc.sections[0].products[0].publishable = true;
const held = applyAvailabilityPublicationHolds(holdDoc);
assert(held.held === 1, "apply holds oos");
assert(holdDoc.sections[0].products[0].publicationReady === false, "oos not ready after hold");
assert(holdDoc.sections[0].products[0].publishable === false, "oos hold clears publishable");

// Availability change across runs: in_stock → out_of_stock must HOLD
const becameOos = mergeIntoDurableCatalog(oosMerge.doc, [
  {
    advertiserId: "9",
    productId: "ok1",
    title: "OK",
    currentPrice: 30,
    currency: "CZK",
    availability: "out_of_stock",
    affiliateUrl: "https://www.kqzyfj.com/click-1-3",
  },
], { nowIso: now, livePublicKeys: new Set(["9|ok1", "9|pre1"]) });
assert(
  becameOos.doc.products["9|ok1"].publicationEligibility === PUBLICATION_ELIGIBILITY.PUBLICATION_HOLD,
  "availability change to oos holds"
);

// V51.8 git tip compact: identities preserved; bloated keys stripped; under hard max.
{
  const bloated = JSON.parse(JSON.stringify(merged.doc));
  bloated.products["1|b"].accidentalHuge = "x".repeat(5000);
  bloated.products["1|b"].publicationEligibility = PUBLICATION_ELIGIBILITY.PUBLICATION_HOLD;
  bloated.products["1|b"].lkgPublicHold = true;
  bloated.products["1|b"].publicOffer = false;
  bloated.products["1|b"].imageUrl = "https://example.com/" + "img/".repeat(200);
  const compacted = compactDurableCatalogForGitTip(bloated, {
    softMaxBytes: 2500,
    hardMaxBytes: DURABLE_CATALOG_GIT_HARD_MAX_BYTES,
  });
  assert(compacted.ok === true, "compact under hard max");
  assert(Object.keys(compacted.doc.products).length === Object.keys(bloated.products).length, "no identity loss");
  assert(compacted.doc.products["1|b"].accidentalHuge == null, "bloated key stripped");
  assert(normalizeDurableCatalogEntry({ a: 1, advertiserId: "1" }).a == null, "whitelist drops unknown");
  assert(compacted.bytes <= DURABLE_CATALOG_GIT_HARD_MAX_BYTES, "bytes hard gate");
  assert(
    DURABLE_CATALOG_GIT_SOFT_MAX_BYTES < DURABLE_CATALOG_GIT_WORKFLOW_GATE_BYTES,
    "soft below workflow 99e6 gate"
  );
  assert(
    DURABLE_CATALOG_GIT_HARD_MAX_BYTES < DURABLE_CATALOG_GIT_WORKFLOW_GATE_BYTES,
    "hard below workflow 99e6 gate"
  );
  assert(
    DURABLE_CATALOG_GIT_SOFT_MAX_BYTES < DURABLE_CATALOG_GIT_HARD_MAX_BYTES,
    "soft below hard"
  );
}

const retainPrior = emptyDurableCatalog(now);
retainPrior.products["1|keep"] = normalizeDurableCatalogEntry({
  advertiserId: "1",
  productId: "keep",
  affiliateUrl: "https://www.kqzyfj.com/click-1-9",
  publicationEligibility: PUBLICATION_ELIGIBILITY.PUBLICATION_ELIGIBLE,
  publicOffer: true,
  catalogStatus: "CATALOG_RETAINED",
  freshnessStatus: "SOURCE_VERIFIED",
  lastSourceMatchAt: now,
  currency: "CZK",
  currentPrice: "10.00",
  availability: "in stock",
  publicationReady: true,
  updatedAt: now,
});
const retainedMissing = retainMissingPublicSnapshotIdentities(retainPrior, {
  sections: [
    {
      sectionKey: "aff-nabytek",
      products: [
        {
          advertiserId: "5992572",
          productId: "oos-1",
          title: "Out of stock chair",
          currentPrice: "100.00",
          currency: "CZK",
          availability: "out of stock",
          affiliateUrl: "https://www.jdoqocy.com/click-101883843-1",
          publicationReady: false,
        },
        {
          advertiserId: "1",
          productId: "keep",
          title: "already present",
          publicationReady: true,
          affiliateUrl: "https://www.kqzyfj.com/click-1-9",
        },
      ],
    },
    {
      sectionKey: "aff-dum-zahrada",
      products: [
        {
          advertiserId: "5992572",
          productId: "oos-1",
          title: "same identity again",
          publicationReady: false,
          currency: "EUR",
          affiliateUrl: "https://www.kqzyfj.com/click-101883843-1",
        },
      ],
    },
  ],
}, { nowIso: now });
assert(retainedMissing.added === 1, "only the missing public identity is added");
assert(retainedMissing.doc.products["1|keep"].lastSourceMatchAt === now, "existing source clock stays");
assert(retainedMissing.doc.products["1|keep"].freshnessStatus === "SOURCE_VERIFIED", "existing source status stays");
const retainedMerged = mergeIntoDurableCatalog(retainedMissing.doc, [], {
  nowIso: now,
  livePublicKeys: new Set(["1|keep"]),
});
const retainedOos = retainedMerged.doc.products["5992572|oos-1"];
assert(retainedOos, "public identity missing from durable is retained");
assert(retainedOos.freshnessStatus !== "SOURCE_VERIFIED", "retained identity is not source verified");
assert(retainedOos.lastSourceMatchAt == null, "retained identity has no source match clock");
assert(retainedOos.publicOffer === false, "out of stock identity stays unpublished");
assert(
  retainedOos.publicationEligibility === PUBLICATION_ELIGIBILITY.PUBLICATION_HOLD,
  "out of stock identity stays on hold"
);
assert(retainedOos.currency === "CZK", "currency is copied");
assert(retainedOos.availability === "out of stock", "availability is copied");
assert(retainedMerged.doc.products["1|keep"], "existing durable identity remains");
assert(retainedMerged.doc.lastMerge.retainedUnseen >= 1, "merge counts the retained identity");

console.log(
  JSON.stringify({
    IU_CJ_DURABLE_CATALOG_V51_SELFTEST: "PASS",
    catalogUnique: merged.stats.catalogUnique,
    publicEligible: merged.stats.publicEligible,
    presentationSelected: selected.length,
    bFreshness: merged.doc.products["1|b"].freshnessStatus,
    aPrice: merged.doc.products["1|a"].currentPrice,
    gates: gates.reason,
    availabilityRemediation: remGate.reason,
    availabilityHoldApplied: held.held,
    compactGitTip: "PASS",
  })
);
