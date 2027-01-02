// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// product-workbook.js — a book turned into its product's workbooks.
//
// The same steps the CLI runs to populate a package (app/bin/generate.js),
// with the filesystem behind an injectable resource loader: the default reads
// this repo's app/ directory, a browser supplies one backed by fetch. Nothing
// here recalculates; every workbook carries fullCalcOnLoad="1" so the
// spreadsheet app computes it on open. A multi-file package's link caches are
// filled from the calculator's own figures, so a workbook that reads a sibling
// shows the book's numbers before the app re-resolves the link.
//
// The product comes from the book itself, so one save path serves all four:
// a single-file product (Basic Sole Trader, Taxi Driver) writes one workbook,
// a multi-file product (Self Employed, Company) writes the whole set.

import JSZip from "jszip";
import { parse as parseTOML } from "smol-toml";

import {
  generateSpreadsheet,
  packageNaming,
  applyYearEndSequence,
  setFullCalcOnLoad,
  applyCoreProperties,
  toExcelSerial,
  utcDate,
} from "./generator.js";
import { taxYearFileName } from "./tax-year.js";
import { applyCellWrites } from "./spreadsheet-runner.js";
import { LINK_ORDER, refreshLinkCaches, resultsReader, withoutAbsolutePaths } from "./link-caches.js";
import { Recalculation } from "./cached-values.js";
import { workbookBytes } from "./open-workbook.js";
import { withoutStaleCalcChainEntries } from "./calc-chain.js";
import { calculateLinkCells } from "./diya-gl-calculator.js";
import { diyaGlToScenario } from "./diya-gl-loader.js";
import { linesWhoseCodeIsLost, linesWithoutAPlace, refusePayBelowNil } from "./lines-without-a-place.js";
import { postedLines } from "./posting-status.js";
import { payslipTabMonth, payslipsInAnotherTaxMonth } from "./product-sheets/payslips.js";
import { linesOutsideYear, linesTheYearCounts } from "./year-lines.js";
import { leftOutLine } from "./calculators/itsa-records.js";
import { SALES_CODE_MAP, signedAmount } from "./scenario-extractor.js";
import { nodeResourceLoader } from "./app-resources.js";
import { loadPayrollYear } from "./payroll-year.js";
import { SCHEMA_PRODUCT_NAMES } from "./xlsx-exporter.js";
import { SAMPLE_PROPERTY, withSampleMarker } from "./workbook-sample-marker.js";
import { withChartNamed } from "./workbook-chart.js";
import * as bst from "../products/bst.js";
import * as taxi from "../products/taxi.js";
import { TaxiDateOffGridError } from "../products/taxi.js";
import * as se from "../products/se.js";
import * as ltd from "../products/ltd.js";
import { refuseFiguresOfUnknownNeeds } from "./book-needs.js";

const SHARED_META = "templates/meta.toml";
const DOS_EPOCH = new Date(Date.UTC(1980, 0, 1));

const PRODUCT_MODULES = { bst, taxi, se, ltd };

const PRODUCT_BY_SCHEMA_NAME = Object.fromEntries(Object.entries(SCHEMA_PRODUCT_NAMES).map(([id, name]) => [name, id]));

/**
 * A book that cannot be written into a workbook, naming the field at fault.
 */
export class BookFieldError extends Error {
  constructor(field, message) {
    super(message);
    this.name = "BookFieldError";
    this.field = field;
  }
}

function missingField(field, why) {
  return new BookFieldError(field, `book has no ${field}, so ${why}`);
}

/**
 * A product whose package is a set of workbooks, asked for as one workbook.
 */
export class SingleFileOnlyError extends Error {
  constructor(productName) {
    super(`a ${productName} book saves as its package zip, not as one workbook`);
    this.name = "SingleFileOnlyError";
    this.productName = productName;
  }
}

/**
 * The product a book declares, under the short name the product map keys.
 *
 * @param {Object} book - parsed book.toml
 * @returns {"bst"|"taxi"|"se"|"ltd"}
 */
