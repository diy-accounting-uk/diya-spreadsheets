#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// build-formulas-added-later.mjs — writes app/data/formulas-added-later.json,
// the formulas of today's templates that older packages were given out
// without. The overtype sidecar (app/lib/overtype-sidecar.js) reads the file,
// so that a formula an older package never had does not count as one that a
// person typed over or cleared.
//
// The input is a folder of untouched packages, one zip for each set of
// templates that was given out, named <product>-<...>.zip (bst, taxi, se, ltd).
// They sort oldest first by name, and a product's packages count from 1 in that
// order. Every formula of today's templates that the same packages lack is one
// group:
//
//   missingFrom -- the numbers of the packages that have none of the group
//   formulas    -- { file: { sheet: "cell ranges, separated by spaces" } },
//                  "*" for the one workbook of a single-file product, and the
//                  Company's month tabs under the names a March year end has
//
// A template that gains a formula makes the package before it an older one: add
// that package to the folder, then run this script.
//
// Usage:
//   node scripts/build-formulas-added-later.mjs --packages <folder>
//   node scripts/build-formulas-added-later.mjs --packages <folder> --check

import { readFileSync, readdirSync, writeFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { parseArgs } from "util";
import JSZip from "jszip";
import { parse as parseTOML } from "smol-toml";
import { isSeInputCell, SE_TEMPLATES } from "../app/lib/anchors/se.js";
import { isTaxiInputCell } from "../app/lib/anchors/taxi.js";
import { fromExcelSerial, generateSpreadsheet } from "../app/lib/generator.js";
import { monthTabOrder } from "../app/lib/ltd-layout.js";
import { BST_TEMPLATE_PATH, ltdOvertypeBaseline } from "../app/lib/overtype-sidecar.js";
import { buildSheetMap, loadSharedStrings, readCellValue } from "../app/lib/spreadsheet-runner.js";
import { colToNum, numToCol, parseCellRef, workbookFormulaMap } from "../app/lib/template-formula-map.js";
import { workbookSetFromZipBytes } from "../app/lib/workbook-set.js";
import { SCHEMA_PRODUCT_NAMES, isBstInputCell } from "../app/lib/xlsx-exporter.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT = resolve(ROOT, "app", "data", "formulas-added-later.json");
const TEMPLATES = resolve(ROOT, "app", "templates");
const PRODUCTS = ["bst", "taxi", "se", "ltd"];
const SINGLE_WORKBOOK = "*";

// The Admin cell each package states its year end in.
const YEAR_END_CELLS = { bst: "B17", taxi: "B17", se: "B17", ltd: "F21" };

async function yearEndOf(set, product) {
  const file = set.names().length === 1 ? set.names()[0] : "Financialaccounts.xlsx";
  const zip = await set.zip(file);
  const xml = await zip.file((await buildSheetMap(zip)).get("Admin")).async("string");
  const serial = readCellValue(xml, YEAR_END_CELLS[product], await loadSharedStrings(zip));
  if (typeof serial !== "number") throw new Error(`A ${product} package states no year end in Admin!${YEAR_END_CELLS[product]}`);
  return fromExcelSerial(serial).toISOString().slice(0, 10);
}

// Today's templates as a package of that year end is made from them:
// { [file]: workbook bytes or its open zip }, and which of their cells are a person's to fill.
async function templatesToday(product, yearEnd) {
  if (product === "bst") {
    return {
      files: { [SINGLE_WORKBOOK]: readFileSync(resolve(ROOT, "app", BST_TEMPLATE_PATH)) },
      isInputCell: (file, sheet, cell) => isBstInputCell(sheet, cell),
    };
  }
  if (product === "se") {
    const paths = Object.entries(SE_TEMPLATES);
    return {
      files: Object.fromEntries(paths.map(([file, path]) => [file, readFileSync(resolve(ROOT, "app", path))])),
      isInputCell: isSeInputCell,
    };
  }
  if (product === "taxi") {
    const meta = parseTOML(readFileSync(resolve(TEMPLATES, "taxi", "meta.toml"), "utf8"));
    const endYear = Number(yearEnd.slice(0, 4));
    const taxData = parseTOML(readFileSync(resolve(ROOT, "app", "data", `se-${endYear - 1}-${endYear}.toml`), "utf8"));
    const template = readFileSync(resolve(TEMPLATES, "taxi", meta.template.spreadsheet));
    return {
      files: { [SINGLE_WORKBOOK]: await generateSpreadsheet(template, taxData, meta.sheets) },
      isInputCell: (file, sheet, cell) => isTaxiInputCell(sheet, cell),
    };
  }
  const end = new Date(yearEnd);
  const book = {
    entityInformation: { "diya-gl:product": SCHEMA_PRODUCT_NAMES.ltd },
    documentInfo: { periodCoveredStart: new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 11, 1)), periodCoveredEnd: end },
  };
  const { templates, isInputCell } = await ltdOvertypeBaseline(book);
  const files = {};
  for (const [file, { load }] of Object.entries(templates)) files[file] = await load();
  return { files, isInputCell };
}

