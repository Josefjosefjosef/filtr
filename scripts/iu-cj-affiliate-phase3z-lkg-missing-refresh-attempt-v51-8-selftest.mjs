#!/usr/bin/env node
/**
 * Offline selftest — MISSING_REFRESH attempt classification + selection (no PAT).
 */
import {
  ATTEMPT_STATUS,
  classifyAttemptStatus,
  selectMissingRefreshTargets,
  attemptMissingRefreshBatch,
  applyMissingRefreshAttemptsToDoc,
  restoreUnqueuedRefreshStamps,
  emptyRetryQueue,
  loadRetryQueue,
  mergeTargetsWithRetryQueue,
  updateRetryQueueFromAttempts,
} from "./iu-cj-affiliate-phase3z-lkg-missing-refresh-attempt-v51-8.mjs";
import { LKG_CAUSE } from "./iu-cj-affiliate-phase3z-lkg-rootcause-audit-v51-8.mjs";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

assert(
  classifyAttemptStatus({ recovered: true }) === ATTEMPT_STATUS.REFRESHED,
  "recovered → REFRESHED",
);
assert(
  classifyAttemptStatus({ recovered: false, apiResult: "scoped_productIds_miss" }) ===
    ATTEMPT_STATUS.PRODUCT_NOT_FOUND,
  "miss → PRODUCT_NOT_FOUND",
);
assert(
  classifyAttemptStatus(
    { recovered: false, apiResult: "scoped_productIds_miss" },
    { emptyApiPartner: true },
  ) === ATTEMPT_STATUS.SOURCE_UNAVAILABLE,
  "empty API partner → SOURCE_UNAVAILABLE",
);
assert(
  classifyAttemptStatus(
    { recovered: false, apiResult: "scoped_productIds_miss" },
    { partnershipStatus: "ENDED" },
  ) === ATTEMPT_STATUS.PARTNERSHIP_ENDED,
  "ended partnership",
);
assert(
  classifyAttemptStatus({ recovered: false, apiResult: "scoped_error" }) ===
    ATTEMPT_STATUS.TECHNICAL_FAILURE,
  "scoped_error",
);
assert(
  classifyAttemptStatus({ recovered: false, apiResult: "http_429" }) === ATTEMPT_STATUS.RETRY_SCHEDULED,
  "429 stays retry",
);
assert(
  classifyAttemptStatus({ recovered: false, apiResult: "timeout" }) === ATTEMPT_STATUS.TECHNICAL_FAILURE,
  "timeout is technical failure",
);
assert(
  classifyAttemptStatus(
    { recovered: false, apiResult: "scoped_productIds_miss" },
    { incompleteFeed: true },
  ) === ATTEMPT_STATUS.RETRY_SCHEDULED,
  "incomplete survey miss stays retry",
);
assert(
  classifyAttemptStatus({ recovered: false, apiResult: "skipped_no_credentials_or_empty" }) ===
    ATTEMPT_STATUS.RETRY_SCHEDULED,
  "no credentials → RETRY",
);
assert(
  classifyAttemptStatus(
    { recovered: false, apiResult: "omitPartner_productId_collision_hold" },
  ) === ATTEMPT_STATUS.INVALID_DATA,
  "collision → INVALID_DATA",
);

const staleIso = new Date(Date.now() - 100 * 3600 * 1000).toISOString();
const doc = {
  sections: [
    {
      sectionKey: "aff-test",
      advertiserId: "ADV1",
      partnerName: "Test",
      products: [
        {
          advertiserId: "ADV1",
          productId: "P_STALE",
          title: "stale",
          lkgCarried: true,
          lastSuccessfulRefreshAt: staleIso,
          affiliateUrl: "https://www.anrdoezrs.net/click-101883843-15551234",
        },
        {
          advertiserId: "ADV1",
          productId: "P_OK",
          title: "fresh",
          lkgCarried: false,
          lastSuccessfulRefreshAt: new Date().toISOString(),
          affiliateUrl: "https://www.anrdoezrs.net/click-101883843-15551234",
        },
        {
          advertiserId: "ADV2",
          productId: "P_HOLD",
          title: "hold",
          lkgPublicHold: true,
          availability: false,
          affiliateUrl: "https://www.anrdoezrs.net/click-101883843-15551234",
        },
      ],
    },
  ],
};

