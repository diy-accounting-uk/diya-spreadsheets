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
import { readFileSync } from "fs";
import { resolve as resolvePath, dirname as directoryOf, relative as relativePath } from "path";
import { fileURLToPath } from "url";
import { nodeResourceLoader } from "./app-resources.js";
import { isLtdInputCell } from "./anchors/ltd.js";
import { applyYearEndSequence, generateSpreadsheet } from "./generator.js";
import { monthTabOrder } from "./ltd-layout.js";
import { loadTaxDataForBook } from "./product-workbook.js";
import { buildSheetMap, loadSharedStrings, readCellValue } from "./spreadsheet-runner.js";
import { formulaCells, parseCells, rangeCells, workbookFormulaMap, sortCellRefs } from "./template-formula-map.js";
import { isBstInputCell } from "./xlsx-exporter.js";
import FORMULAS_ADDED_LATER from "../data/formulas-added-later.json" with { type: "json" };
import { cellLabels as bstCellLabels } from "../products/bst.js";

const TEMPLATES_DIR = resolvePath(directoryOf(fileURLToPath(import.meta.url)), "..", "templates");

// The workbook every Basic Sole Trader package a customer can download is
// generated from. Its formulas are the baseline an upload is read against:
// a sweep of every packages/GB Accounts Basic Sole Trader */ workbook, 2021
// through 2027, finds all 64,252 of the template's formula cells still
// carrying their formulas, so one template covers every shipped year.
export const BST_TEMPLATE_PATH = resolvePath(TEMPLATES_DIR, "bst", "bst-excel.xlsx");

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
// process. A BST or SE template is a file in this repo that never changes
// while a process runs, so the path itself is the cache key; Taxi's own
// baseline is a workbook the generator builds fresh for the book's own tax
// year (see readWorkbookSource in diya-gl-interchange.js), which has no path
// on disk to key on, so its entry in options.templates carries its own cache
// key (a string like "taxi:se-2025-2026") alongside a loader that is only
// called on a cache miss.
const templateFormulasByKey = new Map();

// A path under app/templates goes through the resource loader, which serves
// the repository's copy when it is present and fetches the packaged engine's
// from the site when it is not; any other path is read as it is.
async function templateBytesAt(path) {
  const withinTemplates = relativePath(TEMPLATES_DIR, path);
  if (withinTemplates.startsWith("..") || resolvePath(TEMPLATES_DIR, withinTemplates) !== path) return readFileSync(path);
  return nodeResourceLoader().readBinary(`templates/${withinTemplates.split(/[\\/]/).join("/")}`);
}

const templateKey = (template) => (typeof template === "string" ? template : template.key);

async function templateFormulasAt(template) {
  const key = templateKey(template);
  if (!templateFormulasByKey.has(key)) {
    const bytes = typeof template === "string" ? await templateBytesAt(template) : await template.load();
    const zip = await JSZip.loadAsync(bytes);
    templateFormulasByKey.set(key, await workbookFormulaMap(zip));
  }
  return templateFormulasByKey.get(key);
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
 * @returns {Promise<{templates: Object, isInputCell: Function}>} two of
 *   overtypedCells()'s options
 */
export async function ltdOvertypeBaseline(book) {
  const resources = nodeResourceLoader();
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
        const template = await resources.readBinary(`templates/ltd/${file}`);
        const generated = sheetsConfig ? await generateSpreadsheet(template, taxData, sheetsConfig) : template;
        return applyYearEndSequence(generated, file, sheetsConfig, yearEndMonth, endDate, financialYear);
      },
    };
  }
  return { templates, isInputCell: (file, sheet, cellRef) => isLtdInputCell(file, sheet, cellRef, monthTabs) };
}

// The product whose templates a baseline comes from: the folder a template's
// path is in, or the word that a generated one's cache key starts with.
function productOfTemplate(template) {
  if (typeof template !== "string") return template.key.split(":")[0];
  return relativePath(TEMPLATES_DIR, template).split(/[\\/]/)[0];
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
 *   either a file path (read from disk, cached by that path) or
 *   { key, load }, a cache key and an async () => Uint8Array for a baseline
 *   built fresh per caller, such as Taxi's own per-tax-year generated
 *   workbook -- load() only runs on a cache miss. The key starts with the
 *   product's id and a colon. A Company template also carries monthTabs, the
 *   twelve month tabs of its year end in order.
 * @param {Object} [options.reportLabels] - a product module's cellLabels()
 * @param {Function} [options.isInputCell] - (file, sheet, cellRef) => boolean,
 *   which cells are the customer's to fill
 * @returns {Promise<Object>} keyed "sheet!cell" for a set of one workbook,
 *   "file!sheet!cell" for a set of more than one, in sheet then row then
 *   column order within each file
 */
export async function overtypedCells(set, options = {}) {
  const { extractionMap, templates = BST_TEMPLATES, reportLabels = bstCellLabels(), isInputCell = defaultIsInputCell } = options;

  const files = set.names();
  const multiFile = files.length > 1;
  const workbooks = [];

  for (const file of files) {
    const template = templates[file] ?? templates["*"];
    if (!template) continue; // no baseline named for this file

    const zip = await set.zip(file);
    const uploadSheets = await buildSheetMap(zip);
    const sheets = new Map();
    for (const [sheet, formulas] of await templateFormulasAt(template)) {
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
