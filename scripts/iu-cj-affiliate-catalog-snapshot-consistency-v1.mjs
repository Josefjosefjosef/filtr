/**
 * Catalog snapshot consistency.
 * An ETag size suffix can match the uncompressed byte length and still not be a body hash.
 * Content-Length on a compressed response is the transfer size.
 */
export function classifyCatalogSnapshot(input = {}) {
  const bytes = Number(input.bytes);
  const etag = String(input.etag || "");
  const suffixMatch = etag.match(/-([0-9a-fA-F]+)\s*"?\s*$/);
  const suffixBytes = suffixMatch ? Number.parseInt(suffixMatch[1], 16) : NaN;
  const sizeSuffixMatches = Number.isFinite(bytes) && suffixBytes === bytes;
  const transferLength = Number(input.contentLength);
  const transferIsBody = Number.isFinite(transferLength) && transferLength === bytes;
  const gitBlobSha = String(input.gitBlobSha || "");
  const localGitBlobSha = String(input.localGitBlobSha || "");
  const contentMatch = gitBlobSha !== "" && gitBlobSha === localGitBlobSha;
  return {
    sizeSuffixMatches,
    transferIsBody,
    contentMatch,
    etagIsBodyHash: false,
    consistent: sizeSuffixMatches && contentMatch,
  };
}