export function productOf(book) {
  const declared = book?.entityInformation?.["diya-gl:product"];
  if (!declared) {
    throw missingField('entityInformation."diya-gl:product"', "the product to write it as is unknown");
  }
  const product = PRODUCT_BY_SCHEMA_NAME[declared];
  if (!product) {
    const known = Object.keys(PRODUCT_BY_SCHEMA_NAME).join(", ");
    throw new Error(`book declares product "${declared}"; the products a workbook can be written for are ${known}`);
  }
  return product;
}

// Re-exported for product-workbook.js's own callers (diya-gl-engine.js,
// diya-gl-interchange.js, the workbook tests); its home is tax-year.js so
// diya-gl-loader.js can share it without importing this module.
export { taxYearFileName };

function periodCoveredEnd(book) {
  const info = book?.documentInfo;
  if (!info) throw missingField("documentInfo", "its accounting period is unknown");
  if (!info.periodCoveredStart) {
    throw missingField("documentInfo.periodCoveredStart", "its accounting period is unknown");
  }
  if (!info.periodCoveredEnd) {
    throw missingField("documentInfo.periodCoveredEnd", "the tax year to generate for is unknown");
  }
  return new Date(info.periodCoveredEnd);
}

function isoDay(date) {
  return date.toISOString().slice(0, 10);
}

/**
 * Whether a period is twelve whole months: it starts on the first of a month
 * and ends on the last day of the twelfth month.
 * @param {string|Date} start - YYYY-MM-DD or a Date
 * @param {string|Date} end - YYYY-MM-DD or a Date
 * @returns {boolean}
 */
export function isTwelveWholeMonths(start, end) {
  const first = new Date(start);
  const last = new Date(end);
  const twelfthMonthEnd = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 12, 0));
  return first.getUTCDate() === 1 && last.getTime() === twelfthMonthEnd.getTime();
}

// A company's package is twelve month tabs, a payroll calendar of twelve
// months and a year's rates, so a book covering anything else has no package
// to be written into. The refusal comes before the first template read: a
// half-written package is worse than none.
function refuseUnlessTwelveWholeMonths(book) {
  const start = new Date(book.documentInfo.periodCoveredStart);
  const end = new Date(book.documentInfo.periodCoveredEnd);
  if (isTwelveWholeMonths(start, end)) return;
  throw new BookFieldError(
    "documentInfo.periodCoveredEnd",
    `book covers ${isoDay(start)} to ${isoDay(end)}, which is not the twelve whole months a company's accounts cover`,
  );
}

/**
 * The tax year data a book's own dates name, read through the resource loader.
 * The calculator needs the same file the writer applies, so both take it from
 * here rather than each resolving the year for itself.
 *
 * @param {Object} book - parsed book.toml
 * @param {Object} [options]
 * @param {Object} [options.resources] - resource loader; defaults to reading app/
 * @param {string} [options.taxYearName] - override the tax year the book's dates imply
 * @returns {Promise<Object>} the parsed app/data/<year>.toml
 */
export async function loadTaxDataForBook(book, options = {}) {
  const resources = options.resources || nodeResourceLoader();
  const { taxRegime } = PRODUCT_MODULES[productOf(book)].PRODUCT;
  const taxYearName = options.taxYearName || taxYearFileName(periodCoveredEnd(book), taxRegime);
  const taxData = parseTOML(await resources.readText(`data/${taxYearName}.toml`));
  // The Payslips workbook every SE and Ltd package carries runs on the payroll
  // year the tax data opens in, so its rules are held before anything is written.
  const yearInfo = taxData.tax_year || taxData.financial_year;
  await loadPayrollYear(new Date(yearInfo.start).getUTCFullYear(), resources);
  return taxData;
}

/**
 * Everything the writer derives before it touches a template: which product's
 * templates to read, which year's data to apply, what the package is called,
 * and which cells to write. Reading it all up front is what stops a book with
 * a missing field producing a half-written package.
 *
 * Exported so a reconciler can derive the same cell writes, scenario and tax
 * data a package was written with, from the book alone, without a second
 * mapping from book to cells living beside this one.
 *
 * @param {Object} book - parsed book.toml
 * @param {Array} lines - parsed lines.jsonl entries
 * @param {Object} [options]
 * @param {Object} [options.resources] - resource loader; defaults to reading app/
 * @param {string} [options.taxYearName] - override the tax year the book's dates imply
 * @param {Object} [options.taxData] - already-parsed tax data, skipping the load
 * @param {number} [options.today] - the Excel date serial TODAY() is stored as; defaults to the day of the write
 */
