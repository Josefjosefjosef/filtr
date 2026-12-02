#!/usr/bin/env node
import assert from "node:assert/strict";
import { shouldSkipDuplicate } from "./iu-cj-affiliate-phase2-email-ingest-lib.mjs";

const candidate = { ok: true, mailbox: "in", folder: "INBOX", uidvalidity: 1, uid: 9 };
const stored = { ok: true, mailbox: "in", folder: "INBOX", uidvalidity: 1, uid: 9 };

const explicit = shouldSkipDuplicate([stored], candidate);
assert.equal(explicit.skip, true);
assert.equal(explicit.reason, "same_mailbox_folder_uidvalidity_uid");

const missingOk = { ...stored };
delete missingOk.ok;
const omitted = shouldSkipDuplicate([missingOk], candidate);
assert.equal(omitted.skip, false);

const denied = shouldSkipDuplicate([{ ...stored, ok: false }], candidate);
assert.equal(denied.skip, false);

const candidateMissing = { ...candidate };
delete candidateMissing.ok;
const noCandidate = shouldSkipDuplicate([stored], candidateMissing);
assert.equal(noCandidate.skip, false);

console.log(JSON.stringify({ IU_CJ_DUPLICATE_SKIP_EXPLICIT_OK_SELFTEST: "PASS" }));
