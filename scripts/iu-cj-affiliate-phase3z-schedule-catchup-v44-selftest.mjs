import {
  decideScheduleCatchup,
  decideGapDeepen,
  slotReserveActive,
  CATCHUP_COOLDOWN_HOURS,
  CATCHUP_COOLDOWN_HOURS_MULTI_MISS,
  MAX_CATCHUPS_PER_UTC_DAY,
} from "./iu-cj-affiliate-phase3z-schedule-catchup-v44.mjs";

function assert(cond, msg) {
  if (!cond) throw new Error("ASSERT: " + msg);
}

const now = new Date("2026-11-05T07:00:00Z");

const denyInProg = decideScheduleCatchup({
  now,
  catalogInProgressCount: 1,
  slotReport: { counts: { miss: 2 }, slots: [{ classification: "SLOT_MISS", hour: 0 }] },
});
assert(denyInProg.allow === false && denyInProg.reason === "CATALOG_IN_PROGRESS", "in-progress");

// Natural schedule already pending must beat catch-up (concurrency priority).
const denySchedulePending = decideScheduleCatchup({
  now,
  catalogInProgressCount: 0,
  schedulePendingCount: 1,
  slotReport: { counts: { miss: 2 }, slots: [{ classification: "SLOT_MISS", hour: 0 }] },
});
assert(
  denySchedulePending.allow === false &&
    denySchedulePending.reason === "SCHEDULE_PENDING_OR_QUEUED",
  "schedule pending blocks catch-up",
);

const denySchedulePendingFromRuns = decideScheduleCatchup({
  now,
  catalogInProgressCount: 0,
  slotReport: { counts: { miss: 2 }, slots: [{ classification: "SLOT_MISS", hour: 0 }] },
  recentCatalogRuns: [
    {
      event: "schedule",
      status: "pending",
      created_at: "2026-11-05T06:55:00Z",
      display_title: "CJ catalog sync (schedule)",
    },
  ],
});
assert(
  denySchedulePendingFromRuns.allow === false &&
    denySchedulePendingFromRuns.reason === "SCHEDULE_PENDING_OR_QUEUED",
  "pending schedule in recent runs blocks catch-up",
);

const denyBusyPendingDispatch = decideScheduleCatchup({
  now,
  catalogInProgressCount: 0,
  slotReport: { counts: { miss: 2 }, slots: [{ classification: "SLOT_MISS", hour: 0 }] },
  recentCatalogRuns: [
    {
      event: "workflow_dispatch",
      status: "pending",
      created_at: "2026-11-05T06:55:00Z",
      display_title: "CATCHUP_DISPATCH_NOT_SCHEDULE",
      catchup_dispatch: "1",
    },
  ],
});
assert(
  denyBusyPendingDispatch.allow === false &&
    denyBusyPendingDispatch.reason === "CATALOG_IN_PROGRESS",
  "pending catch-up dispatch counted busy",
);

const denyNoMiss = decideScheduleCatchup({
  now,
  catalogInProgressCount: 0,
  slotReport: { counts: { miss: 0, pending: 2 }, slots: [{ classification: "PENDING_OBSERVATION" }] },
});
assert(denyNoMiss.allow === false && denyNoMiss.reason === "NO_SLOT_MISS", "no miss");

const denyDayCap = decideScheduleCatchup({
  now,
  catalogInProgressCount: 0,
  slotReport: { counts: { miss: 2 }, slots: [{ classification: "SLOT_MISS", hour: 0, expectedUtc: "2026-11-05T00:17:00Z" }] },
  recentCatalogRuns: [
    {
      event: "workflow_dispatch",
      created_at: "2026-11-05T01:00:00Z",
      display_title: "CATCHUP_DISPATCH_NOT_SCHEDULE refresh",
      catchup_dispatch: "1",
    },
  ],
  maxCatchupsPerUtcDay: 1,
});
assert(denyDayCap.allow === false && denyDayCap.reason === "MAX_CATCHUPS_PER_UTC_DAY", "day cap");

