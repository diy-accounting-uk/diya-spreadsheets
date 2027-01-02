#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// build-layouts-lock.mjs — the lock and the fixtures of the workbook layouts
// that DIYA-GL reads (app/data/supported-versions.json).
//
// app/data/layouts.lock.json has, for each layout, every cell that the importer
// reads, the words beside it, and whether the package has a formula there.
// app/test/fixtures/layouts/<layout>.json is a small package of that layout: its
// sheet names, the cells that the importer reads and their words, with the
// figures of a made-up book. workbooksOfFixture() makes the workbooks of one.
//
// The importer itself says which cells it reads: the builder watches it read a
// small book and a book with a row in each list (app/test/helpers/layout-books.js).
//
// Usage:
//   node scripts/build-layouts-lock.mjs     after the importer reads another cell, or for a new layout
//
// It never moves a cell. Where a template has moved a cell that the lock has, it
// stops, names the cell and writes nothing: a moved cell is a new layout, with
// a new entry in supported-versions.json. The layouts that no template makes any
// more keep each entry and each fixture cell, and gain the cells that the
// importer reads since. The first lock of such a layout is made from today's
// package by app/test/helpers/older-packages.js and any-year-package.js.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import JSZip from "jszip";
import prettier from "prettier";
import { shiftFormula } from "../app/lib/cached-values.js";
import { guardWorkbookPackage, openWorkbookPackage, readBookSource } from "../app/lib/diya-gl-interchange.js";
import { saveWorkbookFiles } from "../app/lib/product-workbook.js";
import { PRODUCTS } from "../app/lib/products.js";
import { applyCellWrites } from "../app/lib/spreadsheet-runner.js";
import { AGREEMENT_FIGURES } from "../app/lib/workbook-agreement.js";
import { SUPPORTED_WORKBOOK_LAYOUTS, shownTab } from "../app/lib/workbook-layouts.js";
import { workbookSetFromZipBytes } from "../app/lib/workbook-set.js";
import { buildSheetMap, decodeXmlEntities, escapeXml, loadSharedStrings, readCellValue } from "../app/lib/xlsx-parts.js";
import { asAnyYearPackage } from "../app/test/helpers/any-year-package.js";
import { blankBook, FIXTURE_YEAR_ENDS, fullBook, smallBook, TYPED_WAGES } from "../app/test/helpers/layout-books.js";
import { OLDER_COMPANY, OLDER_SELF_EMPLOYED, OLDER_TAXI, rewrittenWorkbook } from "../app/test/helpers/older-packages.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LOCK_FILE = resolve(ROOT, "app", "data", "layouts.lock.json");
const FIXTURES = resolve(ROOT, "app", "test", "fixtures", "layouts");
const HUB = "Financialaccounts.xlsx";

export const BUILD_COMMAND = "node scripts/build-layouts-lock.mjs";

const POLICY =
  "A cell that DIYA-GL reads does not move and does not change its meaning. A moved cell is a new layout: give it a new entry in " +
  "app/data/supported-versions.json, with its reader and its fixture, and leave the entry of the older layout as it is. " +
  "A new figure gets a new cell.";

/** The layouts that DIYA-GL reads, newest first within a product. */
export const READ_LAYOUTS = SUPPORTED_WORKBOOK_LAYOUTS.filter(({ reads }) => reads);

/** The layout that today's templates make, by product. */
export const TODAYS_LAYOUTS = Object.fromEntries([...READ_LAYOUTS].reverse().map(({ product, id }) => [product, id]));

const isTodays = ({ id, product }) => TODAYS_LAYOUTS[product] === id;

// A product of one workbook names the file by its year end, so the lock calls it "*".
const fileKey = (product, file) => (PRODUCTS[product].MULTI_FILE ? file : "*");

// ============================================================================
// The packages
// ============================================================================

const BOOKS = { blank: blankBook, small: smallBook, full: fullBook };

/**
 * The workbooks of a made-up book on today's templates, by file name.
 * @param {string} product
 * @param {"blank"|"small"|"full"} kind
 * @param {{resources?: Object}} [options] - the loader of the templates
 * @returns {Promise<Object<string, Uint8Array>>}
 */
export async function todaysWorkbooks(product, kind, { resources } = {}) {
  const { book, lines } = BOOKS[kind](product);
  const { files } = await saveWorkbookFiles(book, lines, { resources });
  const workbooks = Object.fromEntries(files.filter(({ name }) => name.endsWith(".xlsx")).map(({ name, bytes }) => [name, bytes]));
  const wages = TYPED_WAGES[product];
  if (wages && kind !== "blank") workbooks[HUB] = await applyCellWrites(workbooks[HUB], { [wages.sheet]: wages.cells });
  return workbooks;
}

