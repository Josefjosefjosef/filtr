import { assessPublicGrowthCap, measureCatalogCapacity } from "./iu-cj-affiliate-phase3z-catalog-capacity-v51-8.mjs";

const failures = [];
function expect(name, ok) {
  if (!ok) failures.push(name);
}
const measured = {
  maxCumulativeAbs: 500,
  cumulativeAddedSinceBaseline: 500,
  cumulativeRemaining: 0,
  allowedNew: 0,
  uncappedMode: false,
  keptNew: 0,
};
const cap = assessPublicGrowthCap(measured);
expect("measured_stays_capped", cap.capped === true && cap.raiseCap === false && cap.armGrowth === false && cap.allowedNew === 0);
const openBudget = assessPublicGrowthCap({
  maxCumulativeAbs: 500,
  cumulativeAddedSinceBaseline: 100,
  cumulativeRemaining: 400,
  allowedNew: 0,
  uncappedMode: false,
  keptNew: 0,
});
expect("open_budget_stays_capped", openBudget.capped === true && openBudget.raiseCap === false);
expect("uncapped_rejected", assessPublicGrowthCap({ ...measured, uncappedMode: true }).capped === false);
expect("raised_cap_rejected", assessPublicGrowthCap({ ...measured, maxCumulativeAbs: 501, cumulativeRemaining: 1 }).capped === false);
expect("allowed_over_remaining_rejected", assessPublicGrowthCap({ ...measured, allowedNew: 1 }).capped === false);
const model = measureCatalogCapacity({ partnersPerRun: 1 });
expect("capacity_model_still_loads", model.schema === "iu-cj-affiliate-phase3z-catalog-capacity-v51-8" && model.estimates.etaValidated === false);
console.log(JSON.stringify({ IU_CJ_CATALOG_CAPACITY_V51_8_SELFTEST: failures.length === 0 ? "PASS" : "FAIL", failures }));
process.exitCode = failures.length === 0 ? 0 : 1;