export async function resolveInputs(book, lines, options = {}) {
  refuseFiguresOfUnknownNeeds(book);
  const resources = options.resources || nodeResourceLoader();
  const today = options.today ?? todaySerial();

  const product = productOf(book);
  const productMod = PRODUCT_MODULES[product];
  const bookPeriodEnd = periodCoveredEnd(book);
  const templateDir = `templates/${productMod.PRODUCT.dir}`;

  // A self-employment year always ends on 5 April, on the month tabs the
  // templates already carry, and the tax file it belongs to declares that
  // date. A company chooses its own year end, so its book's period is the
  // year end: it names the package, sets the one date cell the Admin sheet
  // computes the rest from, moves the month tabs and the links and the
  // payroll periods, and shifts the scenario's dates onto them.
  const yearEndFromBook = productMod.PRODUCT.taxRegime === "ltd";
  if (yearEndFromBook) refuseUnlessTwelveWholeMonths(book);

  const taxYearName = options.taxYearName || taxYearFileName(bookPeriodEnd, productMod.PRODUCT.taxRegime);
  const taxFile = options.taxData || (await loadTaxDataForBook(book, { resources, taxYearName }));
  const declaredYear = taxFile.tax_year || taxFile.financial_year;
  if (!declaredYear) throw new Error(`${taxYearName}.toml declares neither tax_year nor financial_year`);

  // The rates are the financial year's, the year end is this company's, and
  // the generator reads both off the one object.
  const endDate = yearEndFromBook ? bookPeriodEnd : new Date(declaredYear.end);
  const yearInfo = yearEndFromBook ? { ...declaredYear, end: endDate } : declaredYear;
  const taxData = yearEndFromBook ? { ...taxFile, financial_year: yearInfo } : taxFile;
  const yearEndMonth = yearEndFromBook ? endDate.getUTCMonth() + 1 : 0;

  const productMeta = parseTOML(await resources.readText(`${templateDir}/meta.toml`));
  const sharedMeta = parseTOML(await resources.readText(SHARED_META));
  const { dirName, xlsxFilename } = packageNaming(productMeta, sharedMeta, endDate);

  // The takings sheet has a row for each day of its year. A fare of another
  // year is refused by its date, so that no workbook is written without it.
  const { leftOut } = linesOutsideYear(book, lines);
  const fares = leftOut.filter((line) => product === "taxi" && SALES_CODE_MAP[line.account]);
  if (fares.length > 0) throw new TaxiDateOffGridError([...new Set(fares.map((line) => line.date))].sort());

  const scenario = diyaGlToScenario(book, lines, product);
  refusePayBelowNil(scenario, product);
  const multiFile = Boolean(productMod.MULTI_FILE);
  // The tax year the writes are dated into: the year a statutory year opened
  // in, and for a company the year before the one its year end falls in, which
  // is what cellWrites turns into the payroll year the package opens with and
  // what generate.js takes off the package directory's own year-end date.
  // A single-file product's own book period is already the grid its dates
  // are written onto, so its writer takes no target year at all -- passing
  // one through would shift its dates by whatever the loaded tax file's
  // year happens to disagree with the scenario's own dates by.
  const targetStartYear = yearEndFromBook ? endDate.getUTCFullYear() - 1 : new Date(yearInfo.start).getUTCFullYear();
  const writes = productMod.cellWrites(scenario, multiFile ? targetStartYear : undefined, yearEndMonth);
  const skips = multiFile ? productMod.writerSkips(scenario, targetStartYear, yearEndMonth) : [];

  const allLeftOut = [...leftOut, ...linesWithoutAPlace(book, lines, product)];
  const isLeftOut = new Set(allLeftOut.map(({ entryNumber }) => entryNumber));
  const payslips = postedLines(linesTheYearCounts(book, lines)).filter(
    (line) => line.sourceJournalID === "payroll" && !isLeftOut.has(line.entryNumber),
  );

  const templateFiles = productMeta.template.files || [productMeta.template.spreadsheet];

  return {
    resources,
    product,
    templateDir,
    templateFiles,
    multiFile,
    taxData,
    yearInfo,
    endDate,
    yearEndMonth,
    productMeta,
    dirName,
    xlsxFilename,
    scenario,
    writes,
    today,
    leftOut: [...allLeftOut, ...salesOnNoAssetsRow(lines, skips)],
    codeLost: linesWhoseCodeIsLost(book, lines, product),
    movedPayslips: payslipsInAnotherTaxMonth(payslips, (day) => payslipTabMonth(product, bookPeriodEnd.toISOString().slice(0, 10), day)),
  };
}

