// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// van-bought-recalc.test.js — a Self Employed and a Company book that buy a
// van, a plant item, or one of each. The van stands on the Schedule's Vans &
// Lorries rows and depreciates at the motor vehicles rate, the plant item on
// the New Plant & Machinery rows at the plant rate, and both claim their whole
// cost. The page and the workbook, which LibreOffice recalculates, agree, pass
// every check, and charge the tax that a van on a plant row is charged. A
// workbook whose van stands on a plant row opens with its own figures.

import { mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";
import JSZip from "jszip";
import { parse as parseTOML } from "smol-toml";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { runBookChecks } from "../lib/book-checks.js";
import { buildNewBook } from "../lib/diya-gl-new-book.js";
import { rollForward } from "../lib/diya-gl-roll-forward.js";
import { saveWorkbookFiles } from "../lib/product-workbook.js";
import { productModule } from "../lib/products.js";
import { hasLibreOffice } from "../lib/spreadsheet-runner.js";
import { workbookSetFromZipBytes } from "../lib/workbook-set.js";
import { extractBook, extractLines } from "../lib/xlsx-exporter.js";
import { buildSheetMap, readCellValue } from "../lib/xlsx-parts.js";
import { differences, failing, pageOf, workbookOf } from "./helpers/recalculated-book.js";

const describeCalc = hasLibreOffice() ? describe : describe.skip;
const SCHEDULE = "Fixedassets.xlsx!Schedule";
const DATA = resolve(dirname(fileURLToPath(import.meta.url)), "..", "data");
const ratesOf = (file) => parseTOML(readFileSync(join(DATA, file), "utf8"));
const YEARS = {
  se: { rates: "se-2025-2026.toml", next: "se-2026-2027.toml" },
  ltd: { rates: "ltd-2026.toml", next: "ltd-2027.toml" },
};

const VAN = { assetID: "A-1", class: "motorVehicles", van: true, description: "Van", cost: 10000, acquiredDate: "2025-06-01" };
const LATHE = { assetID: "A-2", class: "plantMachinery", description: "Lathe", cost: 4000, acquiredDate: "2025-07-01" };
// An entry that does not say it is a van has the plant rows.
const { van: _van, ...VAN_ON_A_PLANT_ROW } = VAN;

const vansBought = (count) => Array.from({ length: count }, (_, index) => ({ ...VAN, assetID: `V-${index + 1}` }));
const TWO_VANS_ON_ONE_LINE = { ...VAN, assetID: "V-5", description: "Two vans", cost: 20000 };

const line = (sourceJournalID, postingDate, accountMainID, amount, more) => ({
  sourceJournalID,
  postingDate,
  accountMainID,
  amount,
  documentType: "invoice",
  detailComment: "Example",
  taxCode: "NA",
  taxRate: 0,
  ...more,
});

function bookOf(product, assets, soldFor) {
  const form = { product, businessName: "Turner and Sons", yearEnd: "2026-03-31", vatRegistered: false };
  const book = buildNewBook(form, ratesOf(YEARS[product].rates));
  book.fixedAssets = assets;
  book.accounts.sales["fixed-asset-sales"] ??= { accountMainDescription: "Fixed asset disposals" };
  const lines = [
    line("sales", "2025-05-01", "sales-product-a", 60000),
    ...assets.map(({ assetID, cost, acquiredDate, description }) =>
      line("purchases", acquiredDate, "fixed-asset-purchases", cost, { "diya-gl:assetID": assetID, "detailComment": description }),
    ),
    ...(soldFor ? [line("sales", "2025-12-01", "fixed-asset-sales", soldFor, { "diya-gl:assetID": VAN.assetID })] : []),
  ];
  return { book, lines: lines.map((one, index) => ({ entryNumber: `E-${index + 1}`, documentReference: `R-${index + 1}`, ...one })) };
}

const number = (value) => Number(value) || 0;
// The allowances, the taxable profit and the tax: the depreciation is added back before them.
const CHARGED = {
  se: { allowances: ["SE Full", "O154"], profit: ["SE Full", "O210"], tax: ["Income Tax", "E18"] },
  ltd: { allowances: ["CorporationTax", "K20"], profit: ["CorporationTax", "K22"], tax: ["CorporationTax", "K35"] },
};
const chargedIn = (cells, product) =>
  Object.fromEntries(
    Object.entries(CHARGED[product]).map(([what, [sheet, cell]]) => [what, Math.round(number(cells[sheet][cell]) * 100) / 100]),
  );

async function cachedCells(dir, cells) {
  const zip = await JSZip.loadAsync(readFileSync(join(dir, "Fixedassets.xlsx")));
  const xml = await zip.file((await buildSheetMap(zip)).get("Schedule")).async("string");
  return Object.fromEntries(cells.map((cell) => [cell, readCellValue(xml, cell)]));
}

async function savedAndOpened({ book, lines }, product) {
  const zip = new JSZip();
  for (const { name, bytes } of (await saveWorkbookFiles(book, lines)).files) zip.file(name, bytes);
  const set = await workbookSetFromZipBytes(await zip.generateAsync({ type: "uint8array" }));
  const readLines = await extractLines(set, product);
  return { book: await extractBook(set, product, readLines, productModule(product).CELL_MAP), lines: readLines };
}

describe.each(["se", "ltd"])("an asset bought in the year, in a %s book", (product) => {
  const saved = [];
  afterAll(() => {
    for (const dir of saved) rmSync(dir, { recursive: true, force: true });
  });

  // The van loses 10,000 x 25% and the lathe 4,000 x 10%; each claims its cost.
  describeCalc.each([
    ["one van", [VAN], undefined, { E103: 10000, I103: 2500, Q103: 10000, E67: 0, I1: 2500, Q1: 10000 }],
    ["one plant item", [LATHE], undefined, { E103: 0, E67: 4000, I67: 400, Q67: 4000, I1: 400, Q1: 4000 }],
    ["one of each", [VAN, LATHE], undefined, { E103: 10000, I103: 2500, E67: 4000, I67: 400, I1: 2900, Q1: 14000 }],
    ["one of each, the van sold", [VAN, LATHE], 6000, { E103: 10000, V103: 6000, W103: 10000, X103: 2500, E67: 4000, Q1: 14000 }],
    [
      "six vans, two of them on one line",
      [...vansBought(4), TWO_VANS_ON_ONE_LINE],
      undefined,
      { E106: 10000, E107: 20000, I107: 5000, Q107: 20000, E67: 0, E1: 60000, I1: 15000, Q1: 60000 },
    ],
  ])("%s", (_, assets, soldFor, figures) => {
    let page;
    let workbook;
    beforeAll(async () => {
      const dir = mkdtempSync(join(tmpdir(), "van-bought-"));
      saved.push(dir);
      page = await pageOf(bookOf(product, assets, soldFor));
      workbook = await workbookOf(page.inputs, dir);
      workbook[SCHEDULE] = { ...workbook[SCHEDULE], ...(await cachedCells(dir, Object.keys(figures))) };
    }, 600000);

    it("stands on its own class's rows, loses that class's rate and claims its cost", () => {
      for (const [cell, figure] of Object.entries(figures)) expect(number(workbook[SCHEDULE][cell]), cell).toBeCloseTo(figure, 2);
      expect(number(page.cells[SCHEDULE].I1)).toBeCloseTo(number(workbook[SCHEDULE].I1), 2);
      expect(differences(page.cells, workbook)).toEqual([]);
    });

    it("fails no check", () => {
      expect(failing(page.cells, page.inputs)).toEqual([]);
      expect(failing(workbook, page.inputs)).toEqual([]);
    });
  });

  describeCalc("the tax", () => {
    it.each([
      ["kept", undefined],
      ["sold", 6000],
    ])(
      "is the same with the van, %s, on a van row as on a plant row",
      async (_, soldFor) => {
        const [onVanRow, onPlantRow] = await Promise.all(
          [VAN, VAN_ON_A_PLANT_ROW].map(async (van) => workbookOf((await pageOf(bookOf(product, [van, LATHE], soldFor))).inputs)),
        );
        expect(number(onVanRow[SCHEDULE].I1)).toBeCloseTo(2900, 2);
        expect(number(onPlantRow[SCHEDULE].I1)).toBeCloseTo(1400, 2);
        const [charged, before] = [onVanRow, onPlantRow].map((cells) => chargedIn(cells, product));
        expect(charged.tax).toBeGreaterThan(0);
        expect(charged).toEqual(before);
      },
      600000,
    );
  });

  it("is a van again when its workbook is saved and opened", async () => {
    const own = bookOf(product, [VAN, LATHE]);
    const opened = await savedAndOpened(own, product);
    expect(opened.book.fixedAssets.map(({ van, class: assetClass, cost }) => [van, assetClass, cost])).toEqual(
      expect.arrayContaining([
        [true, "motorVehicles", 10000],
        [undefined, "plantMachinery", 4000],
      ]),
    );
    expect(differences((await pageOf(opened)).cells, (await pageOf(own)).cells)).toEqual([]);
  }, 120000);

  it("keeps the figures of a workbook whose van stands on a plant row", async () => {
    const own = bookOf(product, [VAN_ON_A_PLANT_ROW, LATHE]);
    const opened = await savedAndOpened(own, product);
    expect(opened.book.fixedAssets.map((asset) => asset.van)).toEqual([undefined, undefined]);
    const { cells } = await pageOf(opened);
    expect(number(cells[SCHEDULE].I1)).toBeCloseTo(1400, 2);
    expect(differences(cells, (await pageOf(own)).cells)).toEqual([]);
  }, 120000);

  it("starts the next year as a van, with the depreciation of its own rate", () => {
    const { book, lines } = bookOf(product, [VAN]);
    const next = rollForward(book, lines, ratesOf(YEARS[product].next));
    expect(next.book.fixedAssets.find((asset) => asset.van)).toMatchObject({ cost: 10000, accumulatedDepreciation: 2500 });
  });

  it("has five rows for vans beside the plant rows, and the check names a sixth van and says what to do", () => {
    const plant = (count) => Array.from({ length: count }, (_, index) => ({ ...LATHE, assetID: `P-${index + 1}` }));
    const plantRows = { se: 5, ltd: 8 }[product];
    const failed = (assets) => runBookChecks(bookOf(product, assets)).results.filter((check) => check.result === "fail");
    const past = (assets) => failed(assets).flatMap((check) => check.offenders.map((one) => one.amount));
    const advice = "There are 5 rows for vans bought in the year. To fit more, put vans that you bought together on one purchase line";

    expect(past([...vansBought(5), ...plant(plantRows)])).toEqual([]);
    expect(past(vansBought(6))).toEqual([10000]);
    expect(failed(vansBought(6))[0].consequence).toContain(advice);
    expect(past([...vansBought(4), TWO_VANS_ON_ONE_LINE])).toEqual([]);

    expect(past(plant(plantRows + 1))).toEqual([4000]);
    expect(failed(plant(plantRows + 1))[0].consequence).not.toContain("vans bought in the year");
  });
});
