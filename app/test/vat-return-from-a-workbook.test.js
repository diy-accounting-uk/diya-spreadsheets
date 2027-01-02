// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// vat-return-from-a-workbook.test.js — the VAT return of a book that is saved
// as a package and read back. A package has no cell for a tax code, so the
// return says what the boxes can lack. Each figure is worked out by hand, at
// 20%: a sale of 12,000 with VAT is 2,000 in box 1, and materials of 2,400
// with VAT are 400 in box 4.

import { describe, expect, it } from "vitest";
import { deriveVatReturn } from "../lib/derivations/index.js";
import { readBookSource } from "../lib/diya-gl-interchange.js";
import { buildNewBook } from "../lib/diya-gl-new-book.js";
import { savePackageZip } from "../lib/product-workbook.js";
import { PRODUCTS } from "../lib/products.js";

const YEAR_END = { se: "2026-04-05", ltd: "2026-03-31" };
const PERIOD = { periodEnd: "2025-06-30" };

const lineOf = (entryNumber, sourceJournalID, accountMainID, amount, taxCode, more) => ({
  entryNumber,
  sourceJournalID,
  postingDate: "2025-05-12",
  accountMainID,
  amount,
  detailComment: `On ${entryNumber}`,
  documentReference: entryNumber,
  documentType: "invoice",
  taxCode,
  ...(taxCode !== "RC" && { taxRate: taxCode === "S" ? 0.2 : 0 }),
  ...more,
});
const SALE = lineOf("S-1", "sales", "sales-product-a", 12000, "S");
const MATERIALS = lineOf("P-1", "purchases", "stock-and-materials", 2400, "S");
const bill = (entryNumber, amount, more) => lineOf(entryNumber, "purchases", "subcontractors", amount, "RC", more);
const credit = (entryNumber, amount) => bill(entryNumber, amount, { documentType: "credit-note" });

function bookOf(product, entity = {}) {
  const book = buildNewBook({ product, businessName: "Example Builders", yearEnd: YEAR_END[product], vatRegistered: true });
  Object.assign(book.entityInformation, { "diya-gl:vatNumber": "123456789" }, entity);
  return book;
}

async function readBack(book, lines) {
  const { zip, filename, codeLost = [] } = await savePackageZip(book, lines);
  const read = await readBookSource(zip, filename, { products: PRODUCTS });
  return { ...read, codeLost };
}

const returnFromPackage = async (product, lines) => {
  const read = await readBack(bookOf(product), lines);
  return deriveVatReturn(read.book, read.lines, PERIOD);
};

describe.each(["se", "ltd"])("the VAT return of a %s package with construction purchases that have no VAT", (product) => {
  it("names the bill of a sub-contractor who is paid gross", async () => {
    const own = await deriveVatReturn(bookOf(product), [SALE, MATERIALS, bill("P-2", 3000)], PERIOD);
    expect([own.boxes.box1, own.boxes.box4, own.boxes.box7]).toEqual([2600, 1000, 5000]);
    expect(own).not.toHaveProperty("reverseChargeUnsaid");

    const answer = await returnFromPackage(product, [SALE, MATERIALS, bill("P-2", 3000)]);
    expect([answer.boxes.box1, answer.boxes.box4, answer.boxes.box7]).toEqual([2000, 400, 5000]);
    expect(answer.workbookDifference).toContain("1 construction purchase has no VAT");
    expect(answer.workbookDifference).toContain("£600.00");
  }, 60000);

  it("gives the VAT that box 1 and box 4 each lack, and the purchases", async () => {
    const { reverseChargeUnsaid } = await returnFromPackage(product, [SALE, bill("P-2", 3000), bill("P-3", 1000), credit("P-4", 500)]);
    // 20% of 3,000 and 1,000 less 500.
    expect(reverseChargeUnsaid).toEqual({ entryNumbers: [expect.any(String), expect.any(String), expect.any(String)], vat: 700 });
  }, 60000);

  it("gives a figure below nil when a credit note is all that the quarter has, and says that the boxes are too high", async () => {
    const { reverseChargeUnsaid, workbookDifference } = await returnFromPackage(product, [SALE, credit("P-2", 500)]);
    expect(reverseChargeUnsaid).toEqual({ entryNumbers: [expect.any(String)], vat: -100 });
    expect(workbookDifference).toMatch(/too high/);
    expect(workbookDifference).toContain("£100.00");
    expect(workbookDifference).not.toContain("-100");
  }, 60000);

  it("says nothing when the credit note takes off the whole bill, and nothing of a quarter with no such purchase", async () => {
    for (const lines of [
      [SALE, bill("P-2", 500), credit("P-3", 500)],
      [SALE, MATERIALS],
    ]) {
      const answer = await returnFromPackage(product, lines);
      expect(answer).not.toHaveProperty("reverseChargeUnsaid");
      expect(answer.workbookDifference ?? "").not.toContain("reverse charge.");
    }
  }, 60000);

  it("says what to add to both boxes, or to take off, and gives no code to enter", async () => {
    const bills = (await returnFromPackage(product, [SALE, bill("P-2", 3000)])).workbookDifference;
    expect(bills).toContain("box 1 and box 4 are each £600.00 too low: add the VAT of that bill to both. Box 5 is the same.");
    const credits = (await returnFromPackage(product, [SALE, credit("P-2", 500)])).workbookDifference;
    expect(credits).toContain(
      "box 1 and box 4 are each £100.00 too high, because the credit notes are more than the bills: take it off both.",
    );
    for (const note of [bills, credits]) expect(note).not.toMatch(/tax code|RC/);
  }, 60000);
});

