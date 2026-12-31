// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// workbook-layouts.js — which of our packages a set of workbooks is. A package
// carries no version, so its layout is known by its content: the names of the
// files and tabs, and a cell or a sheet where two layouts share those. The list
// is app/data/supported-versions.json, and the first entry that fits is the one.
//
// Every reader asks for today's tab names. A layout with other names is opened
// with today's in memory, and shownTab() gives back the name that a person sees.

import JSZip from "jszip";
import supported from "../data/supported-versions.json" with { type: "json" };
import { buildSheetMap, loadSharedStrings, readCellValue, decodeXmlEntities, escapeXml } from "./xlsx-parts.js";
import { BANK_LAYOUTS, monthTabOrder } from "./ltd-layout.js";

/** The DIYA-GL book formats that this version reads and writes. */
export const SUPPORTED_BOOK_FORMATS = supported.bookFormats;

/** The layouts of our packages, newest first within a product. */
export const SUPPORTED_WORKBOOK_LAYOUTS = supported.workbookLayouts;

const HUB = "Financialaccounts.xlsx";

const PRODUCT_WORDS = { bst: "Basic Sole Trader", taxi: "Taxi Driver", se: "Self Employed", ltd: "Company" };

// The workbooks whose tabs are the months of the year, in the order asked. A
// package that lost one of them is still known by the next.
const MONTH_TAB_FILES = {
  se: ["Sales.xlsx", "Purchases.xlsx", "Bank.xlsx", "Cash.xlsx"],
  ltd: ["Sales.xlsx", "Purchases.xlsx", ...Object.keys(BANK_LAYOUTS)],
};

// Its tabs are "Month 01" to "Month 12" in every package, whatever the year end.
const NEVER_RENAMED_FILE = "expensesform.xlsx";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const PLACEHOLDERS = { mon: `(?<mon>${MONTHS.join("|")})`, nn: "(?<nn>\\d\\d)", yy: "(?<yy>\\d\\d)", ddmmyy: "(?<ddmmyy>\\d{6})" };

function patternOf(template) {
  return new RegExp(`^${template.replace(/[.\\+*?^$()|[\]]/g, "\\$&").replace(/\{(\w+)\}/g, (all, name) => PLACEHOLDERS[name])}$`, "i");
}

// ============================================================================
// Dates
// ============================================================================

