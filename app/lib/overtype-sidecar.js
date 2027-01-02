// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// overtype-sidecar.js — which of the template's own sums a customer typed
// over in their copy.
//
// A workbook the customer downloaded from this site is the template with
// their figures in it. Every cell the template computes should still compute
// in their copy; where one arrives carrying a value and no formula, the
// customer replaced the sum with a number they typed. That number then feeds
// everything downstream, and nothing on the sheet says so. The sidecar is
// that record, as data, keyed sheet!cell for a single workbook and
// file!sheet!cell for a package of more than one.
//
// Two things it deliberately does not call an overtype:
//
//   - A cell an extractor reads its input from. The BST template prints a
//     prompt formula in several of these -- PurchasesApr!E6 ships
//     IF((G6<>0),"Enter Letter"," ") -- so the customer entering their
//     expense code there replaces a formula by design. isBstInputCell()
//     in app/lib/xlsx-exporter.js is the one list of those cells for BST,
//     the same list the extractors read through; options.isInputCell is
//     the per-product version a caller supplies for any other product.
//   - Anything on a sheet the upload does not have. A missing sheet is the
//     anchor guard's finding (app/lib/anchors/run.js), reported by name
//     before any of this runs, not a hundred cell entries here.
//   - A formula that came into the template after the upload was made. A
//     workbook that never had the sum has lost nothing.
//     app/data/formulas-added-later.json lists those formulas in groups, each
//     of which came in together (see addedAfter() below).
//
// A cell the template computes that the upload has dropped altogether gets
// an entry too, kind "cleared" -- the sheet is just as short of that
// computation as if it had been typed over, and the same diff finds it.

import JSZip from "jszip";
import { parse as parseTOML } from "smol-toml";
import { nodeResourceLoader } from "./app-resources.js";
import { isLtdInputCell } from "./anchors/ltd.js";
import { isSeInputCell, SE_TEMPLATES } from "./anchors/se.js";
import { isTaxiInputCell } from "./anchors/taxi.js";
import { applyYearEndSequence, generateSpreadsheet } from "./generator.js";
import { monthTabOrder } from "./ltd-layout.js";
import { loadTaxDataForBook, taxYearFileName } from "./product-workbook.js";
import { buildSheetMap, loadSharedStrings, readCellValue } from "./spreadsheet-runner.js";
import { formulaCells, parseCells, rangeCells, workbookFormulaMap, sortCellRefs } from "./template-formula-map.js";
import { shownTab, typedCellsOf } from "./workbook-layouts.js";
import { isBstInputCell } from "./xlsx-exporter.js";
import FORMULAS_ADDED_LATER from "../data/formulas-added-later.json" with { type: "json" };
import { cellLabels as bstCellLabels } from "../products/bst.js";

// The workbook every Basic Sole Trader package a customer can download is
// generated from. Its formulas are the baseline an upload is read against:
// a sweep of every packages/GB Accounts Basic Sole Trader */ workbook, 2021
// through 2027, finds all 64,252 of the template's formula cells still
// carrying their formulas, so one template covers every shipped year.
export const BST_TEMPLATE_PATH = "templates/bst/bst-excel.xlsx";

// The default a caller gets when it passes no templates map at all: the one
// workbook a single-file product's set carries, keyed "*" the way an anchor
// table keys a single-workbook entry.
const BST_TEMPLATES = { "*": BST_TEMPLATE_PATH };

// The default isInputCell for a caller that passes none: BST's own
// predicate, which takes no file, wrapped to the three-argument shape every
// other product's predicate carries.
function defaultIsInputCell(file, sheet, cellRef) {
  return isBstInputCell(sheet, cellRef);
}

const HUB_WORKBOOK = "Financialaccounts.xlsx";

/**
 * What an overtyped cell feeds.
 *
 * A transaction sheet answers by row: the export recorded which row produced
 * which line, and `readAs` says whether the cell is one that line was read
 * from or one that merely shares its row. Everywhere else the product's own
 * CELL_MAP answers, naming the figure the report reads off that cell and the
 * book field or gl-cor amount it stands for. A cell neither maps gets null:
 * the sheet computes it, but nothing the export emits comes through it.
 */
