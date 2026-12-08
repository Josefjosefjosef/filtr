export function offerInstant(raw) {
  const text = String(raw || "").trim().replace(/\.0$/, "").replace(" ", "T");
  if (!text) return null;
  const normalized = /Z$/i.test(text) || /[+-]\d{2}:?\d{2}$/.test(text) ? text : text + "Z";
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

export function offerIdentity(offer) {
  return String(offer.advertiserId || "") + "|" + String(offer.offerId || "");
}

function placementKey(offer) {
  return offerIdentity(offer) + "|" + String(offer.sectionKey || "");
}

const NON_MARKET_TOKENS = new Set([
  "NULL",
  "UNDEFINED",
  "NONE",
  "N/A",
  "NA",
  "UNKNOWN",
  "-",
  "CS",
  "EN",
  "EL",
  "CZK",
  "EUR",
  "USD",
  "GBP",
  "PLN",
  "HUF",
  "RON",
  "BGN",
  "CHF",
  "DKK",
  "SEK",
  "RSD",
  "NOK",
]);

const CZ_OR_WORLDWIDE = new Set([
  "CZ",
  "CZE",
  "CZECH",
  "CZECHIA",
  "CZECH REPUBLIC",
  "ALL",
  "EU",
  "EUROPE",
  "WW",
  "WORLDWIDE",
  "INT",
  "INTERNATIONAL",
]);

function marketExplicitlyExcludesCz(value) {
  if (value == null || String(value).trim() === "") return false;
  // A currency, a language code, or a placeholder is not an explicit market exclusion.
  const parts = String(value)
    .split(/[,;/|]+/)
    .map((part) => part.trim().toUpperCase())
    .filter(Boolean)
    .filter((part) => !NON_MARKET_TOKENS.has(part));
  if (!parts.length) return false;
  if (parts.some((part) => CZ_OR_WORLDWIDE.has(part))) return false;
  return true;
}

function partnerEnded(offer) {
  return offer.relationshipStatus === "ENDED" || offer.partnerEnded === true;
}

export function retainPreviousOffers({ previousOffers, nextOffers, staging, nowMs }) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const next = Array.isArray(nextOffers) ? nextOffers : [];
  const previous = [];
  const seenPlacement = new Set();
  for (const offer of Array.isArray(previousOffers) ? previousOffers : []) {
    const key = placementKey(offer);
    if (seenPlacement.has(key)) continue;
    seenPlacement.add(key);
    previous.push(offer);
  }
  const nextIds = new Set(next.map(offerIdentity));
  const previousIds = new Set(previous.map(offerIdentity));
  const retained = [];
  const expired = [];
  const authoritativeRemoved = [];
  const fetchComplete = staging && staging.linksFetchComplete === true && staging.apiOutage !== true;
  for (const offer of previous) {
    if (nextIds.has(offerIdentity(offer))) continue;
    const end = offerInstant(offer.validTo);
    if (end != null && end < now) {
      expired.push(offer);
      continue;
    }
    if (partnerEnded(offer) || marketExplicitlyExcludesCz(offer.targetedCountries)) {
      authoritativeRemoved.push(offer);
      continue;
    }
    if (fetchComplete) {
      authoritativeRemoved.push(offer);
      continue;
    }
    const checkedAt =
      offer.lastCheckedAt ||
      offer.fetchedAt ||
      offer.offerLoadedAt ||
      offer.sourceBatchFetchedAt ||
      new Date(now).toISOString();
    const existingNext = offer.nextCheckAt ? Date.parse(String(offer.nextCheckAt)) : NaN;
    const nextCheckAt = Number.isFinite(existingNext)
      ? String(offer.nextCheckAt)
      : new Date(Date.parse(String(checkedAt)) + 6 * 60 * 60 * 1000).toISOString();
    retained.push({
      ...offer,
      publicationReady: false,
      hideAsCurrent: true,
      retention: "LKG_PENDING_REVERIFY",
      retentionReason: staging && staging.apiOutage === true ? "API_OUTAGE" : "FETCH_NOT_PROVEN_COMPLETE",
      freshnessStatus: "LKG_PENDING_REVERIFY",
      lastCheckedAt: checkedAt,
      fetchedAt: offer.fetchedAt || checkedAt,
      nextCheckAt,
      // Sync observation clock only — never invent sourceUpdatedAt.
      sourceUpdatedAt: offer.sourceUpdatedAt || null,
    });
  }
  const added = next.filter((offer) => !previousIds.has(offerIdentity(offer))).length;
  const current = next.concat(retained);
  return {
    offers: current,
    retained,
    ledger: {
      previous: previous.length,
      added,
      expired: expired.length,
      authoritativeRemoved: authoritativeRemoved.length,
      retained: retained.length,
      current: current.length,
    },
  };
}

export function applyRetainedOffers(doc, previousDoc, staging, nowMs) {
  if (!doc || !previousDoc) return { doc, ledger: null };
  const previousOffers = [];
  for (const section of previousDoc.sections || []) {
    for (const coupon of section.coupons || []) {
      previousOffers.push({ ...coupon, kind: coupon.kind || "coupon", sectionKey: coupon.sectionKey || section.sectionKey });
    }
    for (const action of section.actions || []) {
      previousOffers.push({ ...action, kind: action.kind || "action", sectionKey: action.sectionKey || section.sectionKey });
    }
  }
  const nextOffers = [];
  for (const section of doc.sections || []) {
    for (const coupon of section.coupons || []) {
      nextOffers.push({ ...coupon, kind: coupon.kind || "coupon", sectionKey: section.sectionKey });
    }
    for (const action of section.actions || []) {
      nextOffers.push({ ...action, kind: action.kind || "action", sectionKey: section.sectionKey });
    }
  }
  const result = retainPreviousOffers({ previousOffers, nextOffers, staging, nowMs });
  for (const offer of result.retained) {
    let section = (doc.sections || []).find((item) => item.sectionKey === offer.sectionKey);
    if (!section) {
      section = { sectionKey: offer.sectionKey, products: [], coupons: [], actions: [] };
      doc.sections = doc.sections || [];
      doc.sections.push(section);
    }
    const listName = offer.kind === "coupon" ? "coupons" : "actions";
    section[listName] = section[listName] || [];
    if (section[listName].some((item) => offerIdentity(item) === offerIdentity(offer))) continue;
    section[listName].push(offer);
  }
  return { doc, ledger: result.ledger };
}