// Diagnostic / maintenance dispatch must NOT consume catch-up budget (#13843 aftermath).
const allowAfterDiagnostic = decideScheduleCatchup({
  now,
  catalogInProgressCount: 0,
  slotReport: { counts: { miss: 2 }, slots: [{ classification: "SLOT_MISS", hour: 0, expectedUtc: "2026-11-05T00:17:00Z" }] },
  recentCatalogRuns: [
    {
      event: "workflow_dispatch",
      created_at: "2026-11-05T01:00:00Z",
      display_title: "CJ Affiliate catalog sync (fetch ? publish)",
    },
  ],
  maxCatchupsPerUtcDay: 1,
});
assert(allowAfterDiagnostic.allow === true, "diagnostic dispatch ignored for catch-up cap");

const denyCooldown = decideScheduleCatchup({
  now,
  catalogInProgressCount: 0,
  slotReport: { counts: { miss: 1 }, slots: [{ classification: "SLOT_MISS", hour: 3 }] },
  // Age 1h < cooldown 2h → CATCHUP_COOLDOWN.
  recentCatalogRuns: [
    {
      event: "workflow_dispatch",
      created_at: "2026-11-05T06:00:00Z",
      display_title: "CATCHUP_DISPATCH_NOT_SCHEDULE",
      catchup_dispatch: "1",
    },
  ],
  cooldownHours: CATCHUP_COOLDOWN_HOURS,
  maxCatchupsPerUtcDay: 4,
});
assert(denyCooldown.allow === false && denyCooldown.reason === "CATCHUP_COOLDOWN", "cooldown");

// Multi-miss softens cooldown to 1h so cascading undelivery is recoverable.
const denyMultiStillCool = decideScheduleCatchup({
  now: new Date("2026-11-05T07:00:00Z"),
  catalogInProgressCount: 0,
  slotReport: {
    counts: { miss: 2 },
    slots: [
      { classification: "SLOT_MISS", hour: 0, expectedUtc: "2026-11-05T00:17:00Z" },
      { classification: "SLOT_MISS", hour: 3, expectedUtc: "2026-11-05T03:17:00Z" },
    ],
  },
  recentCatalogRuns: [
    {
      event: "workflow_dispatch",
      created_at: "2026-11-05T06:30:00Z",
      display_title: "CATCHUP_DISPATCH_NOT_SCHEDULE",
      catchup_dispatch: "1",
    },
  ],
});
assert(
  denyMultiStillCool.allow === false &&
    denyMultiStillCool.reason === "CATCHUP_COOLDOWN" &&
    denyMultiStillCool.cooldownSoftened === true &&
    denyMultiStillCool.cooldownHours === CATCHUP_COOLDOWN_HOURS_MULTI_MISS,
  "multi-miss still in softened cooldown"
);

const allowMultiAfterSoftCooldown = decideScheduleCatchup({
  now: new Date("2026-11-05T07:45:00Z"),
  catalogInProgressCount: 0,
  slotReport: {
    counts: { miss: 2 },
    slots: [
      { classification: "SLOT_MISS", hour: 0, expectedUtc: "2026-11-05T00:17:00Z" },
      { classification: "SLOT_MISS", hour: 3, expectedUtc: "2026-11-05T03:17:00Z" },
    ],
  },
  recentCatalogRuns: [
    {
      event: "workflow_dispatch",
      created_at: "2026-11-05T06:30:00Z",
      display_title: "CATCHUP_DISPATCH_NOT_SCHEDULE",
      catchup_dispatch: "1",
    },
  ],
});
assert(
  allowMultiAfterSoftCooldown.allow === true &&
    allowMultiAfterSoftCooldown.cooldownSoftened === true &&
    allowMultiAfterSoftCooldown.cooldownHoursApplied === CATCHUP_COOLDOWN_HOURS_MULTI_MISS,
  "multi-miss allow after softened 1h cooldown"
);
assert(CATCHUP_COOLDOWN_HOURS_MULTI_MISS === 1, "multi-miss cooldown default");