// A sale of an asset that the Schedule has no row for is on the Sales sheets alone.
function salesOnNoAssetsRow(lines, skips) {
  return skips
    .filter(({ kind }) => kind === "assetDisposal")
    .map(({ entryNumber, why }) => {
      const line = lines.find((candidate) => candidate.entryNumber === entryNumber);
      return leftOutLine(line, signedAmount(line), `it is on the Sales sheets, and on no asset's row of the Schedule: ${why}.`);
    });
}

// The lines that the written workbook does not hold, because their dates are
// outside the book's year (linesOutsideYear) or the workbook has no place for
// them (linesWithoutAPlace), the ones it holds without their tax code
// (linesWhoseCodeIsLost), and the payslips that it has on another day, in
// another tax month (payslipsInAnotherTaxMonth), for the caller to name.
function notAsInTheBook({ leftOut, codeLost, movedPayslips }) {
  return {
    ...(leftOut.length > 0 && { leftOut }),
    ...(codeLost.length > 0 && { codeLost }),
    ...(movedPayslips.length > 0 && { movedPayslips }),
  };
}

// The day of the write as an Excel date serial, in UTC.
function todaySerial() {
  const now = new Date();
  return toExcelSerial(utcDate(now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate()));
}

// The day that TODAY() is stored as in a workbook: that of the write when the
// book's own figures are in it, so that TODAY() and what reads it hold what a
// recalculation on opening would give.
const todayIn = ({ multiFile, writes, today }, templateFile) => ((multiFile ? writes[templateFile] : writes) ? today : null);

// One workbook of a package, open: the template with the year's rates in it,
// moved to the year end being written for, carrying the book's own figures.
async function composeWorkbook(inputs, templateFile, zip, recalculation) {
  const { product, multiFile, taxData, yearInfo, endDate, yearEndMonth, productMeta, writes } = inputs;
  const fileKey = templateFile.replace(".xlsx", "").toLowerCase();
  const sheetsConfig = multiFile ? productMeta.sheets?.[fileKey] : productMeta.sheets;
  const fileWrites = multiFile ? writes[templateFile] : writes;

  if (sheetsConfig && Object.keys(sheetsConfig).length > 0) await generateSpreadsheet(zip, taxData, sheetsConfig, { product });
  else await applyCoreProperties(zip, { product });
  await applyYearEndSequence(zip, templateFile, sheetsConfig, yearEndMonth, endDate, yearInfo);
  if (fileWrites) {
    await recalculation.run();
    await applyCellWrites(zip, fileWrites);
    // A write puts a value over a template formula cell, and the template's
    // calc chain still lists that cell; Excel repairs a workbook whose chain
    // names a cell without a formula.
    await withoutStaleCalcChainEntries(zip);
  }
  // A template can carry the folder it was last saved in on its author's
  // machine, which names nothing on the machine that opens the written file.
  await withoutAbsolutePaths(zip);
  await setFullCalcOnLoad(zip);
}

