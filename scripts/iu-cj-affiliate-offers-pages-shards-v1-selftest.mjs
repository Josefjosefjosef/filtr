#!/usr/bin/env node
/**
 * Selftest: pages lean + section shards + client fetch preference contract.
 * Does not unlock growth gate. Does not publish synthetic fixtures.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildPagesLeanDoc,
  buildSectionShardDoc,
  estimateLoadPath,
  packSectionIntoPageShards,
  writePagesShards,
  verifyPagedCatalogTree,
  verifyDocContentSha256,
  sealDocIntegrity,
  PAGES_LEAN_SCHEMA,
  SECTION_SHARD_SCHEMA,
  PAGES_LEAN_FILENAME,
  SECTIONS_DIRNAME,
} from "./iu-cj-affiliate-offers-pages-shards-v1.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const offersJs = fs.readFileSync(path.join(repoRoot, "assets", "iu-affiliate-phase2-offers-v1.js"), "utf8");

const fixture = {
  schema: "iu-affiliate-cj-offers-public-v1",
  version: 1,
  updatedAt: "2026-11-20T00:00:00.000Z",
  snapshotId: "2026-11-20T00:00:00.000Z",
  liveEnabled: true,
  ok: true,
  refreshCoverage: { huge: "x".repeat(5000), note: "must_not_appear_in_lean" },
  publicGrowthBudget: { uncappedMode: false, deferredNew: 99 },
  sections: [
    {
      sectionKey: "aff-auto-moto",
      coupons: [
        {
          couponCode: "TEST",
          publicationReady: true,
          affiliateUrl: "https://www.example.com/click",
          partnerName: "Fixture",
        },
      ],
      actions: [],
      products: [
        {
          title: "Card A",
          publicationReady: true,
          currentPrice: 100,
          affiliateUrl: "https://www.example.com/click-a",
        },
      ],
    },
    {
      sectionKey: "aff-elektro",
      coupons: [],
      actions: [],
      products: [{ title: "Card B", publicationReady: true, currentPrice: 50, affiliateUrl: "https://www.example.com/b" }],
    },
  ],
  stats: { uniqueProducts: 2, products: 2 },
};

const lean = buildPagesLeanDoc(fixture);
assert.equal(lean.schema, PAGES_LEAN_SCHEMA);
assert.equal(lean.liveEnabled, true);
assert.equal(lean.ok, true);
const missingOk = { ...fixture };
delete missingOk.ok;
assert.equal(buildPagesLeanDoc(missingOk).ok, false);
assert.equal(buildPagesLeanDoc({ ...fixture, ok: false }).ok, false);
assert.equal(buildPagesLeanDoc({ ...fixture, ok: null }).ok, false);
assert.equal(lean.refreshCoverage, undefined);
assert.equal(lean.publicGrowthBudget, undefined);
assert.equal(lean.sections.length, 2);
assert.equal(lean.generationId, fixture.snapshotId);
assert.ok(/^[a-f0-9]{64}$/.test(lean.contentSha256));
assert.equal(verifyDocContentSha256(lean).ok, true);
assert.ok(!JSON.stringify(lean).includes("must_not_appear_in_lean"));

const shard = buildSectionShardDoc(fixture, fixture.sections[0]);
assert.equal(shard.schema, SECTION_SHARD_SCHEMA);
assert.equal(shard.sections.length, 1);
assert.equal(shard.sections[0].sectionKey, "aff-auto-moto");
assert.equal(shard.liveEnabled, true);
assert.equal(shard.ok, true);
const missingShardSrc = { ...fixture };
delete missingShardSrc.ok;
assert.equal(buildSectionShardDoc(missingShardSrc, fixture.sections[0]).ok, false);
assert.equal(buildSectionShardDoc({ ...fixture, ok: false }, fixture.sections[0]).ok, false);
assert.equal(shard.generationId, fixture.snapshotId);
assert.equal(verifyDocContentSha256(shard).ok, true);
const unknownShard = buildSectionShardDoc(fixture, {
  sectionKey: "aff-test",
  products: [
    { title: "Euro", freshnessStatus: "FETCH_RECENT_SOURCE_AGE_UNKNOWN", currency: "EUR" },
    { title: "Fresh", freshnessStatus: "SOURCE_FRESH", sourceFreshLabelForbidden: false, currency: "CZK" },
  ],
});
assert.equal(unknownShard.sections[0].products[0].sourceFreshLabelForbidden, true);
assert.equal(unknownShard.sections[0].products[0].currency, "EUR");
assert.equal(unknownShard.sections[0].products[1].sourceFreshLabelForbidden, false);
assert.equal(unknownShard.sections[0].products[1].currency, "CZK");

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "iu-cj-pages-shards-"));
const written = writePagesShards(fixture, tmpRoot, { pretty: false });
assert.equal(written.ok, true);
assert.equal(written.shardCount, 2);
assert.ok(fs.existsSync(path.join(tmpRoot, PAGES_LEAN_FILENAME)));
assert.ok(fs.existsSync(path.join(tmpRoot, SECTIONS_DIRNAME, "aff-auto-moto.json")));
assert.ok(fs.existsSync(path.join(tmpRoot, SECTIONS_DIRNAME, "aff-elektro.json")));

const treeOk = verifyPagedCatalogTree(tmpRoot, { requireContentSha: true });
assert.equal(treeOk.ok, true, JSON.stringify(treeOk.fails || treeOk));

/* Corrupt section → fail-closed */
const corruptPath = path.join(tmpRoot, SECTIONS_DIRNAME, "aff-auto-moto.json");
const corruptDoc = JSON.parse(fs.readFileSync(corruptPath, "utf8"));
corruptDoc.contentSha256 = "0".repeat(64);
fs.writeFileSync(corruptPath, JSON.stringify(corruptDoc));
const treeBad = verifyPagedCatalogTree(tmpRoot, { requireContentSha: true });
assert.equal(treeBad.ok, false);
assert.ok((treeBad.fails || []).some((f) => f.reason === "CONTENT_SHA_MISMATCH"));
/* Restore for later asserts */
writePagesShards(fixture, tmpRoot, { pretty: false });