const allow = decideScheduleCatchup({
  now,
  catalogInProgressCount: 0,
  slotReport: {
    counts: { miss: 2 },
    slots: [
      { classification: "SLOT_MISS", hour: 0, expectedUtc: "2026-11-05T00:17:00Z" },
      { classification: "SLOT_MISS", hour: 3, expectedUtc: "2026-11-05T03:17:00Z" },
    ],
  },
  recentCatalogRuns: [
    { event: "schedule", created_at: "2026-11-04T23:45:07Z" },
    { event: "workflow_dispatch", created_at: "2026-11-03T12:00:00Z" },
  ],
});
assert(allow.allow === true, "allow catchup");
assert(allow.mode === "refresh_priority", "mode");
assert(allow.eventLabel === "CATCHUP_DISPATCH_NOT_SCHEDULE", "label");
assert(allow.missedSlots.length === 2, "missed slots");
assert(MAX_CATCHUPS_PER_UTC_DAY === 6, "default day cap");
assert(CATCHUP_COOLDOWN_HOURS === 2, "default cooldown");

// Second catch-up same UTC day allowed after cooldown when day-cap is 6
const allowSecond = decideScheduleCatchup({
  now: new Date("2026-11-05T10:00:00Z"),
  catalogInProgressCount: 0,
  slotReport: { counts: { miss: 1 }, slots: [{ classification: "SLOT_MISS", hour: 9, expectedUtc: "2026-11-05T09:17:00Z" }] },
  recentCatalogRuns: [
    {
      event: "workflow_dispatch",
      created_at: "2026-11-05T03:51:00Z",
      display_title: "CATCHUP_DISPATCH_NOT_SCHEDULE",
      catchup_dispatch: "1",
    },
  ],
});
assert(allowSecond.allow === true && allowSecond.reason === "SLOT_MISS_BOUNDED_CATCHUP", "second catchup after cooldown");

// Day cap at 6: six prior catch-ups same UTC day → refuse (4 prior still allowed)
const allowFourthOfSix = decideScheduleCatchup({
  now: new Date("2026-11-05T14:00:00Z"),
  catalogInProgressCount: 0,
  slotReport: { counts: { miss: 2 }, slots: [{ classification: "SLOT_MISS", hour: 12, expectedUtc: "2026-11-05T12:17:00Z" }] },
  recentCatalogRuns: [
    {
      event: "workflow_dispatch",
      created_at: "2026-11-05T01:00:00Z",
      display_title: "CATCHUP_DISPATCH_NOT_SCHEDULE",
      catchup_dispatch: "1",
    },
    {
      event: "workflow_dispatch",
      created_at: "2026-11-05T04:00:00Z",
      display_title: "CATCHUP_DISPATCH_NOT_SCHEDULE",
      catchup_dispatch: "1",
    },
    {
      event: "workflow_dispatch",
      created_at: "2026-11-05T08:00:00Z",
      display_title: "CATCHUP_DISPATCH_NOT_SCHEDULE",
      catchup_dispatch: "1",
    },
    {
      event: "workflow_dispatch",
      created_at: "2026-11-05T12:00:00Z",
      display_title: "CATCHUP_DISPATCH_NOT_SCHEDULE",
      catchup_dispatch: "1",
    },
  ],
});
assert(
  allowFourthOfSix.allow === true && allowFourthOfSix.reason === "SLOT_MISS_BOUNDED_CATCHUP",
  "5th catchup still under daycap 6"
);

const denySixthCap = decideScheduleCatchup({
  now: new Date("2026-11-05T22:00:00Z"),
  catalogInProgressCount: 0,
  slotReport: { counts: { miss: 1 }, slots: [{ classification: "SLOT_MISS", hour: 21, expectedUtc: "2026-11-05T21:17:00Z" }] },
  recentCatalogRuns: [
    {
      event: "workflow_dispatch",
      created_at: "2026-11-05T01:00:00Z",
      display_title: "CATCHUP_DISPATCH_NOT_SCHEDULE",
      catchup_dispatch: "1",
    },
    {
      event: "workflow_dispatch",
      created_at: "2026-11-05T04:00:00Z",
      display_title: "CATCHUP_DISPATCH_NOT_SCHEDULE",
      catchup_dispatch: "1",
    },
    {
      event: "workflow_dispatch",
      created_at: "2026-11-05T08:00:00Z",
      display_title: "CATCHUP_DISPATCH_NOT_SCHEDULE",
      catchup_dispatch: "1",
    },
    {
      event: "workflow_dispatch",
      created_at: "2026-11-05T12:00:00Z",
      display_title: "CATCHUP_DISPATCH_NOT_SCHEDULE",
      catchup_dispatch: "1",
    },
    {
      event: "workflow_dispatch",
      created_at: "2026-11-05T16:00:00Z",
      display_title: "CATCHUP_DISPATCH_NOT_SCHEDULE",
      catchup_dispatch: "1",
    },
    {
      event: "workflow_dispatch",
      created_at: "2026-11-05T19:00:00Z",
      display_title: "CATCHUP_DISPATCH_NOT_SCHEDULE",
      catchup_dispatch: "1",
    },
  ],
});
assert(denySixthCap.allow === false && denySixthCap.reason === "MAX_CATCHUPS_PER_UTC_DAY", "day cap at 6");