function attribute(file, sheet, cellRef, extractionMap, reportLabels) {
  const line = extractionMap?.lineForCell(file, sheet, cellRef);
  if (line) {
    return {
      kind: "line",
      entryNumber: line.entryNumber,
      sourceJournalID: line.sourceJournalID,
      row: line.row,
      readAs: line.readAs,
    };
  }

  // The report names the hub's cells by sheet alone and every other workbook's
  // by file as well. A cell it reads and prints no caption beside has no label.
  const cellKey = file === null || file === HUB_WORKBOOK ? `${sheet}!${cellRef}` : `${file}!${sheet}!${cellRef}`;
  const reported = reportLabels?.[cellKey];
  if (reported?.diyLabel) return { kind: "reportedFigure", label: reported.diyLabel, glMapping: reported.glMapping };

  return null;
}

// Reading tens of thousands of formulas out of a template costs about as
// much as reading the upload itself, so each baseline is read once per
// process. A BST or SE template is a file that never changes while a process
// runs, so its path is the cache key; the Taxi and Company baselines are
// workbooks the generator makes for the book's own year, which have no path to
// key on, so their entries in options.templates carry a cache key of their own
// (a string like "taxi:se-2025-2026") alongside a loader that is only called on
// a cache miss.
const templateFormulasByKey = new Map();
const templateZipsByKey = new Map();
const templateRefsByKey = new Map();

const templateKey = (template) => (typeof template === "string" ? template : template.key);

async function oncePerKey(cache, template, make) {
  const key = templateKey(template);
  if (!cache.has(key)) cache.set(key, await make());
  return cache.get(key);
}

const templateZipAt = (template, resources) =>
  oncePerKey(templateZipsByKey, template, async () => {
    const made = typeof template === "string" ? await resources.readBinary(template) : await template.load();
    return made instanceof JSZip ? made : JSZip.loadAsync(made);
  });

const templateFormulasAt = (template, resources) =>
  oncePerKey(templateFormulasByKey, template, async () => workbookFormulaMap(await templateZipAt(template, resources)));

const templateRefsAt = (template, resources) =>
  oncePerKey(templateRefsByKey, template, async () => formulaRefsBySheet(await templateZipAt(template, resources)));

const CELL_WITH_FORMULA = /<c\b[^>]*?\br="([A-Z]+\d+)"[^>]*>\s*<f[\s>/]/g;

const formulaRefsIn = (xml) => new Set(Array.from(xml.matchAll(CELL_WITH_FORMULA), (match) => match[1]));

async function formulaRefsBySheet(zip) {
  const bySheet = new Map();
  for (const [sheet, path] of await buildSheetMap(zip)) bySheet.set(sheet, formulaRefsIn(await zip.file(path).async("string")));
  return bySheet;
}

// Whether any formula of the templates is gone from the upload. A Company
// package has over 400,000 of them, and where each is in its place there is
// nothing to read: what the formulas say does not matter.
async function losesAFormula(set, templates, isInputCell, resources) {
  const files = set.names();
  for (const file of files) {
    const template = templates[file] ?? templates["*"];
    if (!template) continue;
    const zip = await set.zip(file);
    const paths = await buildSheetMap(zip);
    for (const [sheet, refs] of await templateRefsAt(template, resources)) {
      if (refs.size === 0 || !paths.has(sheet)) continue;
      const held = formulaRefsIn(await zip.file(paths.get(sheet)).async("string"));
      for (const ref of refs) if (!held.has(ref) && !isInputCell(files.length > 1 ? file : null, sheet, ref)) return true;
    }
  }
  return false;
}

// A template as the generator makes it for a year, open. Only its formulas are
// read, so none of its values is worked out and nothing is zipped again.
async function generatedTemplate(resources, path, taxData, sheetsConfig) {
  const zip = await JSZip.loadAsync(await resources.readBinary(path));
  return sheetsConfig ? generateSpreadsheet(zip, taxData, sheetsConfig) : zip;
}

/**
 * The baseline a Taxi Driver upload is read against: the template's Sales
 * formulas stand on the rows of one year's weeks, and the generator makes all
 * twelve Sales sheets for the year of a package. Every other formula is the
 * template's own.
 * @param {Object} book
 * @param {{readText: Function, readBinary: Function}} resources
 * @returns {Promise<{templates: Object, isInputCell: Function}>}
 */
