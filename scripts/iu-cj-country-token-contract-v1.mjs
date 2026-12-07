/**
 * One contract for the token NA.
 * Namibia is ISO 3166-1 alpha-2 NA. Some source fields also use NA as a placeholder.
 * A documented placeholder must not be stored as Namibia.
 * An authoritative ISO field must keep NA.
 * An undetermined field must not be stored as Namibia and must keep an explicit reason.
 * An unknown result must not replace a previously authoritative country.
 */

export const COUNTRY_FIELD = Object.freeze({
  DOCUMENTED_PLACEHOLDER: "DOCUMENTED_PLACEHOLDER",
  AUTHORITATIVE_ISO: "AUTHORITATIVE_ISO",
  UNDETERMINED: "UNDETERMINED",
});

const LANGUAGE_NOT_COUNTRY = new Set(["CS", "EN", "EL"]);
const CURRENCY_NOT_COUNTRY = new Set([
  "CZK", "EUR", "USD", "GBP", "PLN", "HUF", "RON", "BGN", "CHF", "DKK", "SEK", "RSD",
]);
const EMPTY_TOKENS = new Set(["", "N/A", "NULL", "NONE", "UNKNOWN", "UNDEFINED"]);
const AUTHORITATIVE_REASONS = new Set(["ISO_3166_ALPHA2", "ISO_3166_NA"]);

export function classifyCountryToken(raw, fieldContract) {
  const contract = Object.prototype.hasOwnProperty.call(COUNTRY_FIELD, fieldContract)
    ? fieldContract
    : COUNTRY_FIELD.UNDETERMINED;
  const text = String(raw ?? "").trim().toUpperCase();
  if (!text || EMPTY_TOKENS.has(text)) {
    return { country: null, reason: "EMPTY_OR_UNKNOWN", storesNamibia: false, fieldContract: contract };
  }
  if (CURRENCY_NOT_COUNTRY.has(text)) {
    return { country: null, reason: "CURRENCY_NOT_COUNTRY", storesNamibia: false, fieldContract: contract };
  }
  if (!/^[A-Z]{2}$/.test(text) || LANGUAGE_NOT_COUNTRY.has(text)) {
    return { country: null, reason: "NOT_AN_ISO_COUNTRY", storesNamibia: false, fieldContract: contract };
  }
  if (text === "NA") {
    if (contract === COUNTRY_FIELD.AUTHORITATIVE_ISO) {
      return { country: "NA", reason: "ISO_3166_NA", storesNamibia: true, fieldContract: contract };
    }
    return { country: null, reason: "AMBIGUOUS_TOKEN_NA", storesNamibia: false, fieldContract: contract };
  }
  return { country: text, reason: "ISO_3166_ALPHA2", storesNamibia: false, fieldContract: contract };
}

export function keepAuthoritativeCountry(previous, incoming) {
  if (incoming && incoming.country) return incoming;
  if (previous && previous.country && AUTHORITATIVE_REASONS.has(previous.reason)) return previous;
  return incoming;
}