const selected = selectMissingRefreshTargets(doc, { nowMs: Date.now() });
assert(selected.targets.length >= 1, "at least one MISSING_REFRESH target");
assert(
  selected.targets.every((t) => t.causeCode === LKG_CAUSE.MISSING_REFRESH),
  "only MISSING_REFRESH selected by default",
);
assert(
  selected.targets.some((t) => t.productId === "P_STALE"),
  "stale LKG carried selected",
);
assert(
  !selected.targets.some((t) => t.productId === "P_OK"),
  "fresh non-LKG not selected",
);

const dry = await attemptMissingRefreshBatch({
  targets: selected.targets,
  gqlEnv: null,
  nowIso: "2026-11-23T12:00:00.000Z",
});
assert(dry.ledger.targetCount === selected.targets.length, "ledger targetCount");
assert(
  dry.ledger.byStatus[ATTEMPT_STATUS.RETRY_SCHEDULED] === selected.targets.length,
  "no credentials → all RETRY_SCHEDULED",
);
assert(Array.isArray(dry.ledger.attempts) && dry.ledger.attempts.length > 0, "attempts listed");

const fakeRefreshed = new Map([
  [
    "ADV1|P_STALE",
    {
      productId: "P_STALE",
      advertiserId: "ADV1",
      currentPrice: 10,
      currency: "CZK",
      availability: true,
      affiliateUrl: "https://www.anrdoezrs.net/click-101883843-15551234",
      lastSuccessfulRefreshAt: "2026-11-23T12:00:00.000Z",
      fetchedAt: "2026-11-23T12:00:00.000Z",
    },
  ],
]);
const historicalOnly = applyMissingRefreshAttemptsToDoc(
  doc,
  { refreshedByKey: fakeRefreshed, ledger: dry.ledger },
  "2026-11-23T12:00:00.000Z",
);
const untouched = historicalOnly.doc.sections[0].products.find((p) => p.productId === "P_STALE");
assert(untouched.lkgCarried === true, "historical refreshedByKey does not clear lkgCarried");
assert(untouched.refreshReason !== "missing_refresh_attempt_v51_8", "historical map is not a new attempt");
assert(untouched.lastSuccessfulRefreshAt === staleIso, "failed schedule does not rewrite last success");
const successLedger = {
  attempts: [
    {
      key: "ADV1|P_STALE",
      advertiserId: "ADV1",
      productId: "P_STALE",
      status: ATTEMPT_STATUS.REFRESHED,
      attemptedAt: "2026-11-23T12:00:00.000Z",
      apiResult: "scoped_productIds_hit",
    },
  ],
};
const applied = applyMissingRefreshAttemptsToDoc(
  doc,
  { refreshedByKey: fakeRefreshed, ledger: successLedger },
  "2026-11-23T12:00:00.000Z",
);
const cleared = applied.doc.sections[0].products.find((p) => p.productId === "P_STALE");
assert(cleared.lkgCarried === false, "REFRESHED clears lkgCarried");
assert(cleared.refreshReason === "missing_refresh_attempt_v51_8", "attempt reason stamped");
assert(cleared.currentPrice === 10, "successful refresh applies the new price");
assert(cleared.lastSuccessfulRefreshAt === "2026-11-23T12:00:00.000Z", "success updates last success");

