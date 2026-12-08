import assert from "node:assert/strict";
import { applyRetainedOffers, retainPreviousOffers } from "./iu-cj-offer-retention-guard-v1.mjs";

const now = Date.parse("2026-12-04T06:15:44.259Z");
const valid = { advertiserId: "5154182", offerId: "1", validTo: "2026-12-09 22:59:00.0", publicationReady: true, targetedCountries: "CZ", freshnessStatus: "SOURCE_FRESH", sectionKey: "aff-fashion" };
const expired = { advertiserId: "5154182", offerId: "2", validTo: "2026-12-01 22:59:00.0", publicationReady: true, targetedCountries: "CZ", sectionKey: "aff-fashion" };
const kept = { advertiserId: "5154182", offerId: "3", validTo: "2026-12-20 22:59:00.0", publicationReady: true, targetedCountries: "CZ", sectionKey: "aff-fashion" };
const ended = { advertiserId: "1", offerId: "9", validTo: "2026-12-20 22:59:00.0", relationshipStatus: "ENDED", targetedCountries: "CZ", sectionKey: "aff-fashion" };
const foreign = { advertiserId: "2", offerId: "8", validTo: "2026-12-20 22:59:00.0", targetedCountries: "DE", sectionKey: "aff-fashion" };

function run(name, staging, previous, next) {
  return retainPreviousOffers({ previousOffers: previous, nextOffers: next, staging, nowMs: now });
}

const incomplete = run("incomplete", { apiOutage: false, linksFetchComplete: false }, [valid, expired, kept], [kept]);
assert.equal(incomplete.ledger.retained, 1);
assert.equal(incomplete.ledger.expired, 1);
assert.equal(incomplete.offers.find((offer) => offer.offerId === "1").freshnessStatus, "LKG_PENDING_REVERIFY");
assert.equal(incomplete.offers.find((offer) => offer.offerId === "1").validTo, valid.validTo);
assert.equal(incomplete.offers.some((offer) => offer.offerId === "2"), false);
const retainedOne = incomplete.offers.find((offer) => offer.offerId === "1");
assert.equal(retainedOne.nextCheckAt, "2026-12-04T12:15:44.259Z");
assert.equal(retainedOne.lastCheckedAt, "2026-12-04T06:15:44.259Z");
assert.equal(retainedOne.sourceUpdatedAt == null, true);

const partial = run("partial", { linksFetchComplete: false, links: [kept] }, [valid], [kept]);
assert.equal(partial.ledger.retained, 1);

const outage = run("outage", { apiOutage: true, linksFetchComplete: true }, [valid], []);
assert.equal(outage.ledger.retained, 1);
assert.equal(outage.offers[0].retentionReason, "API_OUTAGE");

const empty = run("empty", { linksFetchComplete: false, links: [] }, [valid], []);
assert.equal(empty.ledger.retained, 1);

const pagination = run("pagination", { linksFetchComplete: false, paginationError: true }, [valid], []);
assert.equal(pagination.ledger.retained, 1);

const complete = run("complete", { linksFetchComplete: true, apiOutage: false }, [valid], []);
assert.equal(complete.ledger.authoritativeRemoved, 1);
assert.equal(complete.ledger.retained, 0);

const endedFetch = run("ended", { linksFetchComplete: false }, [ended], []);
assert.equal(endedFetch.ledger.retained, 0);
assert.equal(endedFetch.ledger.authoritativeRemoved, 1);

const market = run("market", { linksFetchComplete: false }, [foreign], []);
assert.equal(market.ledger.retained, 0);
assert.equal(market.ledger.authoritativeRemoved, 1);

const currencyOnly = {
  advertiserId: "3",
  offerId: "7",
  validTo: "2026-12-20 22:59:00.0",
  targetedCountries: "CZK",
  sectionKey: "aff-fashion",
};
const currency = run("currency", { linksFetchComplete: false }, [currencyOnly], []);
assert.equal(currency.ledger.retained, 1);
assert.equal(currency.ledger.authoritativeRemoved, 0);

const languageOnly = {
  advertiserId: "4",
  offerId: "6",
  validTo: "2026-12-20 22:59:00.0",
  targetedCountries: "CS",
  sectionKey: "aff-fashion",
};
const language = run("language", { linksFetchComplete: false }, [languageOnly], []);
assert.equal(language.ledger.retained, 1);
assert.equal(language.ledger.authoritativeRemoved, 0);

const czechRepublic = {
  advertiserId: "5",
  offerId: "5",
  validTo: "2026-12-20 22:59:00.0",
  targetedCountries: "CZECH REPUBLIC",
  sectionKey: "aff-fashion",
};
const czechName = run("czech_republic", { linksFetchComplete: false }, [czechRepublic], []);
assert.equal(czechName.ledger.retained, 1);
assert.equal(czechName.ledger.authoritativeRemoved, 0);

const deWithCurrency = {
  advertiserId: "6",
  offerId: "4",
  validTo: "2026-12-20 22:59:00.0",
  targetedCountries: "DE, EUR",
  sectionKey: "aff-fashion",
};
const deCurrency = run("de_currency", { linksFetchComplete: false }, [deWithCurrency], []);
assert.equal(deCurrency.ledger.retained, 0);
assert.equal(deCurrency.ledger.authoritativeRemoved, 1);

const duplicate = run("duplicate", { linksFetchComplete: false }, [valid, { ...valid }], []);
assert.equal(duplicate.ledger.retained, 1);
assert.equal(duplicate.ledger.previous + duplicate.ledger.added - duplicate.ledger.expired - duplicate.ledger.authoritativeRemoved, duplicate.ledger.current);

const restored = run("restored", { linksFetchComplete: true }, [valid], [valid]);
assert.equal(restored.ledger.retained, 0);
assert.equal(restored.offers.filter((offer) => offer.offerId === "1").length, 1);

const previousDoc = { sections: [{ sectionKey: "aff-fashion", coupons: [valid, expired], actions: [{ ...valid, offerId: "11", kind: "action" }, { ...valid, offerId: "11", kind: "action", sectionKey: "aff-beauty" }] }] };
const nextDoc = { sections: [{ sectionKey: "aff-fashion", products: [{ id: "p" }], coupons: [], actions: [] }] };
const applied = applyRetainedOffers(nextDoc, previousDoc, { linksFetchComplete: false }, now);
assert.equal(applied.doc.sections[0].products.length, 1);
assert.equal(applied.doc.sections[0].coupons.length, 1);
assert.equal(applied.doc.sections[0].coupons[0].publicationReady, false);
assert.equal(applied.doc.sections[0].actions.length, 1);
assert.equal(applied.doc.sections.find((section) => section.sectionKey === "aff-beauty").actions.length, 1);
assert.equal(applied.ledger.expired, 1);

process.stdout.write("IU_CJ_OFFER_RETENTION_GUARD_SELFTEST OK\n");
