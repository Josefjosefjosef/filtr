import { retainPublishedIdentityDespiteShardGap } from "./iu-cj-affiliate-phase3z-feed-completeness-v51-8.mjs";

const shards = ["900|kept"];
const checks = [];
function check(name, ok) {
  checks.push({ name, ok: ok === true });
  if (ok !== true) process.stdout.write("FAIL " + name + "\n");
}

const lkg = retainPublishedIdentityDespiteShardGap(
  { advertiserId: "900", productId: "carried", lkgCarried: true },
  shards,
);
check("lkg_absent_stays_published", lkg.published === true && lkg.reason === "LKG_CARRIED" && lkg.inShard === false);

const stamped = retainPublishedIdentityDespiteShardGap(
  { advertiserId: "900", productId: "stamped", refreshResult: "missing_refresh_attempt_v51_8" },
  shards,
);
check("stamp_absent_stays_published", stamped.published === true && stamped.reason === "MISSING_REFRESH_STAMP");

const hold = retainPublishedIdentityDespiteShardGap(
  { advertiserId: "900", productId: "held", publicationReady: true, publicationHold: true },
  shards,
);
check("hold_is_not_published", hold.published === false && hold.reason === "PUBLICATION_HOLD");

const shardOnly = retainPublishedIdentityDespiteShardGap(
  { advertiserId: "900", productId: "kept" },
  shards,
);
check("shard_alone_is_not_published", shardOnly.published === false && shardOnly.reason === "SHARD_IS_NOT_PUBLICATION" && shardOnly.inShard === true);

const ready = retainPublishedIdentityDespiteShardGap(
  { advertiserId: "901", productId: "ready", publicationReady: true },
  shards,
);
check("ready_absent_stays_published", ready.published === true && ready.reason === "PUBLISHED_ABSENT_FROM_SHARDS");

const blank = retainPublishedIdentityDespiteShardGap({ advertiserId: "", productId: "x" }, shards);
check("missing_identity_not_published", blank.published === false && blank.reason === "MISSING_IDENTITY");

const failed = checks.filter((item) => item.ok !== true).map((item) => item.name);
process.stdout.write(JSON.stringify({
  IU_CJ_PUBLISHED_RETENTION_DESPITE_SHARD_GAP_SELFTEST: failed.length === 0 ? "PASS" : "FAIL",
  failed,
}) + "\n");
if (failed.length) process.exit(1);
