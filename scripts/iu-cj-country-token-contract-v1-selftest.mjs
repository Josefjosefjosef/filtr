import assert from "node:assert/strict";
import { classifyCountryToken, keepAuthoritativeCountry, COUNTRY_FIELD } from "./iu-cj-country-token-contract-v1.mjs";

const placeholder = classifyCountryToken("NA", COUNTRY_FIELD.DOCUMENTED_PLACEHOLDER);
assert.equal(placeholder.country, null);
assert.equal(placeholder.reason, "AMBIGUOUS_TOKEN_NA");
assert.equal(placeholder.storesNamibia, false);

const iso = classifyCountryToken("na", COUNTRY_FIELD.AUTHORITATIVE_ISO);
assert.equal(iso.country, "NA");
assert.equal(iso.reason, "ISO_3166_NA");
assert.equal(iso.storesNamibia, true);

const undetermined = classifyCountryToken("NA", COUNTRY_FIELD.UNDETERMINED);
assert.equal(undetermined.country, null);
assert.equal(undetermined.reason, "AMBIGUOUS_TOKEN_NA");
assert.equal(undetermined.storesNamibia, false);

const missingContract = classifyCountryToken("NA");
assert.equal(missingContract.country, null);
assert.equal(missingContract.reason, "AMBIGUOUS_TOKEN_NA");
assert.equal(missingContract.storesNamibia, false);

for (const contract of Object.values(COUNTRY_FIELD)) {
  const germany = classifyCountryToken("DE", contract);
  assert.equal(germany.country, "DE");
  assert.equal(germany.reason, "ISO_3166_ALPHA2");
  assert.equal(germany.storesNamibia, false);
  const euro = classifyCountryToken("EUR", contract);
  assert.equal(euro.country, null);
  assert.equal(euro.reason, "CURRENCY_NOT_COUNTRY");
  const czechLanguage = classifyCountryToken("CS", contract);
  assert.equal(czechLanguage.country, null);
  assert.equal(czechLanguage.reason, "NOT_AN_ISO_COUNTRY");
}

for (const raw of ["", null, "N/A", "unknown"]) {
  const empty = classifyCountryToken(raw, COUNTRY_FIELD.AUTHORITATIVE_ISO);
  assert.equal(empty.country, null);
  assert.equal(empty.reason, "EMPTY_OR_UNKNOWN");
  assert.equal(empty.storesNamibia, false);
}

const kept = keepAuthoritativeCountry(
  classifyCountryToken("DE", COUNTRY_FIELD.AUTHORITATIVE_ISO),
  classifyCountryToken("NA", COUNTRY_FIELD.DOCUMENTED_PLACEHOLDER)
);
assert.equal(kept.country, "DE");
assert.equal(kept.reason, "ISO_3166_ALPHA2");

const keptNamibia = keepAuthoritativeCountry(
  classifyCountryToken("NA", COUNTRY_FIELD.AUTHORITATIVE_ISO),
  classifyCountryToken(null, COUNTRY_FIELD.UNDETERMINED)
);
assert.equal(keptNamibia.country, "NA");
assert.equal(keptNamibia.storesNamibia, true);

const replaced = keepAuthoritativeCountry(
  classifyCountryToken("NA", COUNTRY_FIELD.DOCUMENTED_PLACEHOLDER),
  classifyCountryToken("DE", COUNTRY_FIELD.AUTHORITATIVE_ISO)
);
assert.equal(replaced.country, "DE");

process.stdout.write("IU_CJ_COUNTRY_TOKEN_CONTRACT_V1_SELFTEST PASS\n");
