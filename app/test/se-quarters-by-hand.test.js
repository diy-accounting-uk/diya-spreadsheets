// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// se-quarters-by-hand.test.js — the quarterly updates of made-up Self Employed
// books, each quarter worked out by hand, in standard and calendar quarters.

import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { parse } from "smol-toml";
import { buildNewBook } from "../lib/diya-gl-new-book.js";
import { deriveItsaAnnualSubmission, deriveItsaQuarterlyUpdate } from "../lib/derivations/itsa.js";
import { runBookChecks } from "../lib/book-checks.js";
import { extractTaxDataFromBook } from "../lib/diya-gl-loader.js";
import { settledQuarters } from "../lib/calculators/se-derivations.js";
import { pageOf } from "./helpers/recalculated-book.js";

const DATA_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..", "data");
const WAGES = "wagesAndStaffCosts";
const DEPRECIATION = "depreciation";
const BOTH_KINDS = ["standard", "calendar"];
const MIDDLES = ["2025-05-15", "2025-08-15", "2025-11-15", "2026-02-15"];
const EMPLOYEES = [
  {
    employeeID: "E1",
    name: "Example",
    grossPay: 1000,
    payFrequency: "monthly",
    taxCode: "1257L",
    niCategory: "A",
    startDate: "2022-04-06",
  },
];

const SALE = ["sales", "2025-05-15", "sales-product-a", 50000];
const paid = (date, more) => [
  "payroll",
  date,
  "wages-and-salaries",
  1000,
  { "diya-gl:grossPay": 1000, "diya-gl:employerNI": 80, "diya-gl:netPay": 1000, ...more },
];

const buy = (date, assetID, cost, more) => [
  "purchases",
  date,
  "fixed-asset-purchases",
  cost,
  { ...(assetID && { "diya-gl:assetID": assetID }), ...more },
];
const sell = (date, assetID, price) => ["sales", date, "fixed-asset-sales", price, assetID ? { "diya-gl:assetID": assetID } : {}];
const plant = (acquiredDate) => ({ assetID: "P", class: "plantMachinery", description: "Plant", cost: 4000, acquiredDate });

const held = (assetID) => ({
  assetID,
  class: "plantMachinery",
  description: `Held ${assetID}`,
  cost: 4000,
  accumulatedDepreciation: 800,
  taxWrittenDownValue: 1000,
  acquiredDate: "2022-05-01",
});

function bookOf(rows, { start, end = "2026-04-05", rates = "se-2025-2026", ...facts } = {}) {
  const taxData = parse(readFileSync(resolve(DATA_DIR, `${rates}.toml`), "utf8"));
  const book = buildNewBook({ product: "se", businessName: "Example Trader", yearEnd: end, vatRegistered: false }, taxData);
  if (start) book.documentInfo.periodCoveredStart = start;
  Object.assign(book, facts);
  const lines = rows.map(([sourceJournalID, postingDate, accountMainID, amount, more], index) => ({
    entryNumber: `E-${index + 1}`,
    sourceJournalID,
    postingDate,
    accountMainID,
    amount,
    documentType: "invoice",
    detailComment: "Example",
    taxCode: "NA",
    taxRate: 0,
    ...more,
  }));
  return { book, lines };
}

/** The expense in each quarter, with a running total taken back to its own quarters. */
async function quartersOf({ book, lines }, field, quarterlyPeriodType, taxYear) {
  const { periods, shape } = await deriveItsaQuarterlyUpdate(book, lines, { quarterlyPeriodType, taxYear });
  const figures = periods.map(({ periodExpenses }) => periodExpenses[field]);
  if (shape !== "cumulative-period-summary") return figures;
  return figures.map((figure, index) => Math.round((figure - (figures[index - 1] ?? 0)) * 100) / 100);
}

const codesLeftOut = async ({ book, lines }) => {
  const { periods } = await deriveItsaQuarterlyUpdate(book, lines);
  return periods.map(({ leftOut }) => (leftOut ?? []).map(({ entryNumber, code }) => [entryNumber, code]));
};

const expectQuarters = (quarters, byHand) => {
  expect(quarters).toHaveLength(byHand.length);
  quarters.forEach((figure, index) => expect(Math.abs(figure - byHand[index]), `quarter ${index + 1}: ${quarters}`).toBeLessThan(0.011));
};