// Durable retry queue: RETRY survives and is due next run; not-due deferred.
let q = emptyRetryQueue("2026-11-23T12:00:00.000Z");
q = updateRetryQueueFromAttempts(
  q,
  [
    {
      key: "ADV1|P_RETRY",
      advertiserId: "ADV1",
      productId: "P_RETRY",
      status: ATTEMPT_STATUS.RETRY_SCHEDULED,
      attemptedAt: "2026-11-23T12:00:00.000Z",
      apiResult: "omitPartner_productIds_miss",
    },
    {
      key: "ADV1|P_BAD",
      advertiserId: "ADV1",
      productId: "P_BAD",
      status: ATTEMPT_STATUS.INVALID_DATA,
      attemptedAt: "2026-11-23T12:00:00.000Z",
      apiResult: "omitPartner_productId_collision_hold",
    },
  ],
  { nowIso: "2026-11-23T12:00:00.000Z", retryHours: 3 },
);
assert(q.items["ADV1|P_RETRY"].closed !== true, "retry open");
assert(q.items["ADV1|P_RETRY"].nextAttemptAt, "nextAttemptAt set");
assert(q.items["ADV1|P_BAD"].closed !== true, "collision stays reopenable");
assert(q.items["ADV1|P_BAD"].queueClass === "IDENTITY_COLLISION_HOLD", "collision class");
assert(q.items["ADV1|P_BAD"].advertiserId === "ADV1", "collision keeps advertiser");
assert(q.items["ADV1|P_BAD"].productId === "P_BAD", "collision keeps product");
const early = mergeTargetsWithRetryQueue([], q, {
  nowMs: Date.parse("2026-11-23T13:00:00.000Z"),
});
assert(early.targets.length === 0, "not due yet");
assert(early.deferredNotDue === 2, "retry and collision deferred");
// Overlap: selected MISSING_REFRESH must NOT burn a not-due queue item (catchup/schedule race).
const overlapEarly = mergeTargetsWithRetryQueue(
  [
    {
      key: "ADV1|P_RETRY",
      advertiserId: "ADV1",
      productId: "P_RETRY",
      causeCode: LKG_CAUSE.MISSING_REFRESH,
    },
    {
      key: "ADV1|P_OTHER",
      advertiserId: "ADV1",
      productId: "P_OTHER",
      causeCode: LKG_CAUSE.MISSING_REFRESH,
    },
  ],
  q,
  { nowMs: Date.parse("2026-11-23T13:00:00.000Z") },
);
assert(overlapEarly.targets.length === 1, "not-due queue key removed from selectedOnly");
assert(overlapEarly.targets[0].productId === "P_OTHER", "unrelated selected kept");
assert(overlapEarly.deferredNotDue === 2, "deferred counted with overlap");
const due = mergeTargetsWithRetryQueue([], q, {
  nowMs: Date.parse("2026-11-23T16:00:00.000Z"),
});
assert(due.targets.length === 1 && due.targets[0].productId === "P_RETRY", "due from queue");
assert(due.dueFromQueue === 1, "dueFromQueue");
const overlapDue = mergeTargetsWithRetryQueue(
  [
    {
      key: "ADV1|P_RETRY",
      advertiserId: "ADV1",
      productId: "P_RETRY",
      causeCode: LKG_CAUSE.MISSING_REFRESH,
    },
  ],
  q,
  { nowMs: Date.parse("2026-11-23T16:00:00.000Z") },
);
assert(overlapDue.targets.length === 1, "due overlap kept");
assert(overlapDue.dueFromQueue === 1, "dueFromQueue counts overlap");
assert(overlapDue.targets[0].fromQueue === true, "overlap marked fromQueue");

let exhaustedQueue = emptyRetryQueue("2026-11-23T12:00:00.000Z");
for (let n = 0; n < 12; n += 1) {
  exhaustedQueue = updateRetryQueueFromAttempts(
    exhaustedQueue,
    [
      {
        key: "ADV9|P_OLD",
        advertiserId: "ADV9",
        productId: "P_OLD",
        status: ATTEMPT_STATUS.RETRY_SCHEDULED,
        attemptedAt: "2026-11-23T12:00:00.000Z",
        apiResult: "omitPartner_productIds_miss",
      },
    ],
    { nowIso: "2026-11-23T12:00:00.000Z", retryHours: 3, maxAttempts: 12 },
  );
}
const parked = exhaustedQueue.items["ADV9|P_OLD"];
assert(parked.status === ATTEMPT_STATUS.RETRY_SCHEDULED, "exhausted is not product-not-found");
assert(parked.queueClass === "LONG_TERM_RECHECK", "long recheck class");
assert(parked.closed !== true, "exhausted stays in the ledger");
assert(parked.holdReason === "RETRY_EXHAUSTED", "exhaustion is a hold reason");
const beforeLong = mergeTargetsWithRetryQueue([], exhaustedQueue, {
  nowMs: Date.parse("2026-11-24T12:00:00.000Z"),
});
assert(beforeLong.targets.length === 0, "not retried the next day");
const afterLong = mergeTargetsWithRetryQueue([], exhaustedQueue, {
  nowMs: Date.parse("2026-12-01T12:00:00.000Z"),
});
assert(afterLong.targets.length === 1, "rechecked after the long interval");
assert(afterLong.targets[0].advertiserId === "ADV9" && afterLong.targets[0].productId === "P_OLD", "same identity");