/* Mixed generation → fail-closed */
const mixPath = path.join(tmpRoot, SECTIONS_DIRNAME, "aff-elektro.json");
const mixDoc = JSON.parse(fs.readFileSync(mixPath, "utf8"));
mixDoc.generationId = "OTHER-GENERATION";
mixDoc.snapshotId = "OTHER-GENERATION";
delete mixDoc.contentSha256;
const resealed = sealDocIntegrity(mixDoc, { generationId: "OTHER-GENERATION" });
fs.writeFileSync(mixPath, JSON.stringify(resealed));
const treeMix = verifyPagedCatalogTree(tmpRoot, { requireContentSha: true });
assert.equal(treeMix.ok, false);
assert.ok((treeMix.fails || []).some((f) => f.reason === "GENERATION_MISMATCH"));
writePagesShards(fixture, tmpRoot, { pretty: false });

const est = estimateLoadPath(fixture, { abortMs: 2500 });
assert.ok(est.leanBytes < est.fullBytes);
assert.ok(est.maxShardBytes <= 1_500_000);
assert.equal(est.architectureSafeFor5k, true);

/* Oversized single-section must page under soft max. */
const fatProducts = [];
for (let i = 0; i < 400; i++) {
  fatProducts.push({
    title: "Fat-" + i + "-" + "y".repeat(2000),
    publicationReady: true,
    currentPrice: i,
    affiliateUrl: "https://www.kqzyfj.com/click-fat-" + i,
    advertiserId: "fat",
    productId: "f" + i,
    imageUrl: "https://example.com/" + "i".repeat(200),
  });
}
const fatDoc = {
  ...fixture,
  sections: [{ sectionKey: "aff-fat", coupons: [], actions: [], products: fatProducts }],
  stats: { uniqueProducts: 400 },
};
const fatEst = estimateLoadPath(fatDoc, { softMaxBytes: 200_000 });
assert.ok(fatEst.maxShardBytes <= 200_000, "paged shards must stay under soft max");
assert.ok(fatEst.shardCount >= 2, "fat section must split into pages");
assert.equal(fatEst.architectureSafeFor5k, true);
const onceCoupon = {
  couponCode: "ONCE",
  publicationReady: true,
  affiliateUrl: "https://www.example.com/click",
  partnerName: "Fixture",
};
const onceAction = {
  actionId: "a1",
  publicationReady: true,
  affiliateUrl: "https://www.example.com/action",
};
const pagedOffers = packSectionIntoPageShards(
  fatDoc,
  {
    sectionKey: "aff-fat",
    coupons: [onceCoupon],
    actions: [onceAction],
    products: fatProducts,
  },
  { softMaxBytes: 200_000 }
);
assert.ok(pagedOffers.length >= 2, "coupon section splits");
assert.equal(pagedOffers[0].doc.sections[0].coupons.length, 1);
assert.equal(pagedOffers[0].doc.sections[0].actions.length, 1);
assert.equal(pagedOffers[0].doc.sections[0].coupons[0].couponCode, "ONCE");
for (const page of pagedOffers.slice(1)) {
  assert.equal(page.doc.sections[0].coupons.length, 0, "later page has no coupons");
  assert.equal(page.doc.sections[0].actions.length, 0, "later page has no actions");
}
const pagedProductCount = pagedOffers.reduce((sum, page) => sum + page.doc.sections[0].products.length, 0);
assert.equal(pagedProductCount, fatProducts.length, "products stay complete");
const emptyOffers = packSectionIntoPageShards(fatDoc, {
  sectionKey: "aff-empty-offers",
  coupons: [onceCoupon],
  actions: [onceAction],
  products: [],
});
assert.equal(emptyOffers.length, 1);
assert.equal(emptyOffers[0].doc.sections[0].coupons.length, 1);
assert.equal(emptyOffers[0].doc.sections[0].actions.length, 1);

