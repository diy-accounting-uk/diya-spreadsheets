// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// bst-special-rate-car-recalc.test.js — a car over 50g/km in a Basic Sole
// Trader book claims 6% of its cost a year, bought in the year or held when it
// began. The writer marks its row S, the workbook claims the rate in Admin!G6
// there, and the page and the workbook that LibreOffice recalculates agree on
// every cell and pass every check. A workbook that claimed the main rate on it
// fails the checks of the schedule.

import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { parse as parseTOML } from "smol-toml";
import { beforeAll, describe, expect, it } from "vitest";
import { SPECIAL_WRITING_DOWN_RATE } from "../lib/calculators/bst.js";
import { buildNewBook } from "../lib/diya-gl-new-book.js";
import { rollForward } from "../lib/diya-gl-roll-forward.js";
import { hasLibreOffice } from "../lib/spreadsheet-runner.js";
import { buildSheetMap, readCellValue } from "../lib/xlsx-parts.js";
import { differences, failing, pageOf, workbookOf } from "./helpers/recalculated-book.js";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ratesOf = (year) => parseTOML(readFileSync(resolve(APP, "data", `se-${year}.toml`), "utf8"));
const FIXED_ASSETS = "Fixed Assets";
const SPECIAL = { car: true, capitalAllowancePool: "special" };
const PRIVATE = { privateUseProportion: 0.25, singleAssetPool: true };
const CAR = { description: "Estate car", cost: 10000, acquiredDate: "2025-06-01" };
const heldCar = (more) => ({ description: "Held", cost: 20000, taxWrittenDownValue: 8000, acquiredDate: "2023-06-01", ...more });

function bookOf(assets) {
  const book = buildNewBook({ product: "bst", businessName: "Alder Trading", yearEnd: "2026-04-05" }, ratesOf("2025-2026"));
  book.fixedAssets = assets.map((asset, index) => ({ assetID: `A-${index + 1}`, ...asset }));
  const common = { documentType: "invoice", taxCode: "NA", taxRate: 0, detailComment: "Example" };
  const sale = { sourceJournalID: "sales", postingDate: "2025-05-01", accountMainID: "sales-product-a", amount: 60000 };
  const bought = book.fixedAssets.filter((asset) => asset.acquiredDate >= "2025-04-06");
  const purchases = bought.map((asset) => ({
    "sourceJournalID": "purchases",
    "postingDate": asset.acquiredDate,
    "accountMainID": "fixed-asset-purchases",
    "amount": asset.cost,
    "diya-gl:assetID": asset.assetID,
  }));
  return {
    book,
    lines: [sale, ...purchases].map((line, index) => ({
      entryNumber: `E-${index + 1}`,
      documentReference: `R-${index + 1}`,
      ...common,
      ...line,
    })),
  };
}

const CASES = [
  ["bought in the year", [{ ...CAR, ...SPECIAL }], { S97: "S" }, { L1: 600, M1: 9400, K1: 0 }],
  ["bought in the year and used privately", [{ ...CAR, ...SPECIAL, ...PRIVATE }], { S97: "S" }, { L1: 450, M1: 9400 }],
  [
    "bought beside a car at the main rate",
    [
      { ...CAR, car: true },
      { ...CAR, ...SPECIAL },
    ],
    { S98: "S" },
    { L1: 2400, M1: 17600 },
  ],
  ["held when the year began", [heldCar(SPECIAL)], { S44: "S" }, { L1: 480, M1: 7520 }],
  ["held and used privately", [heldCar({ ...SPECIAL, ...PRIVATE })], { S44: "S" }, { L1: 360, M1: 7520 }],
  ["held beside a van at the main rate", [heldCar({ class: "motorVehicles", van: true }), heldCar(SPECIAL)], { S44: "S" }, { L1: 1920 }],
];

describe.each(CASES)("a car over 50g/km %s", (_what, assets, markers, figures) => {
  let page;
  beforeAll(async () => {
    page = await pageOf(bookOf(assets));
  });

  it("claims the special rate, and its row alone has the marker", () => {
    for (const [cell, figure] of Object.entries(figures)) expect(page.cells[FIXED_ASSETS][cell], cell).toBeCloseTo(figure, 2);
    const written = page.inputs.writes["bst-excel.xlsx"]?.[FIXED_ASSETS] ?? page.inputs.writes[FIXED_ASSETS];
    expect(Object.fromEntries(Object.entries(written).filter(([cell]) => cell.startsWith("S")))).toEqual(markers);
    expect(failing(page.cells, page.inputs)).toEqual([]);
  });

  it.skipIf(!hasLibreOffice())(
    "claims the same in the recalculated workbook, which passes every check",
    async () => {
      const workbook = await workbookOf(page.inputs);
      for (const [cell, figure] of Object.entries(figures)) expect(Number(workbook[FIXED_ASSETS][cell]), cell).toBeCloseTo(figure, 2);
      expect(differences(page.cells, workbook)).toEqual([]);
      expect(failing(workbook, page.inputs)).toEqual([]);
    },
    300000,
  );
});

