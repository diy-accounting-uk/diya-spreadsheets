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
import { customPropertyOf } from "./workbook-custom-properties.js";

/** The DIYA-GL book formats that this version reads and writes. */
export const SUPPORTED_BOOK_FORMATS = supported.bookFormats;

/** The layouts of our packages, newest first within a product. */
export const SUPPORTED_WORKBOOK_LAYOUTS = supported.workbookLayouts;

/** The document property in which each workbook that we write states its layout. */
export const LAYOUT_PROPERTY = "diya-gl:layout";

/**
 * The layout of the packages that we write for a product.
 * @param {"bst"|"taxi"|"se"|"ltd"} product
 * @returns {Object} its entry in the list
 */
export function layoutWritten(product) {
  const layout = SUPPORTED_WORKBOOK_LAYOUTS.find((candidate) => candidate.product === product && candidate.writes);
  if (!layout) throw new Error(`No layout in the list is the one written for the product "${product}"`);
  return layout;
}

const HUB = "Financialaccounts.xlsx";

/** The name of each product, as a person knows it. */
export const PRODUCT_WORDS = { bst: "Basic Sole Trader", taxi: "Taxi Driver", se: "Self Employed", ltd: "Company" };

// The workbooks whose tabs are the months of the year, in the order asked. A
// package that lost one of them is still known by the next.
const MONTH_TAB_FILES = {
  se: ["Sales.xlsx", "Purchases.xlsx", "Bank.xlsx", "Cash.xlsx"],
  ltd: ["Sales.xlsx", "Purchases.xlsx", ...Object.keys(BANK_LAYOUTS)],
};

// Its tabs are "Month 01" to "Month 12" in every package, whatever the year end.
const NEVER_RENAMED_FILE = "expensesform.xlsx";

/** The months as the tabs of our packages name them. */
export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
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
 * A package whose year end is not the one that its entries are dated in, or
 * whose entries have no date to compare it with. A caller asks which is right
 * and reads the package again with that date as yearEnd. suggested is the date
 * to offer. stated is the year end of the workbook where the reader takes that
 * one too, and null where it does not: the message names it, and it is no choice.
 */
export class YearEndQuestionError extends Error {
  static withoutDates(stated) {
    return new YearEndQuestionError(
      `This workbook has a year end of ${dateInWords(stated)}, and none of its entries has a date that we can read. What is the year end?`,
      { suggested: stated },
    );
  }

  static withinMonth(stated, suggested) {
    return new YearEndQuestionError(
      `This workbook has a year end of ${dateInWords(stated)}, but a Company package runs in whole months. What is the year end?`,
      { suggested },
    );
  }

  static between(stated, suggested, statedFits) {
    const question = statedFits ? "Which year end is right?" : "What is the year end?";
    return new YearEndQuestionError(
      stated
        ? `This workbook has a year end of ${dateInWords(stated)}, but the dates of its entries are those of a year to ${dateInWords(suggested)}. ${question}`
        : `This workbook has no year end. The dates of its entries are those of a year to ${dateInWords(suggested)}. ${question}`,
      { stated: statedFits ? stated : null, suggested },
    );
  }