describe("the wages of each quarter", () => {
  it.each(BOTH_KINDS)("have the employer's pension of their own paydays, in %s quarters", async (kind) => {
    const source = bookOf([SALE, ...MIDDLES.map((day) => paid(day, { "diya-gl:pensionEmployer": 30 }))], { employees: EMPLOYEES });
    expectQuarters(await quartersOf(source, WAGES, kind), [1110, 1110, 1110, 1110]);
  });

  it.each(BOTH_KINDS)("take off the statutory pay that HMRC gives back, in %s quarters", async (kind) => {
    const source = bookOf([SALE, paid("2025-05-15", { "diya-gl:statutoryMaternityPay": 500 }), paid("2025-08-15")], {
      employees: EMPLOYEES,
    });
    expectQuarters(await quartersOf(source, WAGES, kind), [620, 1080, 0, 0]);
  });

  it("keep statutory sick pay, which HMRC does not give back", async () => {
    const source = bookOf([SALE, paid("2025-05-15", { "diya-gl:statutorySickPay": 500 })], { employees: EMPLOYEES });
    expectQuarters(await quartersOf(source, WAGES, "standard"), [1080, 0, 0, 0]);
  });
});

describe("an asset of the register whose purchase the figures do not count", () => {
  it.each([
    ["is bought after the last calendar quarter", "2026-04-05", {}, { standard: [0, 0, 0, 400], calendar: [0, 0, 0, 0] }],
    ["has a draft purchase", "2025-07-10", { postingStatus: "draft" }, { standard: [0, 0, 0, 0], calendar: [0, 0, 0, 0] }],
    ["is bought after the book's year", "2026-06-10", {}, { standard: [0, 0, 0, 0], calendar: [0, 0, 0, 0] }],
  ])("is not charged as one held all year when it %s", async (_, day, more, byHand) => {
    const source = bookOf([SALE, buy(day, "P", 4000, more)], { fixedAssets: [plant(day)] });
    for (const kind of BOTH_KINDS) expectQuarters(await quartersOf(source, DEPRECIATION, kind), byHand[kind]);
  });

  it("is in no figure of the year either, when its purchase is a draft", async () => {
    const source = bookOf([SALE, buy("2025-07-10", "P", 4000, { postingStatus: "draft" })], { fixedAssets: [plant("2025-07-10")] });
    const { cells } = await pageOf(source);
    expect(cells["Profit & Loss Account"].B34).toBe(0);
  });

  it.each([
    ["the day before the year", { acquiredDate: "2025-04-05" }],
    ["a day that the register does not give", {}],
  ])("leaves one acquired on %s as held all year", async (_, acquired) => {
    const held = { ...plant(), accumulatedDepreciation: 800, ...acquired };
    if (!held.acquiredDate) delete held.acquiredDate;
    const source = bookOf([SALE], { fixedAssets: [held] });
    for (const kind of BOTH_KINDS) expectQuarters(await quartersOf(source, DEPRECIATION, kind), [100, 100, 100, 100]);
  });
});

