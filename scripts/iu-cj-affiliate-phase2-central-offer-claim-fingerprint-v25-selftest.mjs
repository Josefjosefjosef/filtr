#!/usr/bin/env node
import assert from "node:assert/strict";
import { nextClaimSequence } from "./iu-cj-affiliate-phase2-central-offer-claim-fingerprint-v25.mjs";

const prior = {
  meta: { claimSequence: 3, contentFingerprint: "a", evidenceFingerprint: "b" },
};

const omitted = nextClaimSequence(prior, "c", "d", true);
assert.equal(omitted.materialChange, false);
assert.equal(omitted.claimSequence, 3);

const explicitFalse = nextClaimSequence(prior, "c", "d", true, false);
assert.equal(explicitFalse.materialChange, false);
assert.equal(explicitFalse.claimSequence, 3);

const explicitTrue = nextClaimSequence(prior, "c", "d", false, true);
assert.equal(explicitTrue.materialChange, true);
assert.equal(explicitTrue.claimSequence, 4);

const unchanged = nextClaimSequence(prior, "a", "b", false, true);
assert.equal(unchanged.materialChange, false);
assert.equal(unchanged.claimSequence, 3);

console.log(JSON.stringify({ IU_CJ_CLAIM_REVISION_EXPLICIT_SELFTEST: "PASS" }));