const isoOf = (date) => date.toISOString().slice(0, 10);
const isoOfSerial = (serial) => isoOf(new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000));
const serialOfIso = (iso) => (Date.parse(`${iso}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86400000;
const monthEnd = (year, monthIndex) => isoOf(new Date(Date.UTC(year, monthIndex + 1, 0)));
const isRealDate = (iso) => /^\d{4}-\d\d-\d\d$/.test(iso) && !Number.isNaN(Date.parse(iso)) && isoOf(new Date(iso)) === iso;

/** A date as a person reads it: 31 March 2026. */
export function dateInWords(iso) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

// ============================================================================
// The errors
// ============================================================================

const forTheYear = (yearEnd) => (yearEnd ? ` for the year to ${dateInWords(yearEnd)}` : "");

/** A package of ours in a layout that this version does not read. */
export class OlderPackageError extends Error {
  constructor(layout, yearEnd) {
    super(
      `This is one of our older packages: ${PRODUCT_WORDS[layout.product]}${yearEnd ? `, year to ${dateInWords(yearEnd)}` : ""}. ` +
        "Your file is fine. We do not read this one yet. Send the zip to support@diyaccounting.co.uk and we will tell you when we do, " +
        "or type your figures in the form.",
    );
    this.name = "OlderPackageError";
    this.layout = layout.id;
    this.yearEnd = yearEnd;
  }
}

/**
 * A package whose year end is not the one that its entries are dated in, so
 * its month tabs could stand for other months, or whose entries have no date
 * to compare it with. A caller asks which is right and reads the package again
 * with that date as yearEnd. stated is the year end of the workbook where the
 * entries suggest another, and null where there is no choice of two.
 */
export class YearEndQuestionError extends Error {
  static withoutDates(stated) {
    const question = new YearEndQuestionError(null, stated);
    question.message = `This workbook has a year end of ${dateInWords(stated)}, and none of its entries has a date that we can read. What is the year end?`;
    return question;
  }

  constructor(stated, suggested) {
    super(
      stated
        ? `This workbook has a year end of ${dateInWords(stated)}, but the dates of its entries are those of a year to ${dateInWords(suggested)}. Which year end is right?`
        : `This workbook has no year end. The dates of its entries are those of a year to ${dateInWords(suggested)}. What is the year end?`,
    );
    this.name = "YearEndQuestionError";
    this.stated = stated;
    this.suggested = suggested;
  }
}

/** A year end that cannot be used for the file it was given with. */
export class YearEndNotUsableError extends Error {
  constructor(why) {
    super(why);
    this.name = "YearEndNotUsableError";
  }
}

// ============================================================================
// Which layout
// ============================================================================

async function tabsOf(set, file) {
  return set.has(file) ? [...(await buildSheetMap(await set.zip(file))).keys()] : [];
}

async function cellIn(set, file, sheet, cellRef) {
  if (!set.has(file)) return {};
  const zip = await set.zip(file);
  const path = (await buildSheetMap(zip)).get(sheet);
  if (!path) return {};
  const xml = await zip.file(path).async("string");
  const value = readCellValue(xml, cellRef, await loadSharedStrings(zip));
  const content = new RegExp(`<c\\s+r="${cellRef}"[^>]*?(?:/>|>([\\s\\S]*?)</c>)`).exec(xml)?.[1] ?? "";
  return { value, isFormula: /<f[\s>/]/.test(content) };
}

const monthTabFiles = (set, product) => (MONTH_TAB_FILES[product] ?? set.names()).filter((file) => set.has(file));

// A package keeps its layout when a person renames some of its tabs, so most of the twelve are enough.
const MOST_OF_TWELVE = 7;

async function monthTabsFitting(set, product, template) {
  const pattern = patternOf(template);
  for (const file of monthTabFiles(set, product)) {
    const fitting = (await tabsOf(set, file)).filter((tab) => pattern.test(tab));
    if (fitting.length >= MOST_OF_TWELVE) return fitting;
  }
  return null;
}

async function cellFits(set, address, is, firstTab) {
  const parts = address.split("!");
  const cellRef = parts.pop();
  const sheet = parts.pop().replace("{first}", firstTab);
  const { value, isFormula } = await cellIn(set, parts.pop() ?? set.names()[0], sheet, cellRef);
  return is === "formula" ? isFormula : String(value ?? "").trim() === is;
}

const withinYearEnds = ([from, to], yearEnd) => (!from || yearEnd >= from) && (!to || yearEnd <= to);

// The year end that dated names give: a Company's is the end of its last
// month, and everyone else's year ends on 5 April.
function yearEndOfNames(product, names, template) {
  const pattern = patternOf(template);
  const found = names.map((name) => pattern.exec(name)?.groups).filter(Boolean);
  const [dated] = found.filter((groups) => groups.ddmmyy);
  if (dated) return `20${dated.ddmmyy.slice(4)}-${dated.ddmmyy.slice(2, 4)}-${dated.ddmmyy.slice(0, 2)}`;
  const monthIndexOf = ({ mon }) => MONTHS.findIndex((month) => month.toLowerCase() === mon.toLowerCase());
  const last = Math.max(...found.map((groups) => (2000 + Number(groups.yy)) * 12 + monthIndexOf(groups)));
  const year = Math.floor(last / 12);
  return product === "ltd" ? monthEnd(year, last % 12) : `${year}-04-05`;
}

/** The layout of a package whose file names carry a date, and its year end, or null. */
export function layoutOfFileNames(names) {
  for (const layout of SUPPORTED_WORKBOOK_LAYOUTS) {
    const template = layout.knownBy.file;
    if (!template || !names.some((name) => patternOf(template).test(name))) continue;
    const yearEnd = yearEndOfNames(layout.product, names, template);
    if (withinYearEnds(layout.yearEnds, yearEnd)) return { layout, yearEnd };
  }
  return null;
}

// Where a package of each product states its year end.
const YEAR_END_CELLS = {
  ltd: [HUB, "Admin", "F21"],
  se: [HUB, "Business Details", "N32"],
  bst: [null, "Business Details", "N25"],
  taxi: [null, "Business Details", "N25"],
};

async function statedYearEnd(set, product, layout) {
  if (!YEAR_END_CELLS[product]) return null;
  const [file, sheet, cellRef] = YEAR_END_CELLS[product];
  const [statedSheet, statedCell] = layout.yearEnd?.split("!") ?? [sheet, cellRef];
  const { value } = await cellIn(set, file ?? set.names()[0], statedSheet, statedCell);
  return typeof value === "number" && value > 0 ? isoOfSerial(value) : null;
}

/**
 * Which layout a package of a product has, by its content.
 * @param {Object} set - a workbook set
 * @param {"bst"|"taxi"|"se"|"ltd"} product
 * @returns {Promise<{layout: Object, yearEnd: string|null}|null>} null where no layout fits
 */
export async function layoutOfPackage(set, product) {
  for (const layout of SUPPORTED_WORKBOOK_LAYOUTS.filter((candidate) => candidate.product === product && candidate.knownBy.tabs)) {
    const { tabs, sheet, cell, is } = layout.knownBy;
    const fitting = await monthTabsFitting(set, product, tabs);
    if (!fitting) continue;
    if (sheet) {
      const [file, name] = sheet.split("!");
      if (!(await tabsOf(set, file)).includes(name)) continue;
    }
    if (cell && !(await cellFits(set, cell, is, fitting[0]))) continue;
    if (!tabs.includes("{yy}")) return { layout, yearEnd: await statedYearEnd(set, product, layout) };
    const yearEnd = yearEndOfNames(product, fitting, tabs);
    if (withinYearEnds(layout.yearEnds, yearEnd)) return { layout, yearEnd };
  }
  return null;
}

/**
 * The cells that a layout has typed where today's package has a formula, by
 * today's tab names, so that an untouched package has nothing typed over.
 * @param {Object} set - a workbook set, as setAsRead returns it
 * @param {string|null} layoutId
 * @returns {Promise<string[]>}
 */
export async function typedCellsOf(set, layoutId) {
  const cells = SUPPORTED_WORKBOOK_LAYOUTS.find(({ id }) => id === layoutId)?.typedCells ?? [];
  if (cells.length === 0) return [];
  const [firstTab] = (await tabsOf(set, "Sales.xlsx")).filter((tab) => MONTHS.includes(tab));
  return cells.map((address) => address.replace("{first}", firstTab));
}

/** A package in the words of a person: Company package, year to 31 March 2026. */
export function packageInWords(product, yearEnd) {
  return `${PRODUCT_WORDS[product]} package${yearEnd ? `, year to ${dateInWords(yearEnd)}` : ""}`;
}

/** The package that a person opened, by the name of its layout: Company package with tabs Jan to Dec, year to 31 March 2026. */
export function openedPackageInWords(product, layoutId, yearEnd) {
  const layout = SUPPORTED_WORKBOOK_LAYOUTS.find(({ id }) => id === layoutId);
  return layout ? `${layout.name}, year to ${dateInWords(yearEnd)}` : packageInWords(product, yearEnd);
}

/** The list of packages and formats for a person, one a line. */
export function supportedVersionsInWords() {
  const span = ([from, to]) => [from && `from ${dateInWords(from)}`, to && `to ${dateInWords(to)}`].filter(Boolean).join(" ");
  const about = ({ yearEnds, givenOut }) =>
    [yearEnds && `year ends ${span(yearEnds)}`, givenOut && `given out ${span(givenOut)}`].filter(Boolean).join("; ");
  const line = (layout) => `  ${layout.id}: ${layout.name}${about(layout) && ` (${about(layout)})`}`;
  const books = SUPPORTED_BOOK_FORMATS.map((entry) => `  ${entry.format}${entry.writes ? ", and writes it" : ""}`);
  return [
    "Reads these DIYA-GL books:",
    ...books,
    "Reads these packages:",
    ...SUPPORTED_WORKBOOK_LAYOUTS.filter((layout) => layout.reads).map(line),
    "Knows these packages, and does not read them yet:",
    ...SUPPORTED_WORKBOOK_LAYOUTS.filter((layout) => !layout.reads).map(line),
  ];
}

// ============================================================================
// Today's tab names
// ============================================================================

/**
 * The name that a person sees on a tab which a reader knows by today's name.
 * @param {Object} set - a workbook set
 * @param {string} file
 * @param {string} tab
 * @returns {string}
 */
export function shownTab(set, file, tab) {
  return set.shownTab ? set.shownTab(file, tab) : tab;
}

function todaysTabNames(layout, yearEnd) {
  const months = monthTabOrder(Number(yearEnd.slice(5, 7)));
  const numbered = (template) => months.map((month, index) => [template.replace("{nn}", String(index + 1).padStart(2, "0")), month]);
  return {
    month: new Map(numbered(layout.tabs.month)),
    payslips: new Map(numbered(layout.tabs.payslips)),
    vat: new Map(Object.entries(layout.tabs.vat)),
  };
}

// The names stand on the tabs, in the links that list another workbook's tabs, and in the formulas.
function renamedParts(xml, names) {
  const of = (name) => names.get(decodeXmlEntities(name));
  return xml
    .replace(/(<sheet\b[^>]*?\bname=|<sheetName val=)"([^"]*)"/g, (all, before, name) =>
      of(name) ? `${before}"${escapeXml(of(name))}"` : all,
    )
    .replace(/'(\[\d+\])?([^'!<>]+)'!/g, (all, book = "", name) => (of(name) ? `${book}${of(name)}!` : all))
    .replace(/(?<![\w'])([A-Za-z]+\d+)!/g, (all, name) => (of(name) ? `${of(name)}!` : all));
}

const RENAMED_PART = /^xl\/(workbook\.xml|worksheets\/[^/]+\.xml|externalLinks\/[^/]+\.xml)$/;

async function eachPart(zip, pattern, edit) {
  for (const path of Object.keys(zip.files).filter((name) => pattern.test(name))) {
    const xml = await zip.file(path).async("string");
    const edited = edit(xml);
    if (edited !== xml) zip.file(path, edited, { date: zip.file(path).date });
  }
}

async function withYearEnd(zip, layout, yearEnd) {
  const sheetMap = await buildSheetMap(zip);
  for (const [sheet, cellRef] of [layout.yearEnd.split("!"), YEAR_END_CELLS.ltd.slice(1)]) {
    const path = sheetMap.get(sheet);
    if (!path) continue;
    const xml = await zip.file(path).async("string");
    const cell = new RegExp(`<c r="${cellRef}"([^>]*?)(?:/>|>([\\s\\S]*?)</c>)`);
    const edited = xml.replace(cell, (all, attributes, content = "") => {
      const formula = /<f[\s\S]*?<\/f>|<f[^>]*\/>/.exec(content)?.[0] ?? "";
      return `<c r="${cellRef}"${attributes.replace(/\st="[^"]*"/, "")}>${formula}<v>${serialOfIso(yearEnd)}</v></c>`;
    });
    zip.file(path, edited, { date: zip.file(path).date });
  }
}

