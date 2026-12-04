import { summarizeCapacity } from "./iu-cj-affiliate-phase3e-partner-recon-v1.mjs";

const failures = [];
function expect(name, ok) {
  if (!ok) failures.push(name);
}
const summary = summarizeCapacity({
  sections: [
    {
      sectionId: "aff-letenky-letecka-doprava",
      slots: [],
      occupiedCount: 0,
      freeEmptyCount: 0,
      reservedCount: 0,
      paidCount: 1,
      blockedCount: 0,
    },
  ],
  sectionCount: 1,
  occupiedButtonCount: 0,
  freeEmptySlotCount: 0,
  reservedSlotCount: 0,
  blockedSlotCount: 0,
  paidSlotCount: 1,
});
expect("empty_section_stays", summary.emptySections.includes("aff-letenky-letecka-doprava"));
expect("paid_slot_stays", summary.paidSlotCount === 1);
expect("overflow_needs_go", summary.businessProposal.overflowCatalogOutsidePaidSlots.doNotImplementWithoutGo === true);
expect("empty_fill_needs_go", summary.businessProposal.populateEmptySections.doNotImplementWithoutGo === true);
expect("publish_not_armed_by_summary", summary.businessProposal.populateEmptySections.status === "ALLOWED_VIA_DYNAMIC_OVERLAY");
console.log(JSON.stringify({ IU_CJ_PHASE3E_RECON_GO_SELFTEST: failures.length === 0 ? "PASS" : "FAIL", failures }));
process.exitCode = failures.length === 0 ? 0 : 1;