async function taxiOvertypeBaseline(book, resources) {
  const taxYearName = taxYearFileName(new Date(book.documentInfo.periodCoveredEnd), "se");
  const taxData = await loadTaxDataForBook(book, { resources, taxYearName });
  const { template, sheets } = parseTOML(await resources.readText("templates/taxi/meta.toml"));
  const load = () => generatedTemplate(resources, `templates/taxi/${template.spreadsheet}`, taxData, sheets);
  return {
    templates: { "*": { key: `taxi:${taxYearName}`, load } },
    isInputCell: (file, sheet, cellRef) => isTaxiInputCell(sheet, cellRef),
  };
}

// The month tabs of the Company templates, which the generator renames for any
// other year end. The formulas stay with the tab, whatever its name.
const LTD_TEMPLATE_MONTH_TABS = monthTabOrder(3);

/**
 * The baseline a Company upload is read against: its own year end's workbooks,
 * as the generator makes them from today's templates, and the cells that are a
 * person's to fill on that year end's month tabs. Each workbook is made when
 * overtypedCells() first asks for it.
 *
 * @param {Object} book - the book read from the upload, for its product and
 *   the day its period ends
 * @param {{readText: Function, readBinary: Function}} [resources] - the loader of app/; this repository's files by default
 * @returns {Promise<{templates: Object, isInputCell: Function}>} two of
 *   overtypedCells()'s options
 */
export async function ltdOvertypeBaseline(book, resources = nodeResourceLoader()) {
  const endDate = new Date(book.documentInfo.periodCoveredEnd);
  const yearEndMonth = endDate.getUTCMonth() + 1;
  const monthTabs = monthTabOrder(yearEndMonth);
  const taxFile = await loadTaxDataForBook(book, { resources });
  const financialYear = { ...taxFile.financial_year, end: endDate };
  const taxData = { ...taxFile, financial_year: financialYear };
  const productMeta = parseTOML(await resources.readText("templates/ltd/meta.toml"));

  const templates = {};
  for (const file of productMeta.template.files.filter((name) => name.endsWith(".xlsx"))) {
    const sheetsConfig = productMeta.sheets?.[file.replace(".xlsx", "").toLowerCase()];
    templates[file] = {
      key: `ltd:${endDate.toISOString().slice(0, 10)}:${file}`,
      monthTabs,
      load: async () => {
        const generated = await generatedTemplate(resources, `templates/ltd/${file}`, taxData, sheetsConfig);
        return applyYearEndSequence(generated, file, sheetsConfig, yearEndMonth, endDate, financialYear);
      },
    };
  }
  return { templates, isInputCell: (file, sheet, cellRef) => isLtdInputCell(file, sheet, cellRef, monthTabs) };
}

// The product whose templates a baseline comes from: the folder a template's
// path is in, or the word that a generated one's cache key starts with.
function productOfTemplate(template) {
  return typeof template === "string" ? template.split("/")[1] : template.key.split(":")[0];
}

/**
 * The cells of the formulas that came into the template after the upload was
 * made.
 *
 * Each group of formulas-added-later.json came into the templates together,
 * so a workbook made before then has none of them, and one made since has
 * them all but those a person typed over. A group is there when one of its
 * cells holds the template's own formula, or when most of its cells hold some
 * formula, for the template's can change once it is in. One sum that a person
 * wrote in an empty cell is neither.
 *
 * A group of one formula cannot tell the two apart on its own. The older
 * packages that lack a group also lack every group whose missingFrom holds
 * all of its own, so a workbook that has one of those is newer than the group,
 * and its missing formula was typed over. That leaves the first packages that
 * had a lone formula, before the next group came: there it stays off the list.
 *
 * @param {Array} workbooks - overtypedCells()'s own reading of the upload
 * @returns {Set<string>} "file!sheet!cell"
 */