function withTodaysTabs(set, layout, yearEnd) {
  const { month, payslips, vat } = todaysTabNames(layout, yearEnd);
  const names = new Map([...month, ...payslips, ...vat]);
  const shown = (map) => new Map([...map].map(([asSeen, today]) => [today, asSeen]));
  const shownIn = { "Payslips.xlsx": shown(payslips), "Vatreturns.xlsx": shown(vat) };
  const shownMonths = shown(month);
  const zips = new Map();

  async function renamedZip(file) {
    const zip = await JSZip.loadAsync(await set.bytes(file));
    await eachPart(zip, RENAMED_PART, (xml) => renamedParts(xml, names));
    if (file === HUB) await withYearEnd(zip, layout, yearEnd);
    return zip;
  }

  function zipOf(file) {
    if (file === NEVER_RENAMED_FILE) return set.zip(file);
    if (!zips.has(file)) zips.set(file, renamedZip(file));
    return zips.get(file);
  }

  return {
    names: set.names,
    has: set.has,
    zip: zipOf,
    bytes: async (file) => (file === NEVER_RENAMED_FILE ? set.bytes(file) : (await zipOf(file)).generateAsync({ type: "uint8array" })),
    shownTab: (file, tab) => (file === NEVER_RENAMED_FILE ? tab : ((shownIn[file] ?? shownMonths).get(tab) ?? tab)),
  };
}