// A Company month tab under the name it has for a March year end, which is the
// template's own. Any other sheet keeps its name.
function templateTab(product, yearEnd, sheet) {
  if (product !== "ltd") return sheet;
  return monthTabOrder(3)[monthTabOrder(Number(yearEnd.slice(5, 7))).indexOf(sheet)] ?? sheet;
}

// Cells as the fewest ranges a plain sweep finds: runs down each column, then
// neighbouring columns with the same run as one range.
function rangesOf(cells) {
  const rowsByColumn = new Map();
  for (const cell of cells) {
    const { col, row } = parseCellRef(cell);
    if (!rowsByColumn.has(colToNum(col))) rowsByColumn.set(colToNum(col), []);
    rowsByColumn.get(colToNum(col)).push(row);
  }
  const blocks = [];
  for (const [column, rows] of [...rowsByColumn].sort(([a], [b]) => a - b)) {
    const runs = [];
    for (const row of rows.sort((a, b) => a - b)) {
      if (runs.at(-1)?.last === row - 1) runs.at(-1).last = row;
      else runs.push({ first: row, last: row });
    }
    for (const { first, last } of runs) {
      const beside = blocks.find((block) => block.right === column - 1 && block.first === first && block.last === last);
      if (beside) beside.right = column;
      else blocks.push({ left: column, right: column, first, last });
    }
  }
  return blocks
    .sort((a, b) => a.first - b.first || a.left - b.left)
    .map(({ left, right, first, last }) => {
      const from = `${numToCol(left)}${first}`;
      const to = `${numToCol(right)}${last}`;
      return from === to ? from : `${from}:${to}`;
    })
    .join(" ");
}

// The groups of one product, from the paths of its packages, oldest first: the
// group that most packages lack comes first.
export async function groupsOf(product, packages) {
  if (packages.length === 0) throw new Error(`The folder holds no ${product} package`);
  const sets = [];
  for (const path of packages) sets.push(await workbookSetFromZipBytes(readFileSync(path)));
  const yearEnds = [...new Set(await Promise.all(sets.map((set) => yearEndOf(set, product))))];
  if (yearEnds.length > 1) throw new Error(`The ${product} packages have more than one year end: ${yearEnds.join(", ")}`);
  const [yearEnd] = yearEnds;
  const { files, isInputCell } = await templatesToday(product, yearEnd);

  const uploads = [];
  for (const set of sets) {
    const formulas = {};
    for (const name of set.names())
      formulas[files[SINGLE_WORKBOOK] ? SINGLE_WORKBOOK : name] = await workbookFormulaMap(await set.zip(name));
    uploads.push(formulas);
  }

  const byPackages = new Map();
  for (const [file, bytes] of Object.entries(files)) {
    for (const [sheet, formulas] of await workbookFormulaMap(bytes instanceof JSZip ? bytes : await JSZip.loadAsync(bytes))) {
      for (const cell of formulas.keys()) {
        if (isInputCell(file, sheet, cell)) continue;
        const missingFrom = uploads.flatMap((upload, index) => (upload[file]?.get(sheet)?.has(cell) ? [] : [index + 1]));
        if (missingFrom.length === 0) continue;
        const key = missingFrom.join(" ");
        if (!byPackages.has(key)) byPackages.set(key, { missingFrom, cells: {} });
        const { cells } = byPackages.get(key);
        ((cells[file] ??= {})[templateTab(product, yearEnd, sheet)] ??= []).push(cell);
      }
    }
  }
  return [...byPackages.values()]
    .sort((a, b) => b.missingFrom.length - a.missingFrom.length || (a.missingFrom.join() < b.missingFrom.join() ? -1 : 1))
    .map(({ missingFrom, cells }) => ({
      missingFrom,
      formulas: Object.fromEntries(
        Object.entries(cells).map(([file, sheets]) => [
          file,
          Object.fromEntries(Object.entries(sheets).map(([sheet, refs]) => [sheet, rangesOf(refs)])),
        ]),
      ),
    }));
}

async function main() {
  const { values } = parseArgs({ options: { packages: { type: "string" }, check: { type: "boolean", default: false } } });
  if (!values.packages) throw new Error("Usage: node scripts/build-formulas-added-later.mjs --packages <folder> [--check]");
  const names = readdirSync(values.packages)
    .filter((name) => name.endsWith(".zip"))
    .sort();

  const formulasAddedLater = {};
  for (const product of PRODUCTS) {
    const packages = names.filter((name) => name.startsWith(`${product}-`)).map((name) => resolve(values.packages, name));
    formulasAddedLater[product] = await groupsOf(product, packages);
    console.log(`${product}: ${formulasAddedLater[product].length} groups from ${packages.length} packages`);
  }
  const text = `${JSON.stringify(formulasAddedLater, null, 2)}\n`.replace(
    /\[\s+([\d,\s]+?)\s+\]/g,
    (_, list) => `[${list.split(/,\s*/).join(", ")}]`,
  );

  if (values.check) {
    if (readFileSync(OUTPUT, "utf8") !== text) {
      console.error("app/data/formulas-added-later.json is not what these packages and today's templates give");
      process.exitCode = 1;
    }
    return;
  }
  writeFileSync(OUTPUT, text);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