function addedAfter(workbooks) {
  if (workbooks.length === 0) return new Set();
  const groups = (FORMULAS_ADDED_LATER[productOfTemplate(workbooks[0].template)] ?? []).map(({ missingFrom, formulas }) => {
    const cells = [];
    let isTemplates = false;
    let computed = 0;
    for (const { file, template, sheets } of workbooks) {
      const tabNow = (tab) => template.monthTabs?.[LTD_TEMPLATE_MONTH_TABS.indexOf(tab)] ?? tab;
      for (const [tab, ranges] of Object.entries(formulas[file] ?? formulas["*"] ?? {})) {
        const sheet = sheets.get(tabNow(tab));
        if (!sheet) continue;
        for (const cellRef of ranges.split(" ").flatMap(rangeCells)) {
          const own = sheet.formulas.get(cellRef);
          if (!own) continue;
          cells.push(`${file}!${tabNow(tab)}!${cellRef}`);
          const found = sheet.uploadFormulas.get(cellRef);
          if (found) computed++;
          isTemplates ||= found?.formula === own.formula;
        }
      }
    }
    return { missingFrom, cells, isPresent: isTemplates || computed > cells.length / 2 };
  });

  const isNewerThan = (group) =>
    groups.some((other) => other.isPresent && group.missingFrom.every((layout) => other.missingFrom.includes(layout)));
  return new Set(groups.filter((group) => !isNewerThan(group)).flatMap(({ cells }) => cells));
}

/**
 * Every template formula the upload no longer computes, across every
 * workbook the set carries.
 *
 * @param {Object} set - a workbook set (app/lib/workbook-set.js)
 * @param {Object} [options]
 * @param {Object} [options.extractionMap] - a bstExtractionMap() the export
 *   recorded its rows into, so a cell on a transaction row can name the line
 *   that row produced
 * @param {Object} [options.templates] - { [file]: template }, the baseline
 *   workbook for each file the set carries; "*" names the one workbook of a
 *   single-file product (BST: { "*": BST_TEMPLATE_PATH }). Each template is
 *   either its path under app/ (read through options.resources, cached by that
 *   path) or { key, load }, a cache key and an async function that gives the
 *   bytes or the open JSZip of a baseline made for one year, such as Taxi's --
 *   load() only runs on a cache miss. The key starts with the product's id and
 *   a colon. A Company template also carries monthTabs, the
 *   twelve month tabs of its year end in order.
 * @param {Object} [options.reportLabels] - a product module's cellLabels()
 * @param {Function} [options.isInputCell] - (file, sheet, cellRef) => boolean,
 *   which cells are the customer's to fill
 * @param {Object} [options.resources] - the loader of app/; this repository's files by default
 * @returns {Promise<Object>} keyed "sheet!cell" for a set of one workbook,
 *   "file!sheet!cell" for a set of more than one, in sheet then row then
 *   column order within each file
 */
export async function overtypedCells(set, options = {}) {
  const {
    extractionMap,
    templates = BST_TEMPLATES,
    reportLabels = bstCellLabels(),
    isInputCell = defaultIsInputCell,
    resources = nodeResourceLoader(),
  } = options;

  if (!(await losesAFormula(set, templates, isInputCell, resources))) return {};

  const files = set.names();
  const multiFile = files.length > 1;
  const workbooks = [];

  for (const file of files) {
    const template = templates[file] ?? templates["*"];
    if (!template) continue; // no baseline named for this file

    const zip = await set.zip(file);
    const uploadSheets = await buildSheetMap(zip);
    const sheets = new Map();
    for (const [sheet, formulas] of await templateFormulasAt(template, resources)) {
      const sheetPath = uploadSheets.get(sheet);
      if (!sheetPath) continue; // the anchor guard names a missing sheet
      const xml = await zip.file(sheetPath).async("string");
      const cells = parseCells(xml);
      sheets.set(sheet, { formulas, xml, cells, uploadFormulas: formulaCells(cells) });
    }
    workbooks.push({ file, template, sheets, sharedStrings: await loadSharedStrings(zip) });
  }

  const cameLater = addedAfter(workbooks);
  const overtyped = {};
  for (const { file, sheets, sharedStrings } of workbooks) {
    const fileKey = multiFile ? file : null;
    for (const [sheet, { formulas, xml, cells }] of sheets) {
      for (const cellRef of sortCellRefs(formulas.keys())) {
        if (isInputCell(fileKey, sheet, cellRef)) continue;
        const found = cells.get(cellRef);
        if (found?.hasF || cameLater.has(`${file}!${sheet}!${cellRef}`)) continue;

        // A cell the upload has dropped, and one it keeps as an empty shell
        // with only its style left, are the same loss: the template's sum is
        // gone and no number stands in its place.
        const typedOver = found?.hasValue ?? false;
        const { formula, sharedMaster } = formulas.get(cellRef);
        const entry = {
          kind: typedOver ? "literal" : "cleared",
          templateFormula: formula,
          value: typedOver ? (readCellValue(xml, cellRef, sharedStrings) ?? null) : null,
          attribution: attribute(fileKey, sheet, cellRef, extractionMap, reportLabels),
        };
        if (sharedMaster) entry.templateFormulaSharedFrom = sharedMaster;
        const key = multiFile ? `${file}!${sheet}!${cellRef}` : `${sheet}!${cellRef}`;
        overtyped[key] = entry;
      }
    }
  }
  return overtyped;
}