// Every file of the package. The calculator holds every figure that a link
// reads, so each workbook is finished on its own: its link caches filled, and
// then each formula recalculated once over all that was written. A file that
// is not a workbook (the Company package's dividend voucher) is copied.
async function composeFiles(inputs, book, lines) {
  const { resources, templateDir, templateFiles, product } = inputs;
  const linkOrder = LINK_ORDER[product] ?? [];
  for (const name of linkOrder) {
    if (!templateFiles.includes(name)) throw new Error(`${name} is in LINK_ORDER.${product} but not among the ${product} template files`);
  }
  const reader = linkOrder.length > 0 ? resultsReader(calculateLinkCells(book, lines, product, inputs.taxData, inputs.scenario)) : null;

  const files = [];
  for (const name of templateFiles) {
    const template = await resources.readBinary(`${templateDir}/${name}`);
    if (!name.endsWith(".xlsx")) {
      files.push({ name, bytes: await applyCoreProperties(template) });
      continue;
    }
    const zip = await JSZip.loadAsync(template);
    const recalculation = new Recalculation(zip);
    const today = todayIn(inputs, name);
    await composeWorkbook(inputs, name, zip, recalculation);
    if (linkOrder.includes(name)) {
      await recalculation.run({ today });
      await refreshLinkCaches(zip, reader);
    }
    await recalculation.run({ today });
    recalculation.write();
    await withBookProperties(zip, book);
    files.push({ name, bytes: await workbookBytes(zip) });
  }
  return files;
}

// What the book says that no sheet has a cell for: that it is a sample, and
// the chart a Basic Sole Trader keeps it on. The book read back says it too.
async function withBookProperties(zip, book) {
  await withChartNamed(zip, book);
  const marker = book[SAMPLE_PROPERTY];
  if (marker) await withSampleMarker(zip, marker);
}

/**
 * A book as the workbooks a spreadsheet app opens: one file for Basic Sole
 * Trader and Taxi Driver, the whole set for Self Employed and Company.
 *
 * @param {Object} book - parsed book.toml
 * @param {Array} lines - parsed lines.jsonl entries
 * @param {Object} [options]
 * @param {Object} [options.resources] - resource loader; defaults to reading app/
 * @param {string} [options.taxYearName] - override the tax year the book's dates imply
 * @param {Object} [options.taxData] - already-parsed tax data, skipping the load
 * @returns {Promise<{ product: string, dirName: string, files: Array<{name: string, bytes: Uint8Array}>, leftOut?: Array, codeLost?: Array, movedPayslips?: Array }>}
 */
export async function saveWorkbookFiles(book, lines, options = {}) {
  const inputs = await resolveInputs(book, lines, options);

  const files = (await composeFiles(inputs, book, lines)).map(({ name, bytes }) => ({
    name: inputs.multiFile ? name : inputs.xlsxFilename,
    bytes,
  }));

  return { product: inputs.product, dirName: inputs.dirName, files, ...notAsInTheBook(inputs) };
}

/**
 * A single-file product's book as the one workbook it writes.
 *
 * @returns {Promise<{ workbook: Uint8Array, filename: string, leftOut?: Array, codeLost?: Array, movedPayslips?: Array }>}
 */
export async function saveWorkbook(book, lines, options = {}) {
  const inputs = await resolveInputs(book, lines, options);
  if (inputs.multiFile) throw new SingleFileOnlyError(inputs.productMeta.product.name);

  const [{ bytes: workbook }] = await composeFiles(inputs, book, lines);
  return { workbook, filename: inputs.xlsxFilename, ...notAsInTheBook(inputs) };
}

/**
 * The workbooks wrapped as the package zip the download page serves: a single
 * workbook at the zip root under the package's own name, or the whole set in a
 * directory named for the package. The shipped package also carries the PDF
 * guides, which need a PDF renderer and so stay with the CLI.
 *
 * @returns {Promise<{ zip: Uint8Array, filename: string, leftOut?: Array, codeLost?: Array, movedPayslips?: Array }>}
 */
export async function savePackageZip(book, lines, options = {}) {
  const inputs = await resolveInputs(book, lines, options);

  const zip = new JSZip();
  for (const { name, bytes } of await composeFiles(inputs, book, lines)) {
    zip.file(inputs.multiFile ? `${inputs.dirName}/${name}` : inputs.xlsxFilename, bytes, { date: DOS_EPOCH });
  }
  // The package directory is an entry of its own, which JSZip dates with the
  // time of the run; the zip is the same bytes every time without that.
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) entry.date = DOS_EPOCH;
  }

  // Each workbook is a zip already, yet its month tabs compress to nearly the
  // same bytes one after another, so a second compression takes off a third.
  const buffer = await zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  return { zip: buffer, filename: `${inputs.dirName}.zip`, ...notAsInTheBook(inputs) };
}
