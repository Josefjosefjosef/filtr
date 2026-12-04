import assert from "node:assert/strict";
import { buildMissingFeedPartnersAudit } from "./iu-cj-affiliate-phase3z-feed-continuation-v47.mjs";

const audit = buildMissingFeedPartnersAudit({
  funnelPartners: [
    {
      advertiserId: "1",
      stages: { FEED: true },
      inPublicCatalog: false,
      excludeReason: "FETCH_NOT_PROVEN",
      counts: { fetched: 0, totalCount: null },
    },
    {
      advertiserId: "2",
      stages: { FEED: true },
      inPublicCatalog: false,
      excludeReason: "PRODUCT_API_EMPTY_OR_NO_ACCESS",
      counts: { fetched: 0, totalCount: 0 },
    },
  ],
});
const unproven = audit.partners.find((row) => row.advertiserId === "1");
const empty = audit.partners.find((row) => row.advertiserId === "2");
assert.equal(unproven.nextAction, "DO_NOT_PUBLISH_UNTIL_FETCH_PROVEN");
assert.equal(empty.nextAction, "KEEP_MONITOR_NO_PUBLISH_WITHOUT_API_ROWS");
assert.equal(unproven.rootCause.includes("not an empty API"), true);
process.stdout.write("IU_CJ_FETCH_NOT_PROVEN_CONTINUATION_SELFTEST OK\n");