// ============================================================================
// The year end that the entries point to
// ============================================================================

// Where the Company's entries carry their dates and their amounts.
const ENTRY_COLUMNS = {
  "Sales.xlsx": { dates: ["A"], amounts: ["F"] },
  "Purchases.xlsx": { dates: ["A"], amounts: ["F"] },
  ...Object.fromEntries(
    Object.entries(BANK_LAYOUTS).map(([file, { receipt, payment }]) => [
      file,
      { dates: [receipt.date, payment.date], amounts: [receipt.amount, payment.amount] },
    ]),
  ),
};
const FIRST_ENTRY_ROW = 5;

/** The numbers that a sheet holds on its entry rows, by column. A formula counts by its result, as it does in an entry. */
function entryNumbersOf(xml) {
  const byColumn = new Map();
  for (const [cell, column, row] of xml.matchAll(/<c\s+r="([A-Z]+)(\d+)"[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g)) {
    if (Number(row) < FIRST_ENTRY_ROW) continue;
    const value = readCellValue(cell, `${column}${row}`);
    if (typeof value !== "number") continue;
    if (!byColumn.has(column)) byColumn.set(column, []);
    byColumn.get(column).push(value);
  }
  return byColumn;
}

const mostCommon = (values) => {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort(([, a], [, b]) => b - a)[0]?.[0] ?? null;
};

/** The dates of the entries on each numbered month tab, whether it has amounts, and the place of its month in the year. */
async function entryDatesByTab(set, layout) {
  const pattern = patternOf(layout.tabs.month);
  const byTab = [];
  for (const [file, columns] of Object.entries(ENTRY_COLUMNS)) {
    if (!set.has(file)) continue;
    const zip = await set.zip(file);
    for (const [tab, path] of await buildSheetMap(zip)) {
      const place = Number(pattern.exec(tab)?.groups.nn);
      if (!place) continue;
      const numbers = entryNumbersOf(await zip.file(path).async("string"));
      const numbersIn = (names) => names.flatMap((column) => numbers.get(column) ?? []);
      byTab.push({
        place,
        dates: numbersIn(columns.dates)
          .filter((serial) => serial > 0)
          .map(isoOfSerial),
        hasAmounts: numbersIn(columns.amounts).some((amount) => amount !== 0),
      });
    }
  }
  return byTab;
}

// The year end that an entry on a month tab stands for: one dated in June on
// the tab of month 2 belongs to a year to the end of April.
const yearEndOfEntry = (iso, place) => monthEnd(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1 + 12 - place);

// The book takes its year from its entries, so a year with none of them would be dropped with no word.
async function checkYearHasEntries(set, layout, yearEnd) {
  const dates = (await entryDatesByTab(set, layout)).flatMap((tab) => tab.dates);
  const [year, month] = yearEnd.split("-").map(Number);
  const inYear = (iso) => iso > monthEnd(year - 1, month - 1) && iso <= monthEnd(year, month - 1);
  if (dates.length > 0 && !dates.some(inYear)) {
    throw new YearEndNotUsableError(
      `No entry of this package is dated in the year to ${dateInWords(yearEnd)}. Open it again and give the year end that its entries belong to.`,
    );
  }
}

async function yearEndToRead(set, layout, stated) {
  const tabs = await entryDatesByTab(set, layout);
  const byTab = tabs.map(({ place, dates }) => dates.map((iso) => yearEndOfEntry(iso, place)));
  const suggested = mostCommon(byTab.flat());
  const sameMonth = (yearEnd) => stated !== null && yearEnd.slice(0, 7) === stated.slice(0, 7);
  const mostlyElsewhere = byTab.some((yearEnds) => yearEnds.filter((yearEnd) => !sameMonth(yearEnd)).length * 2 > yearEnds.length);
  if (suggested && mostlyElsewhere && !sameMonth(suggested)) throw new YearEndQuestionError(stated, suggested);
  if (!stated) {
    const [sheet, cellRef] = layout.yearEnd.split("!");
    throw new YearEndNotUsableError(
      `This package has no year end. Type it in cell ${cellRef} of the sheet "${sheet}" in ${HUB}, save, and open the zip again.`,
    );
  }
  if (!suggested && tabs.some(({ hasAmounts }) => hasAmounts)) throw YearEndQuestionError.withoutDates(stated);
  return stated;
}

/**
 * A package as the readers take it. A layout that is not read is refused by
 * name, and one with tab names of its own gets today's.
 * @param {Object} set - a workbook set
 * @param {{layout: Object, yearEnd: string|null}|null} known - from layoutOfPackage or layoutOfFileNames
 * @param {string} [yearEnd] - the year end that the person confirmed, as YYYY-MM-DD
 * @returns {Promise<Object>} a workbook set
 */
export async function setAsRead(set, known, yearEnd) {
  if (known && !known.layout.reads) throw new OlderPackageError(known.layout, known.yearEnd);
  if (yearEnd !== undefined && !isRealDate(yearEnd)) {
    throw new YearEndNotUsableError(`"${yearEnd}" is not a date. Give the year end as year, month and day, such as 2026-03-31.`);
  }
  if (!known?.layout.yearEnd) {
    if (yearEnd !== undefined)
      throw new YearEndNotUsableError("This file has its own year end, so it takes no other. Open it without one.");
    return set;
  }
  // Without the sheet of the year end there is nothing to ask about: the guard
  // names what is missing, and the twelve tab names are the same for any year end.
  const [yearEndSheet] = known.layout.yearEnd.split("!");
  if (!(await tabsOf(set, HUB)).includes(yearEndSheet)) return withTodaysTabs(set, known.layout, known.layout.yearEnds[0]);
  if (yearEnd !== undefined) await checkYearHasEntries(set, known.layout, yearEnd);
  return withTodaysTabs(set, known.layout, yearEnd ?? (await yearEndToRead(set, known.layout, known.yearEnd)));
}

// ============================================================================
// A package that a person changed
// ============================================================================

const DETAILS_SHOWN = 10;

function detailsOf(findings, tabOf) {
  const lines = findings.map((finding) => {
    if (!finding.sheet) return `${finding.missingFile} is missing`;
    const place = `${finding.file ? `${finding.file}, ` : ""}sheet "${tabOf(finding)}"`;
    return finding.cell ? `${place}, cell ${finding.cell}: ${wordsFound(finding)}` : `${place} is missing`;
  });
  const more = lines.length - DETAILS_SHOWN;
  return more > 0 ? [...lines.slice(0, DETAILS_SHOWN), `and ${more} more`] : lines;
}

const wordsFound = ({ message }) => message.slice(message.indexOf("expected header"));

/**
 * What to tell a person whose package has a file, a sheet or a heading that is
 * not where we put it: a short message, and the list where there is more than one.
 * @param {Object} set - the workbook set
 * @param {string} product
 * @param {string|null} yearEnd
 * @param {Array<{file: string|null, sheet: string|null, cell: string|null, message: string}>} findings - an AnchorError's
 * @returns {{message: string, details: string[]}}
 */
export function changedPackageInWords(set, product, yearEnd, findings) {
  const named = findings.map((finding) => ({ ...finding, missingFile: /^file "([^"]*)"/.exec(finding.message)?.[1] }));
  const tabOf = ({ file, sheet }) => shownTab(set, file ?? set.names()[0], sheet);
  const details = named.length > 1 ? detailsOf(named, tabOf) : [];
  const missingFile = named.find((finding) => !finding.sheet)?.missingFile;
  if (missingFile) {
    return { message: `${missingFile} is not in this zip. Put all the workbooks of the package in one zip and open it again.`, details };
  }

  const finding = named.find(({ cell }) => !cell) ?? named[0];
  const container = finding.file ? "zip" : "file";
  const ours = `This is our ${PRODUCT_WORDS[product]} package${forTheYear(yearEnd)}, but `;
  const tab = tabOf(finding);
  const others = named.length - 1;
  const more = others > 0 ? ` ${others} more ${others === 1 ? "sheet or heading is" : "sheets or headings are"} missing or changed.` : "";
  const message = finding.cell
    ? `${ours}the heading in cell ${finding.cell} of the sheet "${tab}"${finding.file ? ` in ${finding.file}` : ""} is not ours: ` +
      `${wordsFound(finding)}.${more} Put our words back, save, and open the ${container} again.`
    : `${ours}the sheet "${tab}" is not in ${finding.file ?? "it"}.${more} If you renamed it, name it "${tab}" again, save, and open the ${container} again. ` +
      "If you deleted it, open a copy of the file from before that.";
  return { message, details };
}

/** The kinds of file that we read, in the words of the message for one that is not ours. */
export const WHAT_WE_READ = `We read our ${PRODUCT_WORDS.bst}, ${PRODUCT_WORDS.se}, ${PRODUCT_WORDS.taxi} and ${PRODUCT_WORDS.ltd} packages, and DIYA-GL books.`;