describe("a schedule that claims the main rate on a car over 50g/km", () => {
  it("fails the check of the claim and the check of the profit", async () => {
    const page = await pageOf(bookOf([{ ...CAR, ...SPECIAL }]));
    const wrong = { ...page.cells, [FIXED_ASSETS]: { ...page.cells[FIXED_ASSETS], L1: 1800 } };
    expect(failing(wrong, page.inputs)).toEqual([
      "Fixed Assets: writing down allowance claimed = car cost x the main or special rate x business share",
      "Fixed Assets: Schedule capital allowance total = P&L Capital Allowances",
    ]);
  });
});

describe("the next year of a car over 50g/km", () => {
  it("begins at its cost less 6%, and claims 6% of that", async () => {
    const { book, lines } = bookOf([{ ...CAR, ...SPECIAL }]);
    const next = rollForward(book, lines, ratesOf("2026-2027"));
    expect(next.book.fixedAssets).toEqual([expect.objectContaining({ ...SPECIAL, taxWrittenDownValue: 9400 })]);
    expect((await pageOf(next)).cells[FIXED_ASSETS].L1).toBeCloseTo(564, 2);
  });
});

describe("the special rate", () => {
  it("is one figure in the workbook, the calculator and each year's rates", async () => {
    const zip = await JSZip.loadAsync(readFileSync(resolve(APP, "templates", "bst", "bst-excel.xlsx")));
    const admin = await zip.file((await buildSheetMap(zip)).get("Admin")).async("string");
    expect(readCellValue(admin, "G6")).toBe(SPECIAL_WRITING_DOWN_RATE);
    const years = readdirSync(resolve(APP, "data")).filter((file) => /^se-\d{4}-\d{4}\.toml$/.test(file));
    for (const file of years) {
      const { capital_allowances: rates } = parseTOML(readFileSync(resolve(APP, "data", file), "utf8"));
      expect(rates.writing_down_allowance_special, file).toBe(SPECIAL_WRITING_DOWN_RATE);
    }
  });
});

describe("the workbook's own words on the special rate", () => {
  const TEMPLATE = resolve(APP, "templates", "bst", "bst-excel.xlsx");
  let sheets;
  beforeAll(async () => {
    const zip = await JSZip.loadAsync(readFileSync(TEMPLATE));
    const paths = await buildSheetMap(zip);
    const xmlOf = (name) => zip.file(paths.get(name)).async("string");
    sheets = { [FIXED_ASSETS]: await xmlOf(FIXED_ASSETS), Admin: await xmlOf("Admin") };
  });
  const styleOf = (sheet, cell) => sheets[sheet].match(new RegExp(`<c r="${cell}" s="(\\d+)"`))[1];

  it("head column S as the column beside it is headed, in a column that holds the heading on one line", () => {
    expect(readCellValue(sheets[FIXED_ASSETS], "S2")).toBe("Special rate: type S");
    expect(styleOf(FIXED_ASSETS, "S2")).toBe(styleOf(FIXED_ASSETS, "R2"));
    const width = Number(sheets[FIXED_ASSETS].match(/<col min="19" max="19" width="([\d.]+)"/)[1]);
    expect(width).toBeGreaterThan(16);
  });

  it("name the rate on Admin as the rate above it is named", () => {
    expect(readCellValue(sheets.Admin, "D6")).toBe("Special rate writing down allowance");
    expect(styleOf("Admin", "D6")).toBe(styleOf("Admin", "D5"));
  });

  it("stand in the guide, which gives no car the main rate alone", () => {
    const guide = readFileSync(resolve(APP, "templates", "bst", "bst-guide.md"), "utf8");
    expect(guide).toContain("**Special rate: type S**");
    expect(guide).not.toMatch(/over 50g\/km[^\n]*\| Claims the main rate/);
    expect(guide).not.toContain("the main rate on every car");
  });
});