  constructor(message, { stated = null, suggested }) {
    super(message);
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

  static withoutEntries(yearEnd, dates) {
    const sorted = [...dates].sort();
    const [first, last] = [sorted[0], sorted.at(-1)].map(dateInWords);
    return new YearEndNotUsableError(
      `The entries are dated ${first === last ? first : `${first} to ${last}`}, so they do not fit a year to ${dateInWords(yearEnd)}. ` +
        "Choose the year end again, or correct the dates in the workbook.",
    );
  }

  static withinMonth(yearEnd, suggested) {
    return new YearEndNotUsableError(
      `A Company package runs in whole months, so its year does not end on ${dateInWords(yearEnd)}. ` +
        `Choose the year end again, such as ${dateInWords(suggested)}.`,
    );
  }
}

function refuseIfNoDate(yearEnd) {
  if (isRealDate(yearEnd)) return;
  throw new YearEndNotUsableError(`"${yearEnd}" is not a date. Give the year end as year, month and day, such as 2026-03-31.`);
}

/**
 * Refuse the year end that a person gave for a DIYA-GL book when it is not
 * the one that the book holds.
 * @param {string} yearEnd - as the person gave it, YYYY-MM-DD
 * @param {string} held - the year end of the book, YYYY-MM-DD
 */
export function refuseYearEndNotHeld(yearEnd, held) {
  refuseIfNoDate(yearEnd);
  if (yearEnd === held) return;
  throw new YearEndNotUsableError(
    `This DIYA-GL book holds the year to ${dateInWords(held)}, and no year to ${dateInWords(yearEnd)}. Open it with that year end, or with none.`,
  );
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

// The names that only an older layout has, each with the file that took its
// place: a Company's payroll was in a file for each tax year.
const REPLACED_FILES = { ltd: [{ was: "Payrollyearto{ddmmyy}.xlsx", now: "Payslips.xlsx" }] };

// The older layout that a file of its own names, in a package without the file that took its place.
function layoutOfReplacedFile(names, product) {
  for (const { was, now } of REPLACED_FILES[product] ?? []) {
    if (names.some((name) => name.toLowerCase() === now.toLowerCase())) continue;
    const replaced = names.filter((name) => patternOf(was).test(name));
    if (replaced.length === 0) continue;
    // A tax year ends up to a year after the company's own, so its date is past the start of the layout's years.
    const taxYearEnd = yearEndOfNames(product, [replaced.sort().at(-1)], was);
    const isOfIts = (layout) => layout.product === product && !layout.reads && withinYearEnds([layout.yearEnds[0]], taxYearEnd);
    return { layout: SUPPORTED_WORKBOOK_LAYOUTS.find(isOfIts), yearEnd: null };
  }
  return null;
}

/**
 * The layout of a package of several workbooks that this version knows and does not read, or null.
 * It is asked before any question about a copy, so it reads only the workbooks with our own
 * names that open, the first of two with one name.
 * @param {Object} set - a workbook set, as the zip or the folder has it
 * @param {"se"|"ltd"} product
 * @returns {Promise<{layout: Object, yearEnd: string|null}|null>}
 */
export async function olderLayoutOf(set, product) {
  const own = new Map();
  for (const entry of set.entries()) {
    const key = entry.name.toLowerCase();
    if (own.has(key)) continue;
    const opens = await set
      .choosing([entry])
      .zip(entry.name)
      .then(buildSheetMap)
      .then(
        () => true,
        () => false,
      );
    if (opens) own.set(key, entry);
  }
  const known = await layoutByContent(set.choosing([...own.values()]), product);
  if (known && !known.layout.reads) return known;
  return layoutOfReplacedFile(set.names(), product);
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
 * The workbooks of a package that state another layout than the one their
 * content has. The content decides, so a finding refuses nothing. A workbook
 * that states none is an older one, or was saved by a program that keeps no
 * such property.
 * @param {Object} set - a workbook set
 * @param {Object} layout - the one that the content has
 * @returns {Promise<Array<{file: string, stated: string, message: string}>>}
 */
async function findingsOfStatedLayouts(set, layout) {
  const stated = await Promise.all(
    set.names().map(async (file) => ({ file, stated: await customPropertyOf(await set.zip(file), LAYOUT_PROPERTY) })),
  );
  return stated
    .filter((entry) => entry.stated !== null && entry.stated !== layout.id)
    .map((entry) => ({
      ...entry,
      message: `${entry.file} says that its layout is "${entry.stated}", and its content is that of "${layout.id}"`,
    }));
}

/**
 * Which layout a package of a product has, by its content.
 * @param {Object} set - a workbook set
 * @param {"bst"|"taxi"|"se"|"ltd"} product
 * @returns {Promise<{layout: Object, yearEnd: string|null, findings: Array}|null>} null where no layout fits; findings
 *   has one for each workbook that states another layout
 */
export async function layoutOfPackage(set, product) {
  const known = await layoutByContent(set, product);
  return known && { ...known, findings: await findingsOfStatedLayouts(set, known.layout) };
}

async function layoutByContent(set, product) {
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

const isMonthEnd = (iso) => iso === monthEnd(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1);
const monthEndOf = (iso) => monthEnd(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1);
const yearsLater = (iso, years) => monthEnd(Number(iso.slice(0, 4)) + years, Number(iso.slice(5, 7)) - 1);

/** How many of the dates fall in the twelve months to a day. */
function datesInYear(dates, yearEnd) {
  const before = isMonthEnd(yearEnd) ? yearsLater(yearEnd, -1) : `${Number(yearEnd.slice(0, 4)) - 1}${yearEnd.slice(4)}`;
  return dates.filter((iso) => iso > before && iso <= yearEnd).length;
}

/**
 * Whether entries belong to the year to a day: it holds some of them,
 * and none of the other years holds more. A few entries outside it, such as a
 * late invoice, move nothing, because another year would lose more than it gains.
 * @param {string} yearEnd - YYYY-MM-DD
 * @param {string[]} dates - of the entries
 * @param {string[]} others - the month ends that the year could have
 * @returns {boolean}
 */
export function yearHoldsEntries(yearEnd, dates, others) {
  const held = datesInYear(dates, yearEnd);
  return held > 0 && !others.some((other) => datesInYear(dates, other) > held);
}

/** The month end whose year holds the most of the dates, the earliest of equals. */
export function yearOfMostEntries(dates, candidates) {
  return [...candidates].sort().reduce((best, yearEnd) => (datesInYear(dates, yearEnd) > datesInYear(dates, best) ? yearEnd : best));
}

/** The month ends of a year to a given month that have one of the dates in them. */
export function yearEndsToMonth(dates, monthIndex) {
  return [
    ...new Set(dates.map((iso) => monthEnd(Number(iso.slice(0, 4)) + (Number(iso.slice(5, 7)) - 1 > monthIndex ? 1 : 0), monthIndex))),
  ];
}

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

/**
 * What the entries of a package with numbered month tabs say of its year end.
 * The tabs can stand for any twelve months, so there are two things to go by:
 * the dates, and the tab that each entry stands on. Most entries on the tabs
 * that a year end gives them are enough for it, because a book of a few months
 * has more than one year that holds all its dates.
 */
async function entriesOfNumberedTabs(set, layout) {
  const tabs = await entryDatesByTab(set, layout);
  const dates = tabs.flatMap((tab) => tab.dates);
  const byTab = tabs.flatMap((tab) => tab.dates.map((iso) => yearEndOfEntry(iso, tab.place)));
  const candidates = [...new Set(MONTHS.flatMap((month, index) => yearEndsToMonth(dates, index)))];
  const onTabs = (yearEnd) => byTab.filter((other) => other === yearEnd).length;
  const mostOnTabs = [...new Set(byTab)].reduce((best, yearEnd) => (onTabs(yearEnd) > onTabs(best) ? yearEnd : best), byTab[0]);
  const fits = (yearEnd) => onTabs(yearEnd) * 2 > byTab.length || yearHoldsEntries(yearEnd, dates, candidates);
  return {
    dates,
    hasAmounts: tabs.some((tab) => tab.hasAmounts),
    fits,
    holdsAsMany: (yearEnd, other) => datesInYear(dates, yearEnd) >= datesInYear(dates, other),
    suggested: dates.length === 0 ? null : fits(mostOnTabs) ? mostOnTabs : yearOfMostEntries(dates, candidates),
  };
}

function checkAnswer(yearEnd, { dates, fits, suggested }) {
  if (!isMonthEnd(yearEnd)) throw YearEndNotUsableError.withinMonth(yearEnd, suggested ?? monthEndOf(yearEnd));
  if (dates.length > 0 && !fits(yearEnd)) throw YearEndNotUsableError.withoutEntries(yearEnd, dates);
}

function yearEndToRead(layout, stated, { dates, hasAmounts, fits, holdsAsMany, suggested }) {
  if (!stated) {
    if (suggested) throw YearEndQuestionError.between(null, suggested, false);
    const [sheet, cellRef] = layout.yearEnd.split("!");
    throw new YearEndNotUsableError(
      `This package has no year end. Type it in cell ${cellRef} of the sheet "${sheet}" in ${HUB}, save, and open the zip again.`,
    );
  }
  if (!isMonthEnd(stated)) throw YearEndQuestionError.withinMonth(stated, suggested ?? monthEndOf(stated));
  if (dates.length === 0) {
    if (hasAmounts) throw YearEndQuestionError.withoutDates(stated);
    return stated;
  }
  // Where the tabs give another year that holds as many of the dates, the dates alone do not settle it.
  if (suggested !== stated && (!fits(stated) || holdsAsMany(suggested, stated))) {
    throw YearEndQuestionError.between(stated, suggested, fits(stated));
  }
  return stated;
}

/**
 * The year end that a package with named month tabs covers. The tabs fix the
 * month, so its own year end is right unless another year to that month holds
 * more of the entries. Then the person is asked, and the answer is the year end
 * to the day, or it is refused.
 * @param {Object} package
 * @param {boolean} package.isCompany - a Company year is whole months; everyone else's can end up to 5 April
 * @param {string} package.stated - the year end of the package, YYYY-MM-DD
 * @param {number} package.monthIndex - the month of the last tab
 * @param {string[]} package.dates - of the entries
 * @param {string} [package.answer] - the year end that the person gave
 * @returns {string} the year end, YYYY-MM-DD
 */
export function yearEndOfNamedTabs({ isCompany, stated, monthIndex, dates, answer }) {
  // The middle of a year says which year of the tabs it is, whichever day it ends on.
  const yearOfTabs = (yearEnd) => yearEndsToMonth([isoOf(new Date(Date.parse(yearEnd) - 183 * 86400000))], monthIndex)[0];
  const candidates = yearEndsToMonth(dates, monthIndex);
  // A Self Employed year can end on another day than the tabs do, such as 31 December, and then its own twelve months count too.
  const fits = (yearEnd) => [yearOfTabs(yearEnd), yearEnd].some((end) => yearHoldsEntries(end, dates, candidates));
  const isDayOfTabs = !isCompany || stated === yearOfTabs(stated);

  if ((dates.length === 0 || fits(stated)) && isDayOfTabs) {
    if (answer === undefined) return stated;
    throw new YearEndNotUsableError("This file has its own year end, so it takes no other. Open it without one.");
  }

  const mostEntries = dates.length === 0 ? yearOfTabs(stated) : yearOfMostEntries(dates, candidates);
  const sameDayIn = (tabYear) =>
    `${Number(tabYear.slice(0, 4)) + Number(stated.slice(0, 4)) - Number(yearOfTabs(stated).slice(0, 4))}${stated.slice(4)}`;
  const suggested = isCompany ? mostEntries : sameDayIn(mostEntries);
  if (answer === undefined) {
    if (dates.length > 0 && !fits(stated)) throw YearEndQuestionError.between(stated, suggested, false);
    throw YearEndQuestionError.withinMonth(stated, suggested);
  }

  if (isCompany && !isMonthEnd(answer)) throw YearEndNotUsableError.withinMonth(answer, suggested);
  const tabYear = yearOfTabs(answer);
  const endsWithTabs = isCompany
    ? answer === tabYear
    : answer.slice(4) === stated.slice(4) || (answer >= tabYear && answer <= `${tabYear.slice(0, 4)}-04-05`);
  if (!endsWithTabs || (dates.length > 0 && !fits(answer))) throw YearEndNotUsableError.withoutEntries(answer, dates);
  return answer;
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
  if (yearEnd !== undefined) refuseIfNoDate(yearEnd);
  // Its own year end is compared with its entries when the book is read, so the answer goes with the set.
  if (!known?.layout.yearEnd) return yearEnd === undefined ? set : { ...set, answeredYearEnd: yearEnd };
  // Without the sheet of the year end there is nothing to ask about: the guard
  // names what is missing, and the twelve tab names are the same for any year end.
  const [yearEndSheet] = known.layout.yearEnd.split("!");
  if (!(await tabsOf(set, HUB)).includes(yearEndSheet)) return withTodaysTabs(set, known.layout, known.layout.yearEnds[0]);
  const entries = await entriesOfNumberedTabs(set, known.layout);
  if (yearEnd !== undefined) checkAnswer(yearEnd, entries);
  return withTodaysTabs(set, known.layout, yearEnd ?? yearEndToRead(known.layout, known.yearEnd, entries));
}

// ============================================================================
// A package that a person changed
// ============================================================================

function detailsOf(findings, tabOf) {
  return findings.map((finding) => {
    if (!finding.sheet) return `${finding.missingFile} is missing`;
    const place = `${finding.file ? `${finding.file}, ` : ""}sheet "${tabOf(finding)}"`;
    return finding.cell ? `${place}, cell ${finding.cell}: ${wordsFound(finding)}` : `${place} is missing`;
  });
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
