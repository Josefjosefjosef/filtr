#!/usr/bin/env node
/**
 * GATE-14: a deferred identity is not placed in the published section map.
 * Synthetic partners only. Does not read the live catalog.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildLiveSyncInput,
  sectionAssignmentForIdentity,
} from "./iu-cj-affiliate-phase3g-e2e-renderer-wire-v1.mjs";

const failed = [];

function check(name, cond) {
  if (!cond) failed.push(name);
}

const map = { "100": "aff-finance", "200": "aff-travel" };

const deferred = sectionAssignmentForIdentity(
  { advertiserId: "100", deferred: true, sectionId: "aff-finance" },
  map
);
check("deferred_stays_outside", deferred.sectionId === null && deferred.reason === "DEFERRED_OUTSIDE_SECTION_MAP");

const deferredNew = sectionAssignmentForIdentity(
  { advertiserId: "200", deferredNew: true, sectionId: "aff-travel" },
  map
);
check("deferred_new_stays_outside", deferredNew.sectionId === null && deferredNew.categorized === false);

const stateDeferred = sectionAssignmentForIdentity(
  { advertiserId: "100", publicationState: "DEFERRED" },
  map
);
check("publication_state_deferred", stateDeferred.reason === "DEFERRED_OUTSIDE_SECTION_MAP");

const explicit = sectionAssignmentForIdentity({ advertiserId: "300", sectionId: "aff-explicit" }, map);
check("explicit_section", explicit.sectionId === "aff-explicit" && explicit.reason === "EXPLICIT_SECTION");

const mapped = sectionAssignmentForIdentity({ advertiserId: "100" }, map);
check("mapped_section", mapped.sectionId === "aff-finance" && mapped.reason === "SECTION_MAP");

const blank = sectionAssignmentForIdentity({ advertiserId: "300", sectionId: "   " }, {});
check("blank_is_unmapped", blank.sectionId === null && blank.reason === "UNMAPPED");

const missing = sectionAssignmentForIdentity({ sectionId: "aff-finance" }, map);
check("missing_identity", missing.reason === "MISSING_IDENTITY" && missing.sectionId === null);

const root = fs.mkdtempSync(path.join(os.tmpdir(), "iu-gate14-"));
const dataDir = path.join(root, "projects", "data");
fs.mkdirSync(dataDir, { recursive: true });
fs.writeFileSync(
  path.join(dataDir, "iu-affiliate-cj-section-map-v1.json"),
  JSON.stringify({ _note: "synthetic", ...map })
);
fs.writeFileSync(
  path.join(dataDir, "iu-affiliate-cj-managed-public-v1.json"),
  JSON.stringify({ partners: [] })
);
fs.writeFileSync(
  path.join(dataDir, "iu-affiliate-slot-policy-v1.json"),
  JSON.stringify({ partners: [] })
);
const readinessPath = path.join(root, "readiness.json");
fs.writeFileSync(
  readinessPath,
  JSON.stringify({
    liveEnabled: false,
    publishArmed: false,
    partners: {
      assigned: [
        { advertiserId: "100", deferred: true, sectionId: "aff-finance", partnerName: "Deferred Co" },
        { advertiserId: "300", sectionId: "aff-explicit", partnerName: "Explicit Co" },
      ],
      manualReview: [
        { advertiserId: "200", deferredNew: true, partnerName: "Deferred New" },
        { advertiserId: "400", partnerName: "Unmapped" },
      ],
      managedNotJoined: [],
    },
  })
);

const built = buildLiveSyncInput({ root, readinessPath });
check("build_ok", built.ok === true);
const byId = new Map((built.joined || []).map((row) => [row.advertiserId, row]));
check("deferred_joined_unsectioned", byId.get("100")?.sectionId === null);
check("deferred_new_joined_unsectioned", byId.get("200")?.sectionId === null);
check("explicit_joined", byId.get("300")?.sectionId === "aff-explicit");
check("unmapped_joined", byId.get("400")?.sectionId === null);
const deferredDecisions = (built.stillManual || []).filter((row) => row.decision === "DEFERRED_OUTSIDE_SECTION_MAP");
check("deferred_decisions", deferredDecisions.length === 2);
check("deferred_not_assigned", !(built.stillManual || []).some((row) => row.advertiserId === "200" && row.sectionId));

const report = {
  IU_CJ_DEFERRED_OUTSIDE_SECTION_MAP_SELFTEST: failed.length === 0 ? "PASS" : "FAIL",
  ok: failed.length === 0,
  failed,
};
console.log(JSON.stringify(report));
process.exit(failed.length === 0 ? 0 : 1);