describe.each(["se", "ltd"])("the tax codes that a %s package does not hold", (product) => {
  const cost = product === "se" ? "general-admin" : "other-direct-costs";
  const boxesOf = async ({ book, lines }) => (await deriveVatReturn(book, lines, PERIOD)).boxes;

  it("are named when box 6 or box 7 of the package's own return is another figure for them", async () => {
    const lines = [
      SALE,
      MATERIALS,
      lineOf("P-2", "purchases", cost, 111, "OS"),
      lineOf("P-3", "purchases", cost, 222, "NA"),
      lineOf("P-4", "purchases", cost, 333, "Z"),
      lineOf("P-5", "purchases", cost, 444, "E"),
      lineOf("S-2", "sales", "sales-product-a", 555, "OS"),
      lineOf("S-3", "sales", "sales-product-a", 666, "NA"),
    ];
    const own = await boxesOf({ book: bookOf(product), lines });
    // Box 6: 10,000 and 555. Box 7: 2,000, 333 and 444.
    expect([own.box6, own.box7]).toEqual([10555, 2777]);

    const read = await readBack(bookOf(product), lines);
    const back = await boxesOf(read);
    expect([back.box6 - own.box6, back.box7 - own.box7]).toEqual([666, 111 + 222]);
    expect(read.codeLost.map(({ entryNumber, amount, reason }) => [entryNumber, amount, reason])).toEqual([
      ["P-2", 111, expect.stringMatching(/outside the scope of VAT.*box 7 takes its amount/)],
      ["P-3", 222, expect.stringMatching(/purchase that is no supply.*box 7 takes its amount/)],
      ["S-3", 666, expect.stringMatching(/sale that is no supply.*box 6 takes its amount/)],
    ]);
  }, 60000);

  it("are named for miles only where the package has no column for them", async () => {
    const miles = { documentType: "mileage-log", measurableQuantity: 100, measurableUnitOfMeasure: "miles" };
    const lines = [SALE, lineOf("P-2", "purchases", "motor-expenses", 45, "OS", miles)];
    const own = await boxesOf({ book: bookOf(product), lines });
    const read = await readBack(bookOf(product), lines);
    const isOther = (await boxesOf(read)).box7 !== own.box7;
    expect(isOther).toBe(product === "ltd");
    expect(read.codeLost.map(({ entryNumber }) => entryNumber)).toEqual(isOther ? ["P-2"] : []);
  }, 60000);

  it("are named on the Flat Rate Scheme for capital goods alone, the one purchase that fills a box", async () => {
    const onScheme = { "diya-gl:vatFlatRateScheme": true, "diya-gl:vatFlatRatePercent": 10 };
    const lines = [
      SALE,
      lineOf("P-2", "purchases", cost, 111, "OS"),
      lineOf("P-3", "purchases", "fixed-asset-purchases", 2500, "OS"),
      lineOf("S-2", "sales", "sales-product-a", 666, "NA"),
    ];
    const own = await boxesOf({ book: bookOf(product, onScheme), lines });
    const read = await readBack(bookOf(product, onScheme), lines);
    const back = await boxesOf(read);
    expect([own.box6, own.box7, back.box6, back.box7]).toEqual([12000, 0, 12000, 2500]);
    expect(read.codeLost.map(({ entryNumber }) => entryNumber)).toEqual(["P-3"]);
  }, 60000);

  it("are not named for a line that the package does not hold", async () => {
    const unplaced = lineOf("P-2", "purchases", "client-lunches", 50, "OS");
    const book = bookOf(product);
    book.accounts.purchases["client-lunches"] = { accountMainDescription: "Client lunches" };
    const { leftOut = [], codeLost = [] } = await savePackageZip(book, [SALE, unplaced]);
    expect([leftOut.map(({ entryNumber }) => entryNumber), codeLost]).toEqual([["P-2"], []]);
  }, 60000);
});