const BASELINES = {
  bst: async () => ({ templates: BST_TEMPLATES, isInputCell: defaultIsInputCell }),
  se: async () => ({ templates: SE_TEMPLATES, isInputCell: isSeInputCell }),
  taxi: taxiOvertypeBaseline,
  ltd: ltdOvertypeBaseline,
};

/**
 * The formulas typed over or cleared in an opened package, each on the tab
 * that the person sees, and without the cells that its layout has typed. The
 * commands, the assistant and the books page all ask this.
 * @param {{product: "bst"|"taxi"|"se"|"ltd", layout: string|null, set: Object}} opened - from openWorkbookPackage
 * @param {Object} book - the book read from it
 * @param {Object} options
 * @param {Object} options.reportLabels - the product module's cellLabels()
 * @param {Object} [options.extractionMap] - what the extractors recorded
 * @param {Object} [options.resources] - the loader of app/
 * @returns {Promise<Object>} as overtypedCells()
 */
export async function overtypedIn({ product, layout, set }, book, { reportLabels, extractionMap, resources = nodeResourceLoader() }) {
  const baseline = await BASELINES[product](book, resources);
  const overtyped = await overtypedCells(set, { ...baseline, reportLabels, extractionMap, resources });
  const typedByLayout = await typedCellsOf(set, layout);
  return Object.fromEntries(
    Object.entries(overtyped)
      .filter(([address]) => !typedByLayout.includes(address))
      .map(([address, cell]) => {
        const [file, sheet, cellRef] = address.split("!");
        return [cellRef ? `${file}!${shownTab(set, file, sheet)}!${cellRef}` : address, cell];
      }),
  );
}

/**
 * The same cells as a list for a person: where each one is, what the
 * spreadsheet calls it, and what stands in the place of its formula.
 * @param {Object} overtyped - from overtypedIn()
 * @param {string[]} files - the workbooks of the package
 * @returns {Array<{file: string, sheet: string, cell: string, label: string|null, value: number|string|boolean|null}>}
 *   value is null for a formula that was cleared
 */
export function typedOverList(overtyped, files) {
  return Object.entries(overtyped).map(([address, { value, attribution }]) => {
    const parts = address.split("!");
    const cell = parts.pop();
    const sheet = parts.pop();
    return { file: parts.pop() ?? files[0], sheet, cell, label: attribution?.label ?? null, value };
  });
}

/**
 * How many formulas were typed over and how many cleared, in one or two sentences.
 * @param {Array} list - from typedOverList()
 * @returns {string} "" where there is none
 */
export function typedOverInWords(list) {
  const cleared = list.filter(({ value }) => value === null).length;
  const typed = list.length - cleared;
  const count = (number, one, many) => (number === 1 ? `1 formula ${one}` : `${number} formulas ${many}`);
  return [
    typed > 0 && `${count(typed, "in your workbook has", "in your workbook have")} something typed over ${typed === 1 ? "it" : "them"}.`,
    cleared > 0 &&
      `${count(cleared, "in your workbook is", "in your workbook are")} gone, and the ${cleared === 1 ? "cell is" : "cells are"} empty.`,
  ]
    .filter(Boolean)
    .join(" ");
}