const gapNo = decideGapDeepen({
  eventName: "schedule",
  scheduleExpr: "17 6 * * *",
  latestScheduleAgeHours: 2,
});
assert(gapNo.deepen === false, "small gap");

const gapYes = decideGapDeepen({
  eventName: "schedule",
  scheduleExpr: "17 6 * * *",
  latestScheduleAgeHours: 7,
});
assert(gapYes.deepen === true && gapYes.productMaxPages === 3, "deepen");

const gapDaily = decideGapDeepen({
  eventName: "schedule",
  scheduleExpr: "17 3 * * *",
  latestScheduleAgeHours: 30,
});
assert(gapDaily.deepen === false && gapDaily.reason === "DAILY_FULL_ALREADY", "daily full");

const gapCatchup = decideGapDeepen({
  eventName: "workflow_dispatch",
  catchupDispatch: "1",
  latestScheduleAgeHours: 8,
});
assert(gapCatchup.deepen === true && gapCatchup.reason === "CATCHUP_GAP_GT_THRESHOLD", "catchup deepen");

const gapDispatchNo = decideGapDeepen({
  eventName: "workflow_dispatch",
  catchupDispatch: "0",
  latestScheduleAgeHours: 8,
});
assert(gapDispatchNo.deepen === false && gapDispatchNo.reason === "NOT_SCHEDULE_OR_CATCHUP_REFRESH", "diagnostic no deepen");

const reserveMiss = {
  counts: { miss: 2 },
  slots: [
    { classification: "SLOT_MISS", hour: 18, expectedUtc: "2026-11-29T18:17:00Z" },
    { classification: "SLOT_MISS", hour: 21, expectedUtc: "2026-11-29T21:17:00Z" },
  ],
};
const denyBeforeSlot = decideScheduleCatchup({
  now: new Date("2026-11-30T03:08:05Z"),
  catalogInProgressCount: 0,
  slotReport: reserveMiss,
});
assert(
  denyBeforeSlot.allow === false && denyBeforeSlot.reason === "SLOT_WINDOW_RESERVED",
  "03:08 reserve before 03:17",
);
const denyAfterSlot = decideScheduleCatchup({
  now: new Date("2026-11-30T03:30:00Z"),
  catalogInProgressCount: 0,
  slotReport: reserveMiss,
});
assert(
  denyAfterSlot.allow === false && denyAfterSlot.reason === "SLOT_WINDOW_RESERVED",
  "03:30 still inside post-slot reserve",
);
const allowAfterReserve = decideScheduleCatchup({
  now: new Date("2026-11-30T04:00:00Z"),
  catalogInProgressCount: 0,
  slotReport: reserveMiss,
});
assert(
  allowAfterReserve.allow === true && allowAfterReserve.reason === "SLOT_MISS_BOUNDED_CATCHUP",
  "04:00 catch-up allowed after reserve",
);
assert(slotReserveActive(new Date("2026-11-30T03:08:05Z")) === true, "reserve helper before");
assert(slotReserveActive(new Date("2026-11-30T04:00:00Z")) === false, "reserve helper after");
assert(MAX_CATCHUPS_PER_UTC_DAY === 6, "cap stays 6");

console.log("PASS iu-cj-affiliate-phase3z-schedule-catchup-v44-selftest");
