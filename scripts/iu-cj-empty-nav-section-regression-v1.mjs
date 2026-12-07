import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const catalog = fs.readFileSync(path.join(root, "assets", "iu-affiliate-catalog.js"), "utf8");
const keys = [
  "aff-letenky-letecka-doprava",
  "aff-cestovni-pojisteni",
  "aff-finance",
  "aff-energie-uspor",
  "aff-tv-streamovani",
  "aff-realitni-kancelare",
  "aff-reality-nemovitosti"
];

for (const key of keys) {
  if (!catalog.includes('id: "' + key + '"')) {
    throw new Error("NAV_SECTION_MISSING " + key);
  }
}

process.stdout.write("IU_CJ_EMPTY_NAV_SECTION_REGRESSION PASS\n");