describe("the asset that a sale sells", () => {
  it.each(BOTH_KINDS)("is none of the book's when the sale names one that the book does not have, in %s quarters", async (kind) => {
    const source = bookOf([SALE, sell("2025-11-10", "ZZ", 3000)], { fixedAssets: [held("H")] });
    expectQuarters(await quartersOf(source, DEPRECIATION, kind), [100, 100, 100, 100]);
  });

  it("is named as unknown, from the quarter of the sale on and in the annual submission", async () => {
    const source = bookOf([SALE, sell("2025-11-10", "ZZ", 3000)], { fixedAssets: [held("H")] });
    const unknown = [["E-2", "unknownAsset"]];
    expect(await codesLeftOut(source)).toEqual([[], [], unknown, unknown]);
    const { leftOut } = await deriveItsaAnnualSubmission(source.book, source.lines);
    expect(leftOut).toEqual([expect.objectContaining({ entryNumber: "E-2", code: "unknownAsset", amount: 3000 })]);
  });

  it.each(BOTH_KINDS)("is the only one that it can be when the sale names none, in %s quarters", async (kind) => {
    const source = bookOf([SALE, buy("2025-07-10", "P", 4000), sell("2025-11-10", null, 3000)], { fixedAssets: [plant("2025-07-10")] });
    expectQuarters(await quartersOf(source, DEPRECIATION, kind), [0, 200, 800, 0]);
    expect(await codesLeftOut(source)).toEqual([[], [], [], []]);
  });

  it("is not one bought after the sale", async () => {
    const source = bookOf([SALE, sell("2025-05-20", null, 3000), buy("2025-11-10", "P", 4000)], {
      fixedAssets: [held("H"), plant("2025-11-10")],
    });
    expectQuarters(await quartersOf(source, DEPRECIATION, "standard"), [200, 0, 200, 200]);
  });

  it("is settled for one sale by what another takes", async () => {
    const source = bookOf([SALE, sell("2025-11-10", null, 3000), sell("2025-05-20", null, 2000), buy("2025-07-10", "P", 4000)], {
      fixedAssets: [held("H"), plant("2025-07-10")],
    });
    expectQuarters(await quartersOf(source, DEPRECIATION, "standard"), [400 + 800, 200, 200 + 600, 0]);
  });

  it("is the next one in order, and the sale stays in the figures, when more than one can be it", async () => {
    const source = bookOf([SALE, sell("2025-11-10", null, 3000)], { fixedAssets: [held("H"), held("J")] });
    // H has its 400 in three quarters, and goes at 200 above its 2,800. J has 100 in each.
    expectQuarters(await quartersOf(source, DEPRECIATION, "standard"), [233.33, 233.33, 233.33 - 200, 100]);
    expect(await codesLeftOut(source)).toEqual([[], [], [], []]);
    const schedule = (await pageOf(source)).inputs.writes["Fixedassets.xlsx"].Schedule;
    const sold = Object.keys(schedule).filter((cell) => /^V\d/.test(cell));
    expect(sold.map((cell) => [schedule[`C${cell.slice(1)}`], schedule[cell]])).toEqual([["Held H", 3000]]);
  });

  it("is paired in order when every asset is sold, the sales by their dates", async () => {
    const source = bookOf([SALE, sell("2025-11-10", null, 1000), sell("2025-08-10", null, 3000)], { fixedAssets: [held("H"), held("J")] });
    // H goes in August at a profit of 200, and J in November at a loss of 1,800.
    expectQuarters(await quartersOf(source, DEPRECIATION, "standard"), [200 + 133.33, 200 + 133.33 - 200, 133.33 + 1800, 0]);
    expect(await codesLeftOut(source)).toEqual([[], [], [], []]);
  });

  it("is named when the book has none left to sell", async () => {
    const source = bookOf([SALE, sell("2025-08-10", null, 3000), sell("2025-11-10", null, 50)], { fixedAssets: [held("H")] });
    const none = [["E-3", "noRow"]];
    expect(await codesLeftOut(source)).toEqual([[], [], none, none]);
  });

  it.each([
    ["the one asset that the book bought", [buy("2025-07-10", "P", 4000), sell("2025-11-10", null, 3000)], [plant("2025-07-10")], []],
    ["an asset that the book does not have", [sell("2025-11-10", "ZZ", 3000)], [held("H")], ["E-2"]],
    ["one of two", [sell("2025-11-10", null, 3000)], [held("H"), held("J")], []],
  ])("is %s: the check of the Schedule's rows names the same sales", (_, rows, fixedAssets, named) => {
    const { book, lines } = bookOf([SALE, ...rows], { fixedAssets });
    const { results } = runBookChecks({ book, lines, taxData: extractTaxDataFromBook(book, "se") });
    expect(results.find(({ id }) => id === "book-fixed-asset-rows-fit").offenders.map(({ entryNumber }) => entryNumber)).toEqual(named);
  });
});

describe("a book that crosses a tax year", () => {
  const months = ["2023-08-17", "2023-11-17", "2024-02-17", "2024-05-17"];
  const accounts = ["stock-and-materials", "premises-costs", "general-admin", "legal-and-professional", "other-expenses"];
  const source = bookOf(
    [
      ...months.map((day) => ["sales", day, "sales-product-a", 2000]),
      ...months.map((day) => paid(day, { "diya-gl:pensionEmployer": 30, "diya-gl:statutoryMaternityPay": 100 })),
      ...months.flatMap((day, index) => accounts.map((account) => ["purchases", day, account, 100 * (index + 1)])),
      ["purchases", "2023-11-01", "fixed-asset-purchases", 4000],
    ],
    { start: "2023-07-01", end: "2024-06-30", rates: "se-2023-2024", employees: EMPLOYEES, stock: { openingValue: 100, closingValue: 40 } },
  );

  it.each([
    [WAGES, "D74"],
    ["costOfGoods", "D66"],
    ["premisesRunningCosts", "D82"],
    ["adminCosts", "D90"],
    ["professionalFees", "D110"],
    ["depreciation", "D114"],
    ["otherExpenses", "D118"],
  ])("has its whole year's %s in the quarters of the two tax years", async (field, cell) => {
    const quarters = [];
    for (const taxYear of ["2023-24", "2024-25"]) quarters.push(...(await quartersOf(source, field, "calendar", taxYear)));
    const { cells } = await pageOf(source);
    expect(quarters).toHaveLength(4);
    expect(cells["SE Full"][cell]).toBeGreaterThan(0);
    expect(quarters.reduce((sum, figure) => sum + figure, 0)).toBeCloseTo(cells["SE Full"][cell], 1);
  });
});

describe("the four quarters of a figure against its year", () => {
  it("leave pence to the fourth", () => {
    expect(settledQuarters([33.333, 33.333, 33.333, 33.333], 133.34, "a figure").pennies).toEqual([33.33, 33.33, 33.33, 33.35]);
  });

  it("are refused by name when a pound or more is in none of them", () => {
    expect(() => settledQuarters([1080, 1080, 1080, 1080], 4440, "wages")).toThrow(/wages come to 4320\.00.*4440\.00/);
    expect(() => settledQuarters([10, 10, 10, 10], 39, "wages")).toThrow(/wages/);
  });
});
