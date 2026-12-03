import assert from "node:assert/strict";
import { reconcileSectionKeysToPlacedRows } from "./iu-cj-affiliate-phase3z-publication-lkg-v51-8.mjs";

const dropped = reconcileSectionKeysToPlacedRows({
  sections: [
    {
      sectionKey: "aff-jidlo",
      products: [
        {
          advertiserId: "5744714",
          productId: "239",
          sectionKey: "aff-jidlo",
          sectionKeys: ["aff-zdravi-doplnky", "aff-jidlo"],
          publicationReady: true,
        },
      ],
    },
  ],
});
assert.deepEqual(dropped.sections[0].products[0].sectionKeys, ["aff-jidlo"]);
assert.equal(dropped.sections[0].products.length, 1);

const kept = reconcileSectionKeysToPlacedRows({
  sections: [
    {
      sectionKey: "aff-zdravi-doplnky",
      products: [
        {
          advertiserId: "1",
          productId: "2",
          productVariant: "a",
          sectionKey: "aff-zdravi-doplnky",
          sectionKeys: ["aff-zdravi-doplnky", "aff-jidlo"],
        },
      ],
    },
    {
      sectionKey: "aff-jidlo",
      products: [
        {
          advertiserId: "1",
          productId: "2",
          productVariant: "a",
          sectionKey: "aff-jidlo",
          sectionKeys: ["aff-zdravi-doplnky", "aff-jidlo"],
        },
      ],
    },
  ],
});
assert.deepEqual(kept.sections[0].products[0].sectionKeys, ["aff-zdravi-doplnky", "aff-jidlo"]);
assert.deepEqual(kept.sections[1].products[0].sectionKeys, ["aff-jidlo", "aff-zdravi-doplnky"]);

const coupon = reconcileSectionKeysToPlacedRows({
  sections: [
    {
      sectionKey: "aff-pojisteni",
      coupons: [
        {
          advertiserId: "9",
          offerId: "c1",
          sectionKey: "aff-pojisteni",
          sectionKeys: ["aff-finance", "aff-pojisteni"],
        },
      ],
    },
  ],
});
assert.deepEqual(coupon.sections[0].coupons[0].sectionKeys, ["aff-pojisteni"]);

process.stdout.write("PASS\n");