assert.ok(offersJs.includes("OFFERS_SECTION_BASE"));
assert.ok(offersJs.includes("OFFERS_PAGES_LEAN_PATH"));
assert.ok(offersJs.includes("fetchOffersSectionShard"));
assert.ok(offersJs.includes("fetchJsonWithTimeout"));
assert.ok(offersJs.includes("mergeSectionPageDocs"));
assert.ok(offersJs.includes("assertSameCatalogGeneration"));
assert.ok(offersJs.includes("offers_generation_mismatch"));
assert.ok(offersJs.includes("__p"));
assert.ok(offersJs.includes('rel="sponsored noopener"'));
assert.ok(offersJs.includes('target="_blank"'));
assert.ok(offersJs.includes("defaultVisibleProducts: 3"));
assert.ok(offersJs.includes("ensureAffiliateCategoryOrder"));
/* Growth gate must stay locked in client path — no uncapped toggle. */
assert.equal(offersJs.includes("uncappedMode"), false);

const swSrc = fs.readFileSync(path.join(repoRoot, "sw.js"), "utf8");
assert.ok(swSrc.includes("isAffiliateOffersPublicDataPath"));
assert.ok(swSrc.includes("iu-affiliate-cj-offers-public-v1.json"));
assert.ok(swSrc.includes("iu-affiliate-cj-offers-pages-v1.json"));
assert.ok(swSrc.includes('iu-affiliate-cj-offers-sections-v1/'));
const swFetch = swSrc.match(/self\.addEventListener\("fetch"[\s\S]*?\n\}\);/);
assert.ok(swFetch, "sw fetch handler");
assert.ok(swFetch[0].indexOf("isAffiliateOffersPublicDataPath(path)") < swFetch[0].indexOf("handleDataRequest(event)"));

const syncSrc = fs.readFileSync(path.join(repoRoot, "scripts", "iu-cj-affiliate-offers-live-sync-v1.mjs"), "utf8");
assert.ok(syncSrc.includes("writePagesShards"));
assert.ok(syncSrc.includes("pagesShards"));

console.log(
  JSON.stringify({
    IU_CJ_OFFERS_PAGES_SHARDS_SELFTEST: "OK",
    leanBytes: written.leanBytes,
    shardCount: written.shardCount,
    maxShardBytes: written.maxShardBytes,
    growthGateStillLocked: true,
    firstClickContract: true,
    tmpRoot,
  })
);
