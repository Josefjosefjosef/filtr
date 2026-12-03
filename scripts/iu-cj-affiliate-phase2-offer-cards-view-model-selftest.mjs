#!/usr/bin/env node
import { productCardFromPipeline } from "./iu-cj-affiliate-phase2-offer-cards-view-model.mjs";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const gates = { publicationGatesTextOnly: { publicationReady: false, blockers: [] }, productEval: {} };
const withVariant = productCardFromPipeline(
  gates,
  { productId: "same", productVariant: "v", title: "A", price: 10, currency: "CZK" },
  "Shop",
);
const plain = productCardFromPipeline(gates, { productId: "same", title: "A" }, "Shop");
assert(withVariant.productVariant === "v", "variant stays on the card");
assert(withVariant.productId === "same", "product id stays");
assert(withVariant.publicationReady === false, "gate still controls publication");
assert(plain.productVariant == null, "missing variant stays absent");
assert(plain.productId === "same", "plain product id stays");

const unnamed = productCardFromPipeline(
  { publicationGatesTextOnly: { publicationReady: false, imageLicenseOk: true, blockers: [] }, productEval: {} },
  { productId: "9", imageUrl: "http://cdn.example/p.jpg" },
  "Shop",
);
assert(unnamed.title == null, "missing title stays null");
assert(!String(unnamed.title || "").includes("Produkt"), "card does not invent a product title");
assert(unnamed.imageUrl == null, "http image stays off the card");
const httpsImage = productCardFromPipeline(
  { publicationGatesTextOnly: { publicationReady: false, imageLicenseOk: true, blockers: [] }, productEval: {} },
  { productId: "9", title: "Named", imageUrl: "https://cdn.example/p.jpg" },
  "Shop",
);
assert(httpsImage.title === "Named", "explicit title stays");
assert(httpsImage.imageUrl === "https://cdn.example/p.jpg", "licensed https image stays");

console.log(JSON.stringify({ IU_CJ_OFFER_CARD_VIEW_MODEL_SELFTEST: "PASS" }));