const historical = loadRetryQueue({
  updatedAt: "2026-11-26T20:18:23.513Z",
  items: {
    "A|exhausted": {
      key: "A|exhausted",
      advertiserId: "A",
      productId: "exhausted",
      status: "PRODUCT_NOT_FOUND",
      attemptCount: 15,
      closed: true,
      closedReason: "MAX_RETRY_EXHAUSTED",
      nextAttemptAt: null,
    },
    "A|collision": {
      key: "A|collision",
      advertiserId: "A",
      productId: "collision",
      status: "INVALID_DATA",
      attemptCount: 1,
      closed: true,
      closedReason: "INVALID_DATA",
      nextAttemptAt: null,
    },
    "B|open": {
      key: "B|open",
      advertiserId: "B",
      productId: "open",
      status: "RETRY_SCHEDULED",
      attemptCount: 2,
      closed: false,
      nextAttemptAt: "2026-11-26T20:00:00.000Z",
    },
    "C|refreshed": {
      key: "C|refreshed",
      advertiserId: "C",
      productId: "refreshed",
      status: "REFRESHED",
      closed: true,
      closedReason: "REFRESHED",
    },
  },
});
assert(historical.items["A|exhausted"].queueClass === "LONG_TERM_RECHECK", "historical exhausted reopened");
assert(historical.items["A|exhausted"].closed === false, "historical exhausted not closed");
assert(historical.items["A|exhausted"].advertiserId === "A" && historical.items["A|exhausted"].productId === "exhausted", "exhausted identity kept");
assert(historical.items["A|collision"].queueClass === "IDENTITY_COLLISION_HOLD", "historical collision held");
assert(historical.items["A|collision"].closed === false, "historical collision not closed");
assert(historical.items["B|open"].status === "RETRY_SCHEDULED" && historical.items["B|open"].attemptCount === 2, "open retry unchanged");
assert(historical.items["C|refreshed"].closed === true, "refreshed stays closed");
const historicalDue = mergeTargetsWithRetryQueue([], historical, { nowMs: Date.parse("2026-11-26T21:00:00.000Z") });
assert(historicalDue.targets.length === 1 && historicalDue.targets[0].key === "B|open", "migrated history is not immediately selected");

