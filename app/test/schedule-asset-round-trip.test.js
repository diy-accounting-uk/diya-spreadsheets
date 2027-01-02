// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// A package opened as a book keeps every asset its fixed asset sheet holds:
// each block of rows is filled on the shipped template, read back, and compared
// with what was typed, so a block that nobody reads fails here.

import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import JSZip from "jszip";
import { parse as parseTOML } from "smol-toml";

import { buildNewBook } from "../lib/diya-gl-new-book.js";
import { loadDiyaGlData, diyaGlToScenario } from "../lib/diya-gl-loader.js";
import { saveWorkbookFiles } from "../lib/product-workbook.js";
import { applyCellWrites, toExcelSerial } from "../lib/spreadsheet-runner.js";
import { workbookSetFromZipBytes, workbookSetFromWorkbook } from "../lib/workbook-set.js";
import { buildSheetMap, loadSharedStrings, readCellValue } from "../lib/xlsx-parts.js";
import { extractBook, extractLines } from "../lib/xlsx-exporter.js";
import * as bst from "../products/bst.js";
import * as taxi from "../products/taxi.js";
import * as se from "../products/se.js";
import * as ltd from "../products/ltd.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const MODULES = { bst, taxi, se, ltd };
const RATES = { bst: "se-2026-2027", taxi: "se-2026-2027", se: "se-2026-2027", ltd: "ltd-2026" };
const BOUGHT_ON = "2026-06-15";
const serialOf = (iso) => toExcelSerial(...iso.split("-").map(Number));

async function writtenFiles(product) {
  const rateData = parseTOML(readFileSync(resolve(ROOT, "app", "data", `${RATES[product]}.toml`), "utf8"));
  const yearEnd = product === "ltd" || product === "se" ? "2027-03-31" : "2027-04-05";
  const book = buildNewBook({ product, businessName: "Every Block", yearEnd, vatRegistered: false }, rateData);
  // A single-file workbook with no entry in it is not read as a book.
  const step = { bst: "l1", taxi: "l8" }[product];
  const entries = step ? loadDiyaGlData(resolve(ROOT, "examples", "cheese-shop", step)).lines : [];
  const purchase = entries.filter((line) => line.sourceJournalID === "purchases" && !line["diya-gl:assetID"]).slice(0, 1);
  return (await saveWorkbookFiles(book, purchase)).files;
}

async function readBack(product, files) {
  if (files.length === 1) return backFrom(product, await workbookSetFromWorkbook(files[0].name, files[0].bytes));
  const zip = new JSZip();
  for (const { name, bytes } of files) zip.file(name, bytes);
  return backFrom(product, await workbookSetFromZipBytes(await zip.generateAsync({ type: "uint8array" })));
}

async function backFrom(product, set) {
  const lines = await extractLines(set, product);
  return { book: await extractBook(set, product, lines, MODULES[product].CELL_MAP), lines };
}

async function changed(files, name, writes) {
  const all = [];
  for (const file of files) all.push(file.name === name ? { name, bytes: await applyCellWrites(file.bytes, writes) } : file);
  return all;
}

// [first row, last row, the class and kind the block's heading gives an asset]
const HELD = {
  se: [
    [8, 10, { class: "landBuildings" }],
    [14, 18, { class: "plantMachinery" }],
    [22, 26, { class: "fixturesFittings" }],
    [30, 34, { class: "computerTechnology" }],
    [38, 42, { class: "motorVehicles" }],
    [44, 48, { class: "motorVehicles" }],
    [50, 54, { class: "motorVehicles", van: true }],
  ],
  ltd: [
    [8, 10, { class: "landBuildings" }],
    [14, 21, { class: "plantMachinery" }],
    [25, 29, { class: "fixturesFittings" }],
    [33, 40, { class: "computerTechnology" }],
    [44, 48, { class: "motorVehicles", car: true }],
    [50, 54, { class: "motorVehicles", van: true }],
  ],
};
const BOUGHT = {
  bst: [
    [67, 71, {}],
    [75, 79, {}],
    [83, 87, {}],
    [91, 95, { car: true }],
    [97, 101, { car: true }],
    [103, 107, { class: "motorVehicles", van: true }],
  ],
  taxi: [
    [36, 43, { purposeBuiltTaxi: true }],
    [47, 51, {}],
    [55, 59, {}],
  ],
  se: [
    [61, 63, { class: "landBuildings" }],
    [67, 71, { class: "plantMachinery" }],
    [75, 79, { class: "fixturesFittings" }],
    [83, 87, { class: "computerTechnology" }],
    [91, 95, { class: "motorVehicles", car: true }],
    [97, 101, { class: "motorVehicles", car: true }],
    [103, 107, { class: "motorVehicles", van: true }],
  ],
  ltd: [
    [61, 63, { class: "landBuildings" }],
    [67, 74, { class: "plantMachinery" }],
    [78, 82, { class: "fixturesFittings" }],
    [86, 93, { class: "computerTechnology" }],
    [97, 101, { class: "motorVehicles", car: true }],
    [103, 107, { class: "motorVehicles", van: true }],
  ],
};
const COLUMNS = {
  bst: { date: "B", description: "C", cost: "E", share: "G" },
  taxi: { date: "A", description: "B", cost: "D", share: "F" },
};

