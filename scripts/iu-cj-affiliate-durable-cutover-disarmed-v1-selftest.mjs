import assert from "node:assert/strict";
import { assessDurableCatalogCutover } from "./iu-cj-affiliate-phase3z-durable-r2-migration-plan-v51-8.mjs";

const absent = assessDurableCatalogCutover({ present: false });
const under = assessDurableCatalogCutover({ present: true, durableBytes: 79669596 });
const between = assessDurableCatalogCutover({ present: true, durableBytes: 90_000_000 });
const over = assessDurableCatalogCutover({ present: true, durableBytes: 99_000_000, ownerApproved: true });

assert.equal(absent.band, "ABSENT");
assert.equal(under.band, "UNDER_SOFT");
assert.equal(between.band, "BETWEEN_SOFT_AND_HARD");
assert.equal(over.band, "AT_OR_OVER_HARD");
for (const row of [absent, under, between, over]) {
  assert.equal(row.cutoverAllowed, false);
  assert.equal(row.migrationActivated, false);
  assert.equal(row.status, "PLAN_ONLY_NO_CUTOVER");
}
process.stdout.write("IU_CJ_DURABLE_CUTOVER_DISARMED_SELFTEST OK\n");