const only = (changes, ...files) => Object.fromEntries(files.map((file) => [file, changes[file]]));
const OLDER_TAXI_HEADING = { "*": { sheets: only(OLDER_TAXI["*"].sheets, "Fixed Assets") } };
const WITHOUT_LATER_SHEETS = only(OLDER_COMPANY, HUB, "Fixedassets.xlsx");

// What today's package loses or gets back to be a package of an older layout.
const OLDER_LAYOUTS = {
  "company-2026-09": { changes: WITHOUT_LATER_SHEETS },
  "company-2026-08": { changes: { ...WITHOUT_LATER_SHEETS, ...only(OLDER_COMPANY, "Purchases.xlsx") } },
  "company-2025": { changes: OLDER_COMPANY },
  "company-any": { changes: OLDER_COMPANY, isForAnyYear: true },
  "se-2024": { changes: OLDER_SELF_EMPLOYED },
  "se-2026-08": { changes: { ...OLDER_SELF_EMPLOYED, [HUB]: { sheets: only(OLDER_SELF_EMPLOYED[HUB].sheets, "Income Tax") } } },
  "taxi-2026-03": { changes: OLDER_TAXI_HEADING },
  "taxi-2024": { changes: OLDER_TAXI },
};

async function asLayout(layout, workbooks) {
  if (isTodays(layout)) return workbooks;
  const older = OLDER_LAYOUTS[layout.id];
  if (!older) throw new Error(`${layout.id} has no lock, and no way to make its package from today's: add it to OLDER_LAYOUTS`);
  const changed = {};
  for (const [name, bytes] of Object.entries(workbooks)) {
    const change = older.changes[fileKey(layout.product, name)];
    changed[name] = change ? await rewrittenWorkbook(bytes, change) : bytes;
  }
  return older.isForAnyYear ? asAnyYearPackage(changed, FIXTURE_YEAR_ENDS[layout.product]) : changed;
}

/** The workbooks as the one zip that a person opens. */
export async function zipOfWorkbooks(workbooks) {
  const zip = new JSZip();
  for (const [name, bytes] of Object.entries(workbooks)) zip.file(name, bytes);
  return zip.generateAsync({ type: "uint8array", compression: "STORE" });
}

/** A package read as every door reads it. */
export const readPackage = async (workbooks) => readBookSource(await zipOfWorkbooks(workbooks), "package.zip", { products: PRODUCTS });

// ============================================================================
// What the importer reads
// ============================================================================

const ONE_CELL = /r="([A-Z]+\d+)"/;
const ONE_COLUMN = /r="([A-Z]+)\(?\\d\+\)?"/;

/**
 * The cells that are read while a function runs. Every reader of the importer
 * finds a cell by a pattern with the address in it, so the patterns that are
 * run over the text of a sheet say which cells of it are read.
 * @param {Map<string, string[]>} sheetsByXml - the sheets that have a text, each as "file!tab"
 * @param {Function} run
 * @returns {Promise<Map<string, {cells: Set<string>, columns: Set<string>}>>} by "file!tab"
 */
async function readsDuring(sheetsByXml, run) {
  const reads = new Map();
  const exec = RegExp.prototype.exec;
  // A sheet is a megabyte of text, and one text is asked about many times in a row.
  let lastText;
  let lastSheets;
  const sheetsOf = (text) => {
    if (text !== lastText) [lastText, lastSheets] = [text, sheetsByXml.get(text) ?? []];
    return lastSheets;
  };
  const noted = (text, kind, address) => {
    for (const sheet of sheetsOf(text)) {
      if (!reads.has(sheet)) reads.set(sheet, { cells: new Set(), columns: new Set() });
      reads.get(sheet)[kind].add(address);
    }
  };
  RegExp.prototype.exec = function (text) {
    const { source } = this;
    if (source.includes('r="')) {
      const cell = exec.call(ONE_CELL, source)?.[1];
      const column = cell ? null : exec.call(ONE_COLUMN, source)?.[1];
      if (cell) noted(text, "cells", cell);
      if (column) noted(text, "columns", column);
    }
    return exec.call(this, text);
  };
  try {
    await run();
  } finally {
    RegExp.prototype.exec = exec;
  }
  return reads;
}

async function noteSheets(sheetsByXml, set, product) {
  for (const file of set.names()) {
    const zip = await set.zip(file);
    for (const [tab, path] of await buildSheetMap(zip)) {
      const xml = await zip.file(path).async("string");
      const address = `${fileKey(product, file)}!${shownTab(set, file, tab)}`;
      const known = sheetsByXml.get(xml) ?? [];
      if (!known.includes(address)) sheetsByXml.set(xml, [...known, address]);
    }
  }
}

