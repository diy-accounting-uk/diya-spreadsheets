// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// older-packages.test.js — a package made before the template gained a sheet,
// a heading or a column reads as the same lines and the same book as today's
// package, and a month tab or a heading that a person changed is still refused
// by name.

import { describe, it, expect, beforeAll } from "vitest";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { savePackageZip } from "../lib/product-workbook.js";
import { readBookSource } from "../lib/diya-gl-interchange.js";
import { loadDiyaGlData } from "../lib/diya-gl-loader.js";
import { PRODUCTS } from "../lib/products.js";
import { OLDER_COMPANY, OLDER_SELF_EMPLOYED, OLDER_TAXI, rewrittenPackage, withCell } from "./helpers/older-packages.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TIMEOUT = 60000;

const PACKAGES = [
  {
    name: "Company",
    fixture: ["precision-code-ltd", "full"],
    older: OLDER_COMPANY,
    renamedTab: { "Purchases.xlsx": { renamed: { Jul: "July" } } },
    refusal: /the sheet "Jul" is not in Purchases\.xlsx/,
  },
  {
    name: "Self Employed",
    fixture: ["brickwork-pro", "se-vat"],
    older: OLDER_SELF_EMPLOYED,
    renamedTab: { "Sales.xlsx": { renamed: { Jul: "July" } } },
    refusal: /the sheet "Jul" is not in Sales\.xlsx/,
  },
  {
    name: "Taxi Driver",
    fixture: ["basic-taxi-driver", "taxi"],
    older: OLDER_TAXI,
    renamedTab: { "*": { renamed: { SalesJul: "SalesJuly" } } },
    refusal: /the sheet "SalesJul" is not in it/,
  },
];

describe.each(PACKAGES)("an older $name package", ({ fixture, older, renamedTab, refusal }) => {
  let zip;
  let filename;
  let olderZip;
  const read = (bytes) => readBookSource(bytes, filename, { products: PRODUCTS });

  beforeAll(async () => {
    const { book, lines } = loadDiyaGlData(resolve(ROOT, "examples", ...fixture));
    ({ zip, filename } = await savePackageZip(book, lines));
    olderZip = await rewrittenPackage(zip, older);
  }, TIMEOUT);

  it(
    "gives the lines and the book of today's package",
    async () => {
      const [today, before] = await Promise.all([read(zip), read(olderZip)]);
      expect(today.lines.length).toBeGreaterThan(100);
      expect(before.lines).toEqual(today.lines);
      expect(before.book).toEqual(today.book);
    },
    TIMEOUT,
  );

  it(
    "is refused by name when a month tab is renamed",
    async () => {
      await expect(read(await rewrittenPackage(olderZip, renamedTab))).rejects.toThrow(refusal);
    },
    TIMEOUT,
  );
});

describe("a heading that the template has changed or added", () => {
  const { book, lines } = loadDiyaGlData(resolve(ROOT, "examples", "basic-taxi-driver", "taxi"));

  it(
    "is refused with each of its wordings when it says something else",
    async () => {
      const { zip, filename } = await savePackageZip(book, lines);
      const changed = await rewrittenPackage(zip, { "*": { sheets: { "Fixed Assets": withCell("A46", { text: "Vans" }) } } });
      await expect(readBookSource(changed, filename, { products: PRODUCTS })).rejects.toThrow(
        'cell A46 of the sheet "Fixed Assets" is not ours: expected header "Cars bought in the year" or "Vehicles under £12,000 bought after", found "Vans"',
      );
    },
    TIMEOUT,
  );
});

describe("the Self Employed allowance boxes that an older sheet worked out", () => {
  const { book, lines } = loadDiyaGlData(resolve(ROOT, "examples", "brickwork-pro", "se-vat"));
  const allowancesOf = ({ book: read }) => read.tax.selfEmployment?.allowances ?? {};

  it(
    "count when a person typed a figure or a sum there",
    async () => {
      const { zip, filename } = await savePackageZip(book, lines);
      const typed = await rewrittenPackage(zip, {
        "Financialaccounts.xlsx": {
          sheets: { "SE Full": (xml) => withCell("O139", { formula: "150+50", value: 200 })(withCell("D152", { value: 1620 })(xml)) },
        },
      });
      const read = await readBookSource(typed, filename, { products: PRODUCTS });
      expect(allowancesOf(read)).toMatchObject({ zeroEmissionsCarAllowance: 1620, electricChargePointAllowance: 200 });
    },
    TIMEOUT,
  );
});