const rowsOf = (blocks) => blocks.flatMap(([first, last, kind]) => [first, last].map((row) => ({ row, kind })));

describe.each(["se", "ltd"])("the %s Schedule's assets brought forward", (product) => {
  it("come back from every block with their class, their kind and their private use share", async () => {
    const files = await writtenFiles(product);
    const rows = rowsOf(HELD[product]);
    const writes = {};
    const expected = rows.map(({ row, kind }, index) => {
      const cost = 1000 + index;
      const land = kind.class === "landBuildings";
      Object.assign(writes, { [`C${row}`]: `Asset ${row}`, [`E${row}`]: cost, [`F${row}`]: 100 });
      if (!land) writes[`O${row}`] = 500;
      const shared = product === "se" && !land;
      if (shared) writes[`M${row}`] = 0.25;
      return {
        ...kind,
        description: `Asset ${row}`,
        cost,
        accumulatedDepreciation: 100,
        ...(land ? {} : { taxWrittenDownValue: 500 }),
        ...(shared ? { privateUseProportion: 0.25, singleAssetPool: true } : {}),
      };
    });
    const { book, lines } = await readBack(product, await changed(files, "Fixedassets.xlsx", { Schedule: writes }));
    expect(book.fixedAssets.map(({ assetID: _id, ...asset }) => asset)).toEqual(expected);
    const scenario = diyaGlToScenario(book, lines, product);
    expect(scenario.opening_fixed_assets.map(({ cost }) => cost)).toEqual(expected.map(({ cost }) => cost));
  }, 120000);
});

describe.each(["se", "ltd"])("the %s Schedule's assets bought in the year", (product) => {
  it("come back from every block, each named by its purchase", async () => {
    const files = await writtenFiles(product);
    const rows = rowsOf(BOUGHT[product]);
    const writes = {};
    const purchases = {};
    const amountColumn = product === "se" ? "G" : "F";
    const codeColumn = product === "se" ? "F" : "E";
    const expected = [];
    rows.forEach(({ row, kind }, index) => {
      const cost = 2000 + index;
      const shared = product === "se" && kind.class !== "landBuildings";
      Object.assign(writes, { [`B${row}`]: serialOf(BOUGHT_ON), [`C${row}`]: `Asset ${row}`, [`E${row}`]: cost });
      if (shared) writes[`M${row}`] = 0.25;
      Object.assign(purchases, {
        [`A${5 + index}`]: serialOf(BOUGHT_ON),
        [`B${5 + index}`]: `Asset ${row}`,
        [`${codeColumn}${5 + index}`]: "FA",
        [`${amountColumn}${5 + index}`]: cost,
      });
      expected.push({
        ...kind,
        description: `Asset ${row}`,
        cost,
        acquiredDate: BOUGHT_ON,
        ...(shared ? { privateUseProportion: 0.25, singleAssetPool: true } : {}),
      });
    });
    const withPurchases = await changed(files, "Purchases.xlsx", { Jun: purchases });
    const { book, lines } = await readBack(product, await changed(withPurchases, "Fixedassets.xlsx", { Schedule: writes }));
    expect(book.fixedAssets.map(({ assetID: _id, ...asset }) => asset)).toEqual(expected);
    const scenario = diyaGlToScenario(book, lines, product);
    expect(scenario.opening_fixed_assets ?? []).toEqual([]);
    const cars = Object.values(scenario.purchases)
      .flat()
      .filter((tx) => tx.asset_class === "car");
    expect(cars.length).toBe(expected.filter((asset) => asset.car).length);
  }, 120000);
});

describe.each(["bst", "taxi"])("the %s fixed asset sheet's assets bought in the year", (product) => {
  it("come back from every block with their kind and their private use share", async () => {
    const files = await writtenFiles(product);
    const columns = COLUMNS[product];
    const writes = {};
    const expected = rowsOf(BOUGHT[product]).map(({ row, kind }, index) => {
      const cost = 3000 + index;
      Object.assign(writes, {
        [`${columns.date}${row}`]: serialOf(BOUGHT_ON),
        [`${columns.description}${row}`]: `Asset ${row}`,
        [`${columns.cost}${row}`]: cost,
        [`${columns.share}${row}`]: 0.25,
      });
      return { ...kind, description: `Asset ${row}`, cost, acquiredDate: BOUGHT_ON, privateUseProportion: 0.25 };
    });
    const { book } = await readBack(product, await changed(files, files[0].name, { "Fixed Assets": writes }));
    const byRow = (list) => [...list].sort((a, b) => a.cost - b.cost);
    expect(byRow(book.fixedAssets.map(({ assetID: _id, ...asset }) => asset))).toEqual(expected);
  }, 120000);
});