const cases = [];
function expectCase(name, expected, actual) {
  cases.push({ name, expected, actual, pass: expected === actual });
  assert(expected === actual, name);
}
expectCase("1-success-price", 10, cleared.currentPrice);
expectCase("2-historical-map-not-stamped", true, untouched.lkgCarried === true);
expectCase("3-api-error", ATTEMPT_STATUS.TECHNICAL_FAILURE, classifyAttemptStatus({ recovered: false, apiResult: "scoped_error" }));
expectCase("4-timeout", ATTEMPT_STATUS.TECHNICAL_FAILURE, classifyAttemptStatus({ recovered: false, apiResult: "timeout" }));
expectCase("5-http-429", ATTEMPT_STATUS.RETRY_SCHEDULED, classifyAttemptStatus({ recovered: false, apiResult: "http_429" }));
expectCase("6-source-unavailable", ATTEMPT_STATUS.SOURCE_UNAVAILABLE, classifyAttemptStatus({ recovered: false, apiResult: "scoped_productIds_miss" }, { emptyApiPartner: true }));
expectCase("7-incomplete-feed", ATTEMPT_STATUS.RETRY_SCHEDULED, classifyAttemptStatus({ recovered: false, apiResult: "feed_incomplete" }, { incompleteFeed: true }));
expectCase("8-miss-during-incomplete-survey", ATTEMPT_STATUS.RETRY_SCHEDULED, classifyAttemptStatus({ recovered: false, apiResult: "scoped_productIds_miss" }, { surveyComplete: false }));
let repeatQueue = emptyRetryQueue("2026-11-28T00:00:00.000Z");
repeatQueue = updateRetryQueueFromAttempts(repeatQueue, [{ key: "A|R", advertiserId: "A", productId: "R", status: ATTEMPT_STATUS.TECHNICAL_FAILURE, attemptedAt: "2026-11-28T00:00:00.000Z", priorLastVerifiedAt: "2026-11-01T00:00:00.000Z" }], { nowIso: "2026-11-28T00:00:00.000Z" });
repeatQueue = updateRetryQueueFromAttempts(repeatQueue, [{ key: "A|R", advertiserId: "A", productId: "R", status: ATTEMPT_STATUS.TECHNICAL_FAILURE, attemptedAt: "2026-11-28T03:00:00.000Z", priorLastVerifiedAt: "2026-11-01T00:00:00.000Z" }], { nowIso: "2026-11-28T03:00:00.000Z" });
expectCase("9-repeat-failure-keeps-last-success", "2026-11-01T00:00:00.000Z", repeatQueue.items["A|R"].lastVerifiedAt);
let burstQueue = emptyRetryQueue("2026-11-28T00:00:00.000Z");
for (let n = 0; n < 12; n += 1) {
  burstQueue = updateRetryQueueFromAttempts(burstQueue, [{ key: "A|X", advertiserId: "A", productId: "X", status: ATTEMPT_STATUS.RETRY_SCHEDULED, attemptedAt: "2026-11-28T00:00:00.000Z" }], { nowIso: "2026-11-28T00:00:00.000Z", maxAttempts: 12 });
}
expectCase("10-short-retry-exhausted", "LONG_TERM_RECHECK", burstQueue.items["A|X"].queueClass);
expectCase("11-long-term-stays-open", false, burstQueue.items["A|X"].closed === true);
const recoveredQueue = updateRetryQueueFromAttempts(burstQueue, [{ key: "A|X", advertiserId: "A", productId: "X", status: ATTEMPT_STATUS.REFRESHED, attemptedAt: "2026-11-28T12:00:00.000Z" }], { nowIso: "2026-11-28T12:00:00.000Z" });
expectCase("12-product-recovered-closes", true, recoveredQueue.items["A|X"].closed === true && recoveredQueue.items["A|X"].closedReason === "REFRESHED");
expectCase("13-price-change", 10, cleared.currentPrice);
expectCase("14-availability-change", true, cleared.availability === true);
const variantDoc = {
  sections: [{
    products: [
      { advertiserId: "111", productId: "SAME", productVariant: "v", currentPrice: 10, currency: "CZK", lastSuccessfulRefreshAt: "2026-11-01T00:00:00.000Z", lkgCarried: true, affiliateUrl: "https://www.anrdoezrs.net/click-101883843-15551234" },
      { advertiserId: "111", productId: "SAME", productVariant: "w", currentPrice: 12, currency: "CZK", lastSuccessfulRefreshAt: "2026-11-01T00:00:00.000Z", lkgCarried: true, affiliateUrl: "https://www.anrdoezrs.net/click-101883843-15551234" },
    ],
  }],
};
const variantApplied = applyMissingRefreshAttemptsToDoc(variantDoc, {
  refreshedByKey: new Map([["111|SAME|v", { advertiserId: "111", productId: "SAME", productVariant: "v", currentPrice: 11, currency: "CZK", availability: "in stock", affiliateUrl: "https://www.anrdoezrs.net/click-101883843-15551234", fetchedAt: "2026-11-28T12:00:00.000Z" }]]),
  ledger: { attempts: [{ key: "111|SAME|v", advertiserId: "111", productId: "SAME", productVariant: "v", status: ATTEMPT_STATUS.REFRESHED, attemptedAt: "2026-11-28T12:00:00.000Z" }] },
}, "2026-11-28T12:00:00.000Z");
expectCase("15-variant-sibling-unchanged", 12, variantApplied.doc.sections[0].products[1].currentPrice);
const endedDoc = { sections: [{ products: [{ advertiserId: "A", productId: "E", lastSuccessfulRefreshAt: "2026-11-01T00:00:00.000Z", lkgCarried: true }] }] };
const endedApplied = applyMissingRefreshAttemptsToDoc(endedDoc, {
  refreshedByKey: new Map([["A|E", { currentPrice: 1, currency: "CZK", fetchedAt: "2026-11-28T12:00:00.000Z" }]]),
  ledger: { attempts: [{ key: "A|E", advertiserId: "A", productId: "E", status: ATTEMPT_STATUS.PARTNERSHIP_ENDED, attemptedAt: "2026-11-28T12:00:00.000Z" }] },
}, "2026-11-28T12:00:00.000Z");
expectCase("16-ended-partnership-keeps-product", 1, endedApplied.doc.sections[0].products.length);
const crashed = { sections: [{ products: [{ advertiserId: "5234320", productId: "353", refreshReason: "missing_refresh_attempt_v51_8", lastSuccessfulRefreshAt: "2026-11-20T00:00:00.000Z" }] }] };
const healed = restoreUnqueuedRefreshStamps(crashed, emptyRetryQueue("2026-11-28T20:00:00.000Z"), "2026-11-28T20:00:00.000Z");
expectCase("17-interrupt-restores-queue", 1, healed.restored);
const resumed = restoreUnqueuedRefreshStamps(crashed, healed.queue, "2026-11-28T21:00:00.000Z");
expectCase("18-resume-does-not-duplicate", healed.queue.items["5234320|353"].nextAttemptAt, resumed.queue.items["5234320|353"].nextAttemptAt);
expectCase("19-lkg-carry-kept", true, untouched.lkgCarried === true && untouched.lastSuccessfulRefreshAt === staleIso);
expectCase("20-stale-not-source-verified", true, untouched.freshnessStatus !== "SOURCE_VERIFIED" && cleared.refreshResult === "SUCCESSFULLY_REFRESHED");
const pendingDoc = {
  sections: [{
    products: [
      {
        advertiserId: "7793108",
        productId: "165567",
        lkgCarried: true,
        freshnessStatus: "LAST_KNOWN_PENDING_REVERIFY",
        refreshReason: "lkg_carry_not_yet_seen_keep_public_pending_reverify",
        lastSuccessfulRefreshAt: "2026-11-20T00:00:00.000Z",
        sourceFreshLabelForbidden: true,
      },
      {
        advertiserId: "7793108",
        productId: "165568",
        productVariant: "blue",
        lkgCarried: true,
        freshnessStatus: "LAST_KNOWN_STALE_PENDING_REVERIFY",
        lastSuccessfulRefreshAt: "2026-11-20T00:00:00.000Z",
      },
      {
        advertiserId: "7793108",
        productId: "165568",
        productVariant: "red",
        lkgCarried: true,
        freshnessStatus: "LAST_KNOWN_STALE_PENDING_REVERIFY",
        lastSuccessfulRefreshAt: "2026-11-20T00:00:00.000Z",
      },
      {
        advertiserId: "7793108",
        productId: "has-next",
        lkgCarried: true,
        freshnessStatus: "LAST_KNOWN_PENDING_REVERIFY",
        nextCheckAt: "2026-11-29T00:00:00.000Z",
        lastSuccessfulRefreshAt: "2026-11-20T00:00:00.000Z",
      },
    ],
  }],
};
const pendingHealed = restoreUnqueuedRefreshStamps(pendingDoc, emptyRetryQueue("2026-11-28T20:00:00.000Z"), "2026-11-28T20:00:00.000Z");
expectCase("21-pending-lkg-without-queue", 3, pendingHealed.restored);
expectCase("22-scheduled-next-check-stays-out", true, pendingHealed.queue.items["7793108|has-next"] == null);
const pendingResumed = restoreUnqueuedRefreshStamps(pendingDoc, pendingHealed.queue, "2026-11-28T21:00:00.000Z");
expectCase("23-pending-resume-does-not-move", pendingHealed.queue.items["7793108|165567"].nextAttemptAt, pendingResumed.queue.items["7793108|165567"].nextAttemptAt);
expectCase(
  "24-pending-variants-stay-distinct",
  true,
  Boolean(pendingHealed.queue.items["7793108|165568|blue"]) && Boolean(pendingHealed.queue.items["7793108|165568|red"])
);
expectCase("25-pending-does-not-rewrite-success", "2026-11-20T00:00:00.000Z", pendingDoc.sections[0].products[0].lastSuccessfulRefreshAt);
expectCase("26-pending-not-source-verified", true, pendingDoc.sections[0].products[0].freshnessStatus === "LAST_KNOWN_PENDING_REVERIFY");
assert(crashed.sections[0].products[0].lastSuccessfulRefreshAt === "2026-11-20T00:00:00.000Z", "restore does not rewrite last success");
assert(endedApplied.doc.sections[0].products[0].lastSuccessfulRefreshAt === "2026-11-01T00:00:00.000Z", "ended partnership does not rewrite last success");
assert(variantApplied.doc.sections[0].products[1].lkgCarried === true, "variant sibling stays carried");
assert(healed.queue.items["5234320|353"].closed === false, "restored row stays open");
assert(cases.every((item) => item.pass === true), "all retry cases pass");

console.log(
  JSON.stringify({
    ok: true,
    selected: selected.targets.length,
    byStatus: dry.ledger.byStatus,
    appliedMerged: applied.stats.merged,
    retryQueueOpen: q.counts.open,
    dueFromQueue: due.dueFromQueue,
    cases,
  }),
);
