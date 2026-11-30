import { buildProductReverifyLedger, REVERIFY_CLASS } from "./iu-cj-affiliate-phase3z-product-reverify-v50.mjs";

function rowFor(nextCheckAt, fetchedAt, nowIso) {
  const ledger = buildProductReverifyLedger({
    nowIso,
    runId: "stale-refresh",
    doc: {
      sections: [
        {
          sectionKey: "aff-test",
          products: [
            {
              advertiserId: "5335380",
              productId: "800000647117",
              currentPrice: 10,
              currency: "CZK",
              availability: "in stock",
              publicationReady: true,
              nextCheckAt,
              fetchedAt: "2026-11-01T00:00:00.000Z",
            },
          ],
        },
      ],
    },
    refreshedByKey: new Map([["5335380|800000647117", { fetchedAt }]]),
    coverageByKey: new Map(),
    previousByKey: new Map([
      ["5335380|800000647117", { currentPrice: 10, currency: "CZK", availability: "in stock" }],
    ]),
  });
  return { row: ledger.rows[0], attempted: ledger.summary?.attemptedReverify ?? ledger.attemptedReverify };
}

const nowIso = "2026-11-30T12:00:00.000Z";
const stale = rowFor("2026-11-30T11:00:00.000Z", "2026-11-30T08:00:00.000Z", nowIso);
const current = rowFor("2026-11-30T11:00:00.000Z", "2026-11-30T11:30:00.000Z", nowIso);
const notDue = rowFor("2026-11-30T13:00:00.000Z", "2026-11-30T08:00:00.000Z", nowIso);
const checks = [];
function check(name, cond) {
  checks.push(name + "=" + (cond ? "PASS" : "FAIL"));
}
check("stale_is_retry", stale.row.reverifyClassification === REVERIFY_CLASS.RETRY_PENDING);
check("stale_not_matched", stale.row.sourceMatchResult === "OLD_REFRESH_NOT_CURRENT" && stale.row.reverifyAttempted === false);
check("stale_not_successful", stale.row.successfullyReverified === false);
check("current_matches", current.row.sourceMatchResult === "SOURCE_MATCHED" && current.row.reverifyAttempted === true);
check("not_due_keeps_match", notDue.row.sourceMatchResult === "SOURCE_MATCHED");
const failed = checks.filter((line) => line.endsWith("=FAIL"));
process.stdout.write(checks.join("\n") + "\n");
process.stdout.write(
  JSON.stringify({
    IU_CJ_STALE_REFRESH_NOT_CURRENT_SELFTEST: failed.length ? "FAIL" : "PASS",
    cases: checks.length,
  }) + "\n"
);
process.exitCode = failed.length ? 1 : 0;