/**
 * Every cell that the importer reads of a package, and the ones that the guard alone reads.
 * @param {string} product
 * @param {Object<string, Uint8Array>} workbooks
 * @returns {Promise<{all: Map, guard: Map}>} each as readsDuring gives it
 */
export async function readsOfPackage(product, workbooks) {
  const set = await workbookSetFromZipBytes(await zipOfWorkbooks(workbooks));
  const opened = await openWorkbookPackage(set);
  const sheetsByXml = new Map();
  await noteSheets(sheetsByXml, set, product);
  if (opened.set !== set) await noteSheets(sheetsByXml, opened.set, product);
  return {
    guard: await readsDuring(sheetsByXml, () => guardWorkbookPackage(opened)),
    all: await readsDuring(sheetsByXml, () => readPackage(workbooks)),
  };
}

// ============================================================================
// What a sheet has in a cell, and the words beside it
// ============================================================================

const columnNumber = (letters) => [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);
function columnLetters(number) {
  let letters = "";
  for (let rest = number; rest > 0; rest = Math.floor((rest - 1) / 26)) letters = String.fromCharCode(65 + ((rest - 1) % 26)) + letters;
  return letters;
}
function placeOf(cellRef) {
  const [, letters, row] = /^([A-Z]+)(\d+)$/.exec(cellRef);
  return { column: columnNumber(letters), row: Number(row) };
}
const refOf = ({ column, row }) => `${columnLetters(column)}${row}`;
const byPlace = (a, b) => placeOf(a).column - placeOf(b).column || placeOf(a).row - placeOf(b).row;

// The longest run of words that the lock keeps of one cell.
const WORDS_KEPT = 80;
// Words that the made-up book types in, which are no words of the package.
const TYPED_WORDS = new Set(
  Object.keys(FIXTURE_YEAR_ENDS).map((product) => blankBook(product).book.entityInformation.organizationIdentifier),
);

