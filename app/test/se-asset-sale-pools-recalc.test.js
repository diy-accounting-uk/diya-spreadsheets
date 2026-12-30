// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// se-asset-sale-pools-recalc.test.js — the capital allowances of a Self
// Employed year in which an asset is sold. Each book is worked out by the
// calculator and by its own workbooks, recalculated in LibreOffice, and both
// give the boxes of the return that the pools give: a sale's price comes off
// its pool (CAA 2001 s.55), a pool under £1,000 is written off (s.56A), and an
// asset with private use (s.206), or any once the trade ends (s.65), settles on
// a balancing allowance or charge.
//
// Requires: LibreOffice installed (brew install --cask libreoffice).

import { readFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import JSZip from "jszip";
import { parse as parseTOML } from "smol-toml";
import { beforeAll, describe, expect, it } from "vitest";

import { calculateFromDiyaGl } from "../lib/diya-gl-calculator.js";
import { diyaGlToScenario } from "../lib/diya-gl-loader.js";
import { buildNewBook } from "../lib/diya-gl-new-book.js";
import { rollForward } from "../lib/diya-gl-roll-forward.js";
import { generateSpreadsheet } from "../lib/generator.js";
import { saveWorkbookFiles } from "../lib/product-workbook.js";
import { productModule } from "../lib/products.js";
import { hasLibreOffice, runMultiFileSpreadsheet } from "../lib/spreadsheet-runner.js";
import { calculateExpectedTax } from "../lib/tax/income-tax.js";
import { workbookSetFromZipBytes } from "../lib/workbook-set.js";
import { extractBook, extractLines } from "../lib/xlsx-exporter.js";
import { cellWrites, checkCompliance } from "../products/se.js";

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SE_DIR = resolve(APP_DIR, "templates", "se");
const ratesOf = (year) => parseTOML(readFileSync(resolve(APP_DIR, "data", `se-${year}-${year + 1}.toml`), "utf8"));
const TAX_DATA = ratesOf(2026);
const describeCalc = hasLibreOffice() ? describe : describe.skip;

const TRADE_ENDED = "2027-01-31";
const held = (value, more = {}) => ({ kind: "held", value, ...more });
const heldCar = (value, more = {}) => ({ kind: "heldCar", value, ...more });
const bought = (value, more = {}) => ({ kind: "bought", value, ...more });
const boughtCar = (value, more = {}) => ({ kind: "boughtCar", value, ...more });

// boxes: 49 annual investment allowance, 50 main rate, 51 special rate, 55 small
// pools, 56 balancing allowance, 59 balancing charge. main and special are what
// each pool takes into the next year.
const CASES = [
  ["£900 sold for £500", [held(900, { price: 500 })], { 50: 56, 55: 344 }],
  ["£900 sold for £500, 20% private", [held(900, { price: 500, privateUse: 0.2 })], { 56: 320 }],
  ["£900 sold for £1,200", [held(900, { price: 1200 })], { 59: 300 }],
  ["£900 sold for £1,200, 20% private", [held(900, { price: 1200, privateUse: 0.2 })], { 59: 240 }],
  ["£900 sold for £1,200, £3,000 kept", [held(900, { price: 1200 }), held(3000)], { 50: 378 }, { main: 2322 }],
  ["£900 sold for £500, £3,000 kept", [held(900, { price: 500 }), held(3000)], { 50: 476 }, { main: 2924 }],
  ["£900 with no sale", [held(900)], { 50: 126, 55: 774 }],
  ["£900 sold for £500, trade ended", [held(900, { price: 500 })], { 56: 400 }, {}, TRADE_ENDED],
  ["£5,000 sold for £500", [held(5000, { price: 500 })], { 50: 630 }, { main: 3870 }],
  ["£900 sold for £800, 20% private", [held(900, { price: 800, privateUse: 0.2 })], { 56: 80 }],
  ["£900 scrapped for nothing", [held(900, { price: 0 })], { 50: 126, 55: 774 }],
  ["no value left, sold for £500", [held(0, { price: 500 })], { 59: 500 }],
  ["no value left, sold for £500, 20% private", [held(0, { price: 500, privateUse: 0.2 })], { 59: 400 }],
  ["bought for £4,000 and sold for £3,000, £900 kept", [bought(4000, { price: 3000 }), held(900)], { 49: 4000, 59: 2100 }],
  [
    "bought for £4,000 and sold for £3,000, £5,000 kept",
    [bought(4000, { price: 3000 }), held(5000)],
    { 49: 4000, 50: 280 },
    { main: 1720 },
  ],
  ["two sold, trade ended", [held(900, { price: 500 }), held(3000, { price: 2000 })], { 56: 1400 }, {}, TRADE_ENDED],
  ["£900 sold for £1,200, trade ended", [held(900, { price: 1200 })], { 59: 300 }, {}, TRADE_ENDED],
  ["£900 sold for £500, 20% private, trade ended", [held(900, { price: 500, privateUse: 0.2 })], { 56: 320 }, {}, TRADE_ENDED],
  [
    "a special rate car of £5,000 sold for £2,000, £3,000 in the main pool",
    [heldCar(5000, { price: 2000, special: true }), held(3000)],
    { 50: 420, 51: 180 },
    { main: 2580, special: 2820 },
  ],
  [
    "a special rate car of £900 sold for £1,500, £3,000 in the main pool",
    [heldCar(900, { price: 1500, special: true }), held(3000)],
    { 50: 420, 59: 600 },
    { main: 2580 },
  ],
  ["a car bought for £8,000 and sold for £6,000", [boughtCar(8000, { price: 6000 })], { 50: 280 }, { main: 1720 }],
  ["one sold above its value and one below, £1,000 over the pool", [held(900, { price: 2500 }), held(3000, { price: 2400 })], { 59: 1000 }],
  [
    "a special rate car of £900 sold for £500, £3,000 in the main pool",
    [heldCar(900, { price: 500, special: true }), held(3000)],
    { 50: 420, 51: 24, 55: 376 },
    { main: 2580 },
  ],
  // The pool's one balancing allowance is £700. Each row settles on its own, so
  // both boxes are £300 above it and the profit is the same.
  [
    "one sold above its value and one below, trade ended",
    [held(900, { price: 1200 }), held(3000, { price: 2000 })],
    { 56: 1000, 59: 300 },
    {},
    TRADE_ENDED,
  ],
  // An asset kept when the trade ends comes in at its market value (s.61). With
  // none entered as its price, it claims as if the trade goes on.
  [
    "£900 sold for £500, £3,000 kept with no market value, trade ended",
    [held(900, { price: 500 }), held(3000)],
    { 50: 420, 56: 400 },
    { main: 2580 },
    TRADE_ENDED,
  ],
  [
    "eight assets of every kind and no sale",
    [
      held(3000),
      heldCar(2000, { privateUse: 0.2 }),
      heldCar(1500, { special: true }),
      heldCar(700),
      bought(4000),
      bought(1000),
      boughtCar(8000, { special: true }),
      boughtCar(6000, { privateUse: 0.25 }),
    ],
    { 49: 5000, 50: 1372, 51: 570 },
    { main: 3182, special: 8930 },
  ],
  ["no sale, trade ended", [held(400), held(300, { privateUse: 0.5 })], { 50: 77, 55: 344 }, {}, TRADE_ENDED],
  ["no asset", [], {}],
];

function bookOf(assets) {
  const book = buildNewBook({ product: "se", businessName: "Turner and Sons", yearEnd: "2027-03-31", vatRegistered: false }, TAX_DATA);
  book.accounts.sales["fixed-asset-sales"] ??= { accountMainDescription: "Fixed asset disposals" };
  const lines = [];
  const add = (sourceJournalID, postingDate, accountMainID, amount, assetID) =>
    lines.push({
      "entryNumber": `E-${lines.length + 1}`,
      sourceJournalID,
      postingDate,
      accountMainID,
      amount,
      "documentType": "invoice",
      "documentReference": `R-${lines.length + 1}`,
      "detailComment": "Example",
      "taxCode": "NA",
      "taxRate": 0,
      "diya-gl:assetID": assetID,
    });
  book.fixedAssets = assets.map(({ kind, value, privateUse, special }, index) => {
    const assetID = `A-${index + 1}`;
    const isBought = kind.startsWith("bought");
    if (isBought) add("purchases", "2026-06-01", "fixed-asset-purchases", value, assetID);
    return {
      assetID,
      class: kind.endsWith("Car") ? "motorVehicles" : "plantMachinery",
      description: `Asset ${index + 1}`,
      cost: isBought ? value : 9000,
      ...(isBought ? { acquiredDate: "2026-06-01" } : { accumulatedDepreciation: 1000, taxWrittenDownValue: value }),
      ...(kind.endsWith("Car") && { car: true }),
      ...(special && { capitalAllowancePool: "special" }),
      ...(privateUse && { singleAssetPool: true, privateUseProportion: privateUse }),
    };
  });
  assets.forEach(({ price }, index) => {
    if (price !== undefined) add("sales", "2026-09-01", "fixed-asset-sales", price, `A-${index + 1}`);
  });
  return { book, lines };
}

const BOXES = { 49: "D139", 50: "D144", 51: "D147", 55: "O144", 56: "O149", 59: "O160" };
const SHORT = ["D80", "O80", "D85", "O85"];
const TOTALS = ["Q1", "R1", "AC1", "S1", "V1", "Y1", "Z1", "AE1", "AF1", "AG1", "AH1", "AI1"];
const SCHEDULE = "Fixedassets.xlsx!Schedule";
const FILES = ["Financialaccounts.xlsx", "Fixedassets.xlsx"];
const POOL_CHECKS = /Schedule special rate pool allowance|written down value \(A[GHI]1\)|pool balance before|SA103F box (50|51|55) /;

const number = (value) => (typeof value === "number" ? value : 0);
const boxesOf = (full) => Object.fromEntries(Object.entries(BOXES).map(([box, cell]) => [box, Math.round(number(full[cell]) * 100) / 100]));
const failingPoolChecks = (cells, scenario) =>
  checkCompliance(cells, { ...scenario, ...scenario.expected }, TAX_DATA, calculateExpectedTax)
    .filter(({ name, pass }) => POOL_CHECKS.test(name) && !pass)
    .map(({ name }) => name);

function calculated(assets, finalTradingDate) {
  const { book, lines } = bookOf(assets);
  if (finalTradingDate) book.entityInformation["diya-gl:finalTradingDate"] = finalTradingDate;
  const scenario = diyaGlToScenario(book, lines, "se");
  return { book, lines, scenario, cells: calculateFromDiyaGl(book, lines, "se", TAX_DATA, scenario) };
}

describe.each(CASES)("%s", (_name, assets, boxes, carried = {}, finalTradingDate) => {
  const expected = { 49: 0, 50: 0, 51: 0, 55: 0, 56: 0, 59: 0, ...boxes };

  it("gives the return's boxes and passes the checks of the pools in the calculator", () => {
    const { cells, scenario } = calculated(assets, finalTradingDate);
    expect(boxesOf(cells["SE Full"])).toEqual(expected);
    expect(failingPoolChecks(cells, scenario)).toEqual([]);
  });

  it("takes what each pool has left into the next year", async () => {
    if (finalTradingDate) return;
    const { book, lines } = calculated(assets);
    const { book: next } = await rollForward(book, lines, ratesOf(2027));
    const inPool = (special) =>
      (next.fixedAssets || [])
        .filter((asset) => !asset.singleAssetPool && (asset.capitalAllowancePool === "special") === special)
        .reduce((total, asset) => total + (asset.taxWrittenDownValue || 0), 0);
    expect(inPool(false)).toBeCloseTo(carried.main ?? 0, 2);
    expect(inPool(true)).toBeCloseTo(carried.special ?? 0, 2);
  });

  describeCalc("recalculated by LibreOffice", () => {
    let page;
    let workbook;
    beforeAll(async () => {
      page = calculated(assets, finalTradingDate);
      const sheets = parseTOML(readFileSync(resolve(SE_DIR, "meta.toml"), "utf8")).sheets;
      const files = {};
      for (const file of FILES) {
        const config = sheets?.[file.replace(".xlsx", "").toLowerCase()];
        const template = readFileSync(resolve(SE_DIR, file));
        files[file] = config && Object.keys(config).length > 0 ? await generateSpreadsheet(template, TAX_DATA, config) : template;
      }
      const writes = cellWrites(page.scenario, 2026);
      workbook = await runMultiFileSpreadsheet(
        files,
        Object.fromEntries(FILES.map((file) => [file, writes[file] || {}])),
        { "SE Short": SHORT, "SE Full": Object.values(BOXES) },
        FILES[0],
        { additionalReads: { [FILES[1]]: { Schedule: TOTALS } } },
      );
    }, 300000);

    it("gives the return's boxes", () => {
      expect(boxesOf(workbook["SE Full"])).toEqual(expected);
    });

    it("holds the calculator's figures", () => {
      for (const [sheet, cells] of [
        ["SE Short", SHORT],
        ["SE Full", Object.values(BOXES)],
        [SCHEDULE, TOTALS],
      ]) {
        for (const cell of cells) expect(number(workbook[sheet][cell]), `${sheet}!${cell}`).toBeCloseTo(number(page.cells[sheet][cell]), 6);
      }
    });
  });
});

describe("what a sale leaves in the pool of a Self Employed book", () => {
  const taxed = async (rolled, year) => {
    const { book, lines } = rolled;
    return calculateFromDiyaGl(book, lines, "se", ratesOf(year), diyaGlToScenario(book, lines, "se"))["SE Full"];
  };
  // Five plant rows are taken, so the entry goes on the next class with a row.
  const full = [held(5000, { price: 500 }), ...[1, 2, 3, 4, 5].map(() => bought(1000))];

  it("claims in the next year on a row of its own, and is one entry however often it rolls", async () => {
    const { book, lines } = bookOf(full);
    const next = await rollForward(book, lines, ratesOf(2027));
    const pool = next.book.fixedAssets.filter((asset) => asset.assetID === "FA-MAIN-POOL");
    expect(pool).toMatchObject([{ class: "fixturesFittings", cost: 0, taxWrittenDownValue: 3870 }]);
    const rate = ratesOf(2027).capital_allowances.writing_down_allowance;
    expect((await taxed(next, 2027)).D144).toBeCloseTo(3870 * rate, 2);

    const after = await rollForward(next.book, next.lines, ratesOf(2027));
    const again = after.book.fixedAssets.filter((asset) => asset.assetID === "FA-MAIN-POOL");
    expect(again).toHaveLength(1);
    expect(again[0].taxWrittenDownValue).toBeCloseTo(3870 * (1 - rate), 2);
  });

  it("reads back from the next year's workbook", async () => {
    const { book, lines } = bookOf(full);
    const next = await rollForward(book, lines, ratesOf(2027));
    const { files } = await saveWorkbookFiles(next.book, next.lines);
    const zip = new JSZip();
    for (const { name, bytes } of files) zip.file(name, bytes);
    const set = await workbookSetFromZipBytes(await zip.generateAsync({ type: "uint8array" }));
    const read = await extractBook(set, "se", await extractLines(set, "se"), productModule("se").CELL_MAP);
    expect(read.fixedAssets.filter((asset) => asset.cost === 0)).toMatchObject([{ taxWrittenDownValue: 3870 }]);
  }, 60000);
});
