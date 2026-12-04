import assert from "node:assert/strict";
import { selectMissingRefreshTargets } from "./iu-cj-affiliate-phase3z-lkg-missing-refresh-attempt-v51-8.mjs";

const nowMs = Date.parse("2026-12-04T09:01:13.775Z");
const click = "https://www.anrdoezrs.net/click-101883843-15551234";
const recent = "2026-12-04T06:15:44.257Z";
const doc = {
  sections: [
    {
      sectionKey: "aff-boty",
      products: [
        {
          advertiserId: "7923950",
          productId: "due",
          lkgCarried: true,
          publicationReady: true,
          lastSuccessfulRefreshAt: recent,
          nextCheckAt: "2026-12-04T06:00:00.000Z",
          affiliateUrl: click,
          sourceUpdatedAtStatus: "NOT_PROVIDED",
        },
        {
          advertiserId: "7923950",
          productId: "later",
          lkgCarried: true,
          publicationReady: true,
          lastSuccessfulRefreshAt: recent,
          nextCheckAt: "2026-12-04T12:00:00.000Z",
          affiliateUrl: click,
          sourceUpdatedAtStatus: "NOT_PROVIDED",
        },
      ],
    },
  ],
};
const selected = selectMissingRefreshTargets(doc, { nowMs });
const ids = selected.targets.map((row) => row.productId);
assert.deepEqual(ids, ["due"]);
assert.equal(selected.targets[0].causeCode, "SOURCE_TIMESTAMP_UNAVAILABLE_CARRY");
process.stdout.write("IU_CJ_DUE_CARRY_REFRESH_SELFTEST OK\n");
