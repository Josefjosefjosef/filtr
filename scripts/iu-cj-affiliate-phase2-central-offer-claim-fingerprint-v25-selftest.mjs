#!/usr/bin/env node
import { nextClaimSequence } from "./iu-cj-affiliate-phase2-central-offer-claim-fingerprint-v25.mjs";

const prior = {
  meta: { claimSequence: 3, contentFingerprint: "aaa", evidenceFingerprint: "bbb" },
};

function check(name, actual, expectSeq, expectMaterial) {
  if (actual.claimSequence !== expectSeq || actual.materialChange !== expectMaterial) {
    throw new Error(name + " " + JSON.stringify(actual));
  }
}

check("omitted_allow_not_material", nextClaimSequence(prior, "ccc", "ddd", true, undefined), 3, false);
check("null_allow_not_material", nextClaimSequence(prior, "ccc", "ddd", true, null), 3, false);
check("false_allow_not_material", nextClaimSequence(prior, "ccc", "ddd", true, false), 3, false);
check("explicit_allow_advances", nextClaimSequence(prior, "ccc", "ddd", true, true), 4, true);
check("explicit_allow_without_change", nextClaimSequence(prior, "aaa", "bbb", false, true), 3, false);

process.stdout.write(JSON.stringify({ IU_CJ_CLAIM_SEQUENCE_ALLOW_SELFTEST: "PASS", scenarios: 5 }) + "\n");
