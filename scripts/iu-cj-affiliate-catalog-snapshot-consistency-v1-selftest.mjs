import assert from "node:assert/strict";
import { classifyCatalogSnapshot } from "./iu-cj-affiliate-catalog-snapshot-consistency-v1.mjs";

const current = classifyCatalogSnapshot({
  bytes: 20342557,
  etag: 'W/"6b12727d-136671d"',
  contentLength: 2792525,
  gitBlobSha: "715573f30dcb53029a781758dfcdbad82b0af91a",
  localGitBlobSha: "715573f30dcb53029a781758dfcdbad82b0af91a",
});
assert.equal(current.sizeSuffixMatches, true);
assert.equal(current.transferIsBody, false);
assert.equal(current.contentMatch, true);
assert.equal(current.etagIsBodyHash, false);
assert.equal(current.consistent, true);

const suffixOnly = classifyCatalogSnapshot({
  bytes: 20342557,
  etag: 'W/"6b12727d-136671d"',
  contentLength: 2792525,
  gitBlobSha: "715573f30dcb53029a781758dfcdbad82b0af91a",
  localGitBlobSha: "0000000000000000000000000000000000000000",
});
assert.equal(suffixOnly.sizeSuffixMatches, true);
assert.equal(suffixOnly.consistent, false);

const transferAsBody = classifyCatalogSnapshot({
  bytes: 2792525,
  etag: 'W/"6b12727d-136671d"',
  contentLength: 2792525,
  gitBlobSha: "715573f30dcb53029a781758dfcdbad82b0af91a",
  localGitBlobSha: "715573f30dcb53029a781758dfcdbad82b0af91a",
});
assert.equal(transferAsBody.sizeSuffixMatches, false);
assert.equal(transferAsBody.transferIsBody, true);
assert.equal(transferAsBody.consistent, false);

process.stdout.write("IU_CJ_CATALOG_SNAPSHOT_CONSISTENCY_SELFTEST OK\n");