/** The cells of one sheet: value and formula by address. A formula that shares its text has it in full. */
function cellsOfSheet(xml, sharedStrings) {
  const cells = new Map();
  const masters = new Map();
  for (const [element, cellRef, attributes, content = ""] of xml.matchAll(/<c r="([A-Z]+\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const value = readCellValue(element, cellRef, sharedStrings);
    const [, formulaAttributes, escaped] = /<f([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/.exec(content) ?? [];
    const text = escaped === undefined ? undefined : decodeXmlEntities(escaped);
    let formula = text;
    const shared = /\bsi="(\d+)"/.exec(formulaAttributes ?? "")?.[1];
    if (shared !== undefined && text) masters.set(shared, { text, place: placeOf(cellRef) });
    if (shared !== undefined && !text) {
      const master = masters.get(shared);
      const at = placeOf(cellRef);
      // A cell that shares the text of a cell which was typed over is still a formula.
      formula = master ? shiftFormula(master.text, at.row - master.place.row, at.column - master.place.column) : "";
    }
    if (value === null && formula === undefined) continue;
    const isText = formula === undefined && /\bt="(s|inlineStr)"/.test(attributes);
    const isTextByFormula = formula !== undefined && typeof value === "string";
    cells.set(cellRef, {
      value,
      ...(formula !== undefined && { formula }),
      ...(isText && { isText }),
      ...(isTextByFormula && { isTextByFormula }),
    });
  }
  return cells;
}

/** The sheets of a package: {file: Map of tab to its cells}, with the lock's name of each file. */
async function sheetsOfPackage(product, workbooks) {
  const files = {};
  for (const [name, bytes] of Object.entries(workbooks)) {
    const zip = await JSZip.loadAsync(bytes);
    const sharedStrings = await loadSharedStrings(zip);
    const tabs = new Map();
    for (const [tab, path] of await buildSheetMap(zip)) tabs.set(tab, cellsOfSheet(await zip.file(path).async("string"), sharedStrings));
    files[fileKey(product, name)] = tabs;
  }
  return files;
}

const wordsIn = (cells, cellRef, kind = "isText") => {
  const cell = cells.get(cellRef);
  const words = cell?.[kind] ? String(cell.value).replace(/\s+/g, " ").trim() : "";
  return TYPED_WORDS.has(words) ? "" : words.slice(0, WORDS_KEPT);
};

// The cells of a sheet that have words, by kind, then by row and by column.
const wordedCells = new WeakMap();
function wordedCellsOf(cells) {
  if (!wordedCells.has(cells)) {
    const found = { isText: { rows: new Map(), columns: new Map() }, isTextByFormula: { rows: new Map(), columns: new Map() } };
    for (const [kind, { rows, columns }] of Object.entries(found)) {
      for (const cellRef of cells.keys()) {
        if (!wordsIn(cells, cellRef, kind)) continue;
        const at = placeOf(cellRef);
        rows.set(at.row, [...(rows.get(at.row) ?? []), at]);
        columns.set(at.column, [...(columns.get(at.column) ?? []), at]);
      }
    }
    wordedCells.set(cells, found);
  }
  return wordedCells.get(cells);
}

// The nearest words in one direction. A later month tab repeats its headings by
// formula, so those count where the tab has no words of its own.
function nearestLabel(cells, line, axis, cellPlace) {
  for (const kind of ["isText", "isTextByFormula"]) {
    const before = (wordedCellsOf(cells)[kind][line].get(cellPlace[axis === "row" ? "column" : "row"]) ?? []).filter(
      (at) => at[axis] < cellPlace[axis],
    );
    if (before.length > 0) return refOf(before.reduce((nearest, at) => (at[axis] > nearest[axis] ? at : nearest)));
  }
  return null;
}
const labelBeside = (cells, cellPlace) => nearestLabel(cells, "rows", "column", cellPlace);
const labelAbove = (cells, cellPlace) => nearestLabel(cells, "columns", "row", cellPlace);

/** The cells whose words say what a cell is: itself where it has words, or the ones to its left and above it. */
function labelsOf(cells, cellRef, { isInList = false } = {}) {
  if (wordsIn(cells, cellRef)) return [cellRef];
  const place = placeOf(cellRef);
  return [isInList ? null : labelBeside(cells, place), labelAbove(cells, place)].filter(Boolean);
}

function describedCell(cells, cellRef, options) {
  return {
    is: cells.get(cellRef)?.formula === undefined ? "typed" : "formula",
    words: labelsOf(cells, cellRef, options)
      .map((label) => wordsIn(cells, label) || wordsIn(cells, label, "isTextByFormula"))
      .join(" | "),
  };
}

// ============================================================================
// The lock of one layout
// ============================================================================

// A list on a sheet is read down whole columns, whatever rows a person filled.
// The lock has each of its columns from the first row down, and the formulas in them.
const isInLists = ({ lists }, cellRef) => lists.size > 0 && placeOf(cellRef).row >= [...lists.values()][0].row;

// The first row that a person types an entry in, on each sheet that the importer reads down whole columns.
function firstRowOfLists(product, file, tab) {
  if (PRODUCTS[product].MULTI_FILE) return ["Sales.xlsx", "Purchases.xlsx"].includes(file) ? 5 : 6;
  return product === "bst" && tab.startsWith("Sales") ? 4 : 5;
}

function lockedSheet(cells, { cells: read, columns }, firstListRow) {
  const sheet = { cells: new Map(), lists: new Map() };
  const firstRow = columns.size > 0 ? firstListRow : Infinity;
  const isInAList = (cellRef) => placeOf(cellRef).row >= firstRow;
  const listColumns = new Set([...columns, ...[...read].filter(isInAList).map((cellRef) => cellRef.replace(/\d+$/, ""))]);
  for (const column of [...listColumns].sort((a, b) => columnNumber(a) - columnNumber(b))) {
    sheet.lists.set(column, { row: firstRow, words: describedCell(cells, `${column}${firstRow}`, { isInList: true }).words });
  }
  for (const cellRef of read) if (!isInAList(cellRef)) sheet.cells.set(cellRef, describedCell(cells, cellRef));
  for (const cellRef of formulasInLists(cells, sheet)) sheet.cells.set(cellRef, describedCell(cells, cellRef, { isInList: true }));
  return sheet;
}

const formulasInLists = (cells, { lists }) =>
  [...cells]
    .filter(
      ([cellRef, { formula }]) =>
        formula !== undefined && placeOf(cellRef).row >= (lists.get(cellRef.replace(/\d+$/, ""))?.row ?? Infinity),
    )
    .map(([cellRef]) => cellRef);

function mergedReads(...recorded) {
  const merged = new Map();
  for (const reads of recorded) {
    for (const [sheet, { cells, columns }] of reads) {
      const known = merged.get(sheet) ?? { cells: new Set(), columns: new Set() };
      merged.set(sheet, { cells: new Set([...known.cells, ...cells]), columns: new Set([...known.columns, ...columns]) });
    }
  }
  return merged;
}

/** The lock of a package, as file, then tab, then {cells, lists}. */
function lockOfReads(product, sheets, reads) {
  const files = {};
  for (const [address, read] of reads) {
    const [file, tab] = address.split("!");
    (files[file] ??= {})[tab] = lockedSheet(sheets[file].get(tab), read, firstRowOfLists(product, file, tab));
  }
  return files;
}

// ── as JSON ──

function rangesOf(cellRefs) {
  const runs = [];
  for (const cellRef of [...cellRefs].sort(byPlace)) {
    const { column, row } = placeOf(cellRef);
    const run = runs.at(-1);
    if (run && run.column === column && run.last === row - 1) run.last = row;
    else runs.push({ column, first: row, last: row });
  }
  return runs
    .map(({ column, first, last }) =>
      first === last ? refOf({ column, row: first }) : `${refOf({ column, row: first })}:${refOf({ column, row: last })}`,
    )
    .join(" ");
}

function cellsOfRanges(ranges) {
  return ranges.split(" ").flatMap((range) => {
    const [first, last] = range.split(":").map(placeOf);
    if (!last) return [range];
    return Array.from({ length: last.row - first.row + 1 }, (_, index) => refOf({ column: first.column, row: first.row + index }));
  });
}

const LIST_COLUMN = /^([A-Z]+)(\d+):\1$/;

function entriesOfSheet({ cells, lists }) {
  const groups = new Map();
  for (const [cellRef, { is, words }] of cells) {
    const key = JSON.stringify([is, words]);
    groups.set(key, [...(groups.get(key) ?? []), cellRef]);
  }
  const alone = [...groups].map(([key, cellRefs]) => {
    const [is, words] = JSON.parse(key);
    return { cells: rangesOf(cellRefs), is, words };
  });
  const firstOf = ({ cells: ranges }) => /^[A-Z]+\d+/.exec(ranges)[0];
  return [
    ...[...lists].map(([column, { row, words }]) => ({ cells: `${column}${row}:${column}`, is: "typed", words })),
    ...alone.sort((a, b) => byPlace(firstOf(a), firstOf(b))),
  ];
}

// The tabs of a year that have the same entries are written once, under all their names.
function asJson(files) {
  const json = {};
  for (const [file, tabs] of Object.entries(files)) {
    const byEntries = new Map();
    for (const [tab, sheet] of Object.entries(tabs)) {
      const entries = JSON.stringify(entriesOfSheet(sheet));
      byEntries.set(entries, [...(byEntries.get(entries) ?? []), tab]);
    }
    json[file] = Object.fromEntries([...byEntries].map(([entries, names]) => [names.join(", "), JSON.parse(entries)]));
  }
  return json;
}

function ofJson(json) {
  const files = {};
  for (const [file, groups] of Object.entries(json)) {
    files[file] = {};
    for (const [names, entries] of Object.entries(groups)) {
      for (const tab of names.split(", ")) {
        const sheet = { cells: new Map(), lists: new Map() };
        for (const { cells, is, words } of entries) {
          const list = LIST_COLUMN.exec(cells);
          if (list) sheet.lists.set(list[1], { row: Number(list[2]), words });
          else for (const cellRef of cellsOfRanges(cells)) sheet.cells.set(cellRef, { is, words });
        }
        files[file][tab] = sheet;
      }
    }
  }
  return files;
}

/** The lock as it is committed: {layout: {file: {tabs: [{cells, is, words}]}}}. */
export const committedLock = () => (existsSync(LOCK_FILE) ? JSON.parse(readFileSync(LOCK_FILE, "utf8")) : {});

// ============================================================================
// Where a template and the lock part
// ============================================================================

const place = (layoutId, file, tab, cellRef) =>
  `${file === "*" ? "" : `${file}, `}sheet "${tab}"${cellRef ? `, cell ${cellRef}` : ""}, of layout ${layoutId}`;
const inWords = ({ is, words }) => `${is === "formula" ? "a formula" : "a typed cell"} with the words "${words}"`;
const isSame = (a, b) => a.is === b.is && a.words === b.words;

const ROWS_SEARCHED = 12;
const COLUMNS_SEARCHED = 4;

/** Where the words of a cell went: the nearest cell that now has them, or null. */
function movedTo(cells, cellRef, described) {
  if (!described.words) return null;
  const from = placeOf(cellRef);
  const near = [];
  for (let down = -ROWS_SEARCHED; down <= ROWS_SEARCHED; down++) {
    for (let across = -COLUMNS_SEARCHED; across <= COLUMNS_SEARCHED; across++) near.push({ down, across });
  }
  near.sort((a, b) => Math.abs(a.down) + Math.abs(a.across) - Math.abs(b.down) - Math.abs(b.across));
  for (const { down, across } of near) {
    const to = { column: from.column + across, row: from.row + down };
    if ((down || across) && to.column > 0 && to.row > 0 && isSame(describedCell(cells, refOf(to)), described)) return refOf(to);
  }
  return null;
}

/**
 * Each cell of a layout's lock that a package has somewhere else, or with other words or another kind.
 * @param {string} layoutId
 * @param {Object<string, Uint8Array>} workbooks - the package of a book with no entries
 * @param {Object} [lock] - as committedLock gives it
 * @returns {Promise<string[]>} what to tell the person who changed the template; empty where nothing moved
 */
export async function movedCells(layoutId, workbooks, lock = committedLock()) {
  const { product } = READ_LAYOUTS.find(({ id }) => id === layoutId);
  const sheets = await sheetsOfPackage(product, workbooks);
  const faults = [];
  for (const [file, tabs] of Object.entries(ofJson(lock[layoutId]))) {
    for (const [tab, sheet] of Object.entries(tabs)) {
      const cells = sheets[file]?.get(tab);
      if (!cells) {
        faults.push(`${place(layoutId, file, tab)}: the lock has this sheet and the template does not.`);
        continue;
      }
      const moved = (cellRef, locked, found) => {
        const to = movedTo(cells, cellRef, locked);
        faults.push(
          `${place(layoutId, file, tab, cellRef)}: the lock has ${inWords(locked)}, and the template has ${inWords(found)}.` +
            (to ? ` Those words are beside ${to} now.` : ""),
        );
      };
      for (const [column, { row, words }] of sheet.lists) {
        const found = { is: "typed", words: describedCell(cells, `${column}${row}`, { isInList: true }).words };
        if (found.words !== words) moved(`${column}${row}`, { is: "typed", words }, found);
      }
      for (const [cellRef, locked] of sheet.cells) {
        if (locked.is === "absent") continue;
        const found = describedCell(cells, cellRef, { isInList: isInLists(sheet, cellRef) });
        if (!isSame(locked, found)) moved(cellRef, locked, found);
      }
      for (const cellRef of formulasInLists(cells, sheet)) {
        if (!sheet.cells.has(cellRef)) {
          faults.push(`${place(layoutId, file, tab, cellRef)}: the template has a formula where the lock has a cell to type in.`);
        }
      }
    }
  }
  return faults.length > 0 ? [...faults, POLICY] : [];
}

/** Whether the lock of a sheet has a cell that is read. */
const isLocked = (sheet, cellRef) =>
  sheet.cells.has(cellRef) || (sheet.lists.has(cellRef.replace(/\d+$/, "")) && isInLists(sheet, cellRef));

/**
 * Each cell that the importer reads and the lock of its layout does not have.
 * @param {string} layoutId
 * @param {Map} reads - from readsOfPackage
 * @param {Object} [lock]
 * @returns {string[]}
 */
export function unlockedReads(layoutId, reads, lock = committedLock()) {
  const files = ofJson(lock[layoutId] ?? {});
  const faults = [];
  for (const [address, { cells, columns }] of reads) {
    const [file, tab] = address.split("!");
    const sheet = files[file]?.[tab] ?? { cells: new Map(), lists: new Map() };
    const missing = [
      ...[...cells].filter((cellRef) => !isLocked(sheet, cellRef)),
      ...[...columns].filter((column) => !sheet.lists.has(column)),
    ];
    for (const cellRef of missing) {
      faults.push(`${place(layoutId, file, tab, cellRef)}: the importer reads it and the lock does not have it. Run ${BUILD_COMMAND}.`);
    }
  }
  return faults;
}

// ============================================================================
// The fixture of one layout
// ============================================================================

// The figures of the accounts stand as the package was saved with them. The
// sums that give them read cells that a fixture does not have.
const FIGURES = new Set(
  Object.entries(AGREEMENT_FIGURES).flatMap(([product, figures]) => figures.map(([, sheet, cell]) => `${product}!${sheet}!${cell}`)),
);

// A takings tab has a row for each day, and its first weeks say all that the later ones do.
const TAKINGS_TAB = /^Sales/;
const TAKINGS_ROWS_KEPT = 18;

function fixtureCells(product, tab, cells, labelled, sheet) {
  const kept = new Set();
  const isKept = (cellRef) => !(product === "taxi" && TAKINGS_TAB.test(tab) && placeOf(cellRef).row > TAKINGS_ROWS_KEPT);
  const keep = (cellRef, options) => {
    if (!isKept(cellRef)) return;
    kept.add(cellRef);
    for (const label of labelsOf(labelled, cellRef, options)) kept.add(label);
  };
  for (const [column, { row }] of sheet.lists) keep(`${column}${row}`, { isInList: true });
  for (const [cellRef, { is }] of sheet.cells) if (is !== "absent" && !isInLists(sheet, cellRef)) keep(cellRef);
  for (const [cellRef, { formula }] of cells) {
    if (sheet.lists.has(cellRef.replace(/\d+$/, "")) && isInLists(sheet, cellRef) && isLastRowOrTyped(cells, cellRef, formula))
      keep(cellRef, { isInList: true });
  }

  const contents = {};
  for (const cellRef of [...kept].sort(byRow)) {
    const cell = cells.get(cellRef);
    if (!cell) continue;
    const isFigure = FIGURES.has(`${product}!${tab}!${cellRef}`);
    contents[cellRef] = cell.formula === undefined || isFigure ? cell.value : { f: cell.formula, v: cell.value };
  }
  return contents;
}

// A list keeps the rows that a person filled, with their formulas, and the total under it.
function isLastRowOrTyped(cells, cellRef, formula) {
  if (formula === undefined || /^SUM\(/i.test(formula)) return true;
  const { row } = placeOf(cellRef);
  return ["A", "O", "L", "S", "P"].some(
    (column) => typeof cells.get(`${column}${row}`)?.value === "number" && !cells.get(`${column}${row}`).formula,
  );
}

function fixtureOf(layout, sheets, labelSheets, lockFiles, names) {
  const files = {};
  for (const name of names) {
    const key = fileKey(layout.product, name);
    files[name] = {};
    for (const [tab, cells] of sheets[key]) {
      const sheet = lockFiles[key]?.[tab];
      files[name][tab] = sheet ? fixtureCells(layout.product, tab, cells, labelSheets[key].get(tab), sheet) : {};
    }
  }
  return { layout: layout.id, product: layout.product, yearEnd: FIXTURE_YEAR_ENDS[layout.product], files };
}

const fixturePath = (layoutId) => resolve(FIXTURES, `${layoutId}.json`);

/** The fixture of a layout: {layout, product, yearEnd, files: {name: {tab: {cell: value or {f, v}}}}}. */
export const fixtureOfLayout = (layoutId) => JSON.parse(readFileSync(fixturePath(layoutId), "utf8"));

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";

function cellXml(cellRef, content) {
  const isFormula = content !== null && typeof content === "object";
  const value = isFormula ? content.v : content;
  const formula = isFormula ? `<f>${escapeXml(content.f)}</f>` : "";
  if (value === null) return `<c r="${cellRef}">${formula}</c>`;
  if (typeof value === "number") return `<c r="${cellRef}">${formula}<v>${value}</v></c>`;
  if (typeof value === "boolean") return `<c r="${cellRef}" t="b">${formula}<v>${value ? 1 : 0}</v></c>`;
  if (isFormula) return `<c r="${cellRef}" t="${/^#\S+[!?A]$/.test(value) ? "e" : "str"}">${formula}<v>${escapeXml(value)}</v></c>`;
  return `<c r="${cellRef}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
}

function sheetXml(contents) {
  const rows = new Map();
  for (const [cellRef, content] of Object.entries(contents)) {
    const { row } = placeOf(cellRef);
    rows.set(row, [...(rows.get(row) ?? []), cellXml(cellRef, content)]);
  }
  const body = [...rows].map(([row, cells]) => `<row r="${row}">${cells.join("")}</row>`).join("");
  return `${XML}<worksheet xmlns="${MAIN}"><sheetData>${body}</sheetData></worksheet>`;
}

async function workbookOf(tabs) {
  const zip = new JSZip();
  const names = Object.keys(tabs);
  const each = (template) => names.map((name, index) => template(escapeXml(name), index + 1)).join("");
  zip.file(
    "[Content_Types].xml",
    `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      `${each((_, number) => `<Override PartName="/xl/worksheets/sheet${number}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)}</Types>`,
  );
  zip.file(
    "_rels/.rels",
    `${XML}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  );
  zip.file(
    "xl/workbook.xml",
    `${XML}<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheets>${each((name, number) => `<sheet name="${name}" sheetId="${number}" r:id="rId${number}"/>`)}</sheets></workbook>`,
  );
  zip.file(
    "xl/_rels/workbook.xml.rels",
    `${XML}<Relationships xmlns="${PACKAGE}/relationships">${each((_, number) => `<Relationship Id="rId${number}" Type="${OFFICE}/worksheet" Target="worksheets/sheet${number}.xml"/>`)}</Relationships>`,
  );
  for (const [index, name] of names.entries()) zip.file(`xl/worksheets/sheet${index + 1}.xml`, sheetXml(tabs[name]));
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

/** The workbooks of a fixture, by file name, made in memory. */
export async function workbooksOfFixture({ files }) {
  const workbooks = {};
  for (const [name, tabs] of Object.entries(files)) workbooks[name] = await workbookOf(tabs);
  return workbooks;
}

// ============================================================================
// The build
// ============================================================================

// An older layout keeps what it has. A cell that only the guard has come to read
// is written as absent and stays out of its fixture, because nobody has seen an
// older package with that heading.
function withNewReads(known, found, guardAlone) {
  const added = [];
  for (const [file, tabs] of Object.entries(found)) {
    for (const [tab, sheet] of Object.entries(tabs)) {
      const kept = ((known[file] ??= {})[tab] ??= { cells: new Map(), lists: new Map() });
      for (const [column, list] of sheet.lists) {
        if (kept.lists.has(column)) continue;
        kept.lists.set(column, list);
        added.push(`${file}!${tab}!${column}${list.row}:${column}`);
      }
      for (const [cellRef, described] of sheet.cells) {
        if (isLocked(kept, cellRef)) continue;
        const isGuarded = guardAlone(`${file}!${tab}`, cellRef);
        kept.cells.set(cellRef, isGuarded ? { is: "absent", words: "" } : described);
        added.push(`${file}!${tab}!${cellRef}${isGuarded ? " (absent: the guard alone asks for it)" : ""}`);
      }
    }
  }
  return added;
}

// A cell that was added brings itself to the fixture, and a list column each of its cells.
function withAddedCells(fixture, built, added) {
  const grown = new Set();
  for (const address of added) {
    const [key, tab, cellRef] = address.split("!");
    const name = Object.keys(built.files).find((file) => fileKey(built.product, file) === key);
    const contents = built.files[name][tab] ?? {};
    const [, column, firstRow] = LIST_COLUMN.exec(cellRef) ?? [];
    const isAdded = (candidate) =>
      column ? candidate.replace(/\d+$/, "") === column && placeOf(candidate).row >= Number(firstRow) : candidate === cellRef;
    const sheet = (fixture.files[name][tab] ??= {});
    for (const candidate of Object.keys(contents).filter(isAdded)) sheet[candidate] ??= contents[candidate];
    grown.add(fixture.files[name]);
  }
  for (const tabs of grown) for (const [tab, contents] of Object.entries(tabs)) tabs[tab] = inReadingOrder(contents);
  return fixture;
}

const byRow = (a, b) => placeOf(a).row - placeOf(b).row || placeOf(a).column - placeOf(b).column;
const inReadingOrder = (contents) =>
  Object.fromEntries(
    Object.keys(contents)
      .sort(byRow)
      .map((cellRef) => [cellRef, contents[cellRef]]),
  );

async function builtLayout(layout, today, lock) {
  const [blank, small, full] = await Promise.all(["blank", "small", "full"].map((kind) => asLayout(layout, today[kind])));
  if (isTodays(layout) && lock[layout.id]) {
    const moved = await movedCells(layout.id, blank, lock);
    if (moved.length > 0) throw new Error(moved.join("\n"));
  }
  const readSmall = await readsOfPackage(layout.product, small);
  const readFull = await readsOfPackage(layout.product, full);
  const reads = mergedReads(readSmall.all, readFull.all);
  const labelSheets = await sheetsOfPackage(layout.product, blank);
  const found = lockOfReads(layout.product, labelSheets, reads);
  const built = fixtureOf(layout, await sheetsOfPackage(layout.product, small), labelSheets, found, Object.keys(small));
  if (isTodays(layout) || !lock[layout.id]) return { lock: asJson(found), fixture: built, added: [] };

  const known = ofJson(lock[layout.id]);
  const guard = readSmall.guard;
  const added = withNewReads(known, found, (address, cellRef) => guard.get(address)?.cells.has(cellRef) ?? false);
  return { lock: asJson(known), fixture: withAddedCells(fixtureOfLayout(layout.id), built, added), added };
}

/** Each layout's lock and fixture, built from today's templates and what is committed. */
export async function buildLayouts(lock = committedLock()) {
  const built = {};
  for (const product of Object.keys(TODAYS_LAYOUTS)) {
    const today = {};
    for (const kind of Object.keys(BOOKS)) today[kind] = await todaysWorkbooks(product, kind);
    for (const layout of READ_LAYOUTS.filter((candidate) => candidate.product === product))
      built[layout.id] = await builtLayout(layout, today, lock);
  }
  return Object.fromEntries(READ_LAYOUTS.map(({ id }) => [id, built[id]]));
}

async function writeJson(path, value) {
  const options = await prettier.resolveConfig(path);
  writeFileSync(path, await prettier.format(JSON.stringify(value), { ...options, parser: "json" }));
}

async function main() {
  const built = await buildLayouts();
  mkdirSync(FIXTURES, { recursive: true });
  await writeJson(LOCK_FILE, Object.fromEntries(Object.entries(built).map(([id, { lock }]) => [id, lock])));
  for (const [id, { fixture, added }] of Object.entries(built)) {
    await writeJson(fixturePath(id), fixture);
    console.log(`${id}: locked${added.length > 0 ? `. Cells added (${added.length}):\n  ${added.join("\n  ")}` : ""}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