describe("a ladder package opened as a book", () => {
  it.each(["l4", "l6", "l7"])(
    "%s keeps its vans and its cars",
    async (step) => {
      const { book, lines } = loadDiyaGlData(resolve(ROOT, "examples", "cheese-shop", step));
      const product = step === "l4" ? "se" : "ltd";
      const { book: back } = await readBack(
        product,
        (await saveWorkbookFiles(book, lines)).files.filter(({ name }) => name.endsWith(".xlsx")),
      );
      const kinds = (assets, kind) =>
        (assets ?? [])
          .filter((asset) => asset[kind])
          .map(({ cost }) => cost)
          .sort();
      expect(kinds(back.fixedAssets, "van")).toEqual(kinds(book.fixedAssets, "van"));
      expect(kinds(back.fixedAssets, "car")).toEqual(kinds(book.fixedAssets, "car"));
    },
    120000,
  );
});

// The name of an asset bought in the year, on the Schedule and on its purchase.
describe.each([
  ["se", "E"],
  ["ltd", "D"],
])("the name of an asset that the %s book buys", (product, purchasesColumn) => {
  const SUPPLIER = "Birch Tools Ltd";
  const purchase = (entryNumber, amount, lineItemComment) => ({
    entryNumber,
    sourceJournalID: "purchases",
    postingDate: BOUGHT_ON,
    accountMainID: "fixed-asset-purchases",
    amount,
    documentType: "invoice",
    detailComment: SUPPLIER,
    ...(lineItemComment && { lineItemComment }),
  });
  const SAW = purchase("E-1", 3250, "Table saw");
  const UNNAMED = purchase("E-2", 900);

  async function packageOf(lines) {
    const rateData = parseTOML(readFileSync(resolve(ROOT, "app", "data", `${RATES[product]}.toml`), "utf8"));
    const book = buildNewBook({ product, businessName: "Alder Joinery", yearEnd: "2027-03-31", vatRegistered: false }, rateData);
    return (await saveWorkbookFiles(book, lines)).files;
  }

  async function wordsIn(files, name, sheet, ref) {
    const zip = await JSZip.loadAsync(files.find((file) => file.name === name).bytes);
    const xml = await zip.file((await buildSheetMap(zip)).get(sheet)).async("string");
    return readCellValue(xml, ref, await loadSharedStrings(zip));
  }

  const namesOf = ({ lines, book }) => ({
    entries: lines.filter((line) => line.sourceJournalID === "purchases").map((line) => line.lineItemComment),
    register: book.fixedAssets.map((asset) => asset.description),
  });

  it("is in the Schedule's asset description, which has the supplier of an asset with no name", async () => {
    const files = await packageOf([SAW, UNNAMED]);
    expect(await wordsIn(files, "Fixedassets.xlsx", "Schedule", "C67")).toBe("Table saw");
    expect(await wordsIn(files, "Fixedassets.xlsx", "Schedule", "C68")).toBe(SUPPLIER);
    expect(await wordsIn(files, "Purchases.xlsx", "Jun", `${purchasesColumn}5`)).toBe("Table saw");
    expect(namesOf(await readBack(product, files))).toEqual({ entries: ["Table saw", undefined], register: ["Table saw", SUPPLIER] });
  }, 120000);

  it("comes from the Purchases sheet where the Schedule has the supplier", async () => {
    const files = await changed(await packageOf([SAW]), "Fixedassets.xlsx", { Schedule: { C67: SUPPLIER } });
    expect(namesOf(await readBack(product, files))).toEqual({ entries: ["Table saw"], register: [SUPPLIER] });
  }, 120000);

  it("comes from the Schedule where the Purchases sheet has none, and stays the Purchases sheet's own where it has one", async () => {
    const typed = { Schedule: { C67: "Panel saw" } };
    const unnamed = await changed(await packageOf([UNNAMED]), "Fixedassets.xlsx", typed);
    expect(namesOf(await readBack(product, unnamed)).entries).toEqual(["Panel saw"]);
    const named = await changed(await packageOf([SAW]), "Fixedassets.xlsx", typed);
    expect(namesOf(await readBack(product, named)).entries).toEqual(["Table saw"]);
  }, 120000);
});
