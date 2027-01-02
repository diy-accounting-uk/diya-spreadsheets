#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// export.js — Extract diya-gl data from a populated Excel package.
//
// Usage:
//   node app/bin/export.js --package bst --source-dir examples/bst-latest --output-dir /tmp/exported
//   node app/bin/export.js --package se --source-dir examples/se-latest --output-dir /tmp/exported
//   node app/bin/export.js --file my-file.xlsx
//   node app/bin/export.js --file my-package.zip --output-dir /tmp/exported
//   node app/bin/export.js --package se --file my-package.zip --output-dir /tmp/exported
//   node app/bin/export.js --file my-package.zip --year-end 2025-10-31
//
// --source-dir reads a package the pipeline already unpacked into its own
// directory, and always needs --package to say which product's extractors
// to run. --file takes any of the kinds diya-gl-interchange.js reads -- a
// customer's own download, not a directory this repo laid out -- and writes
// beside that input unless --output-dir says otherwise; --package is
// optional there, since the file itself says which product it is (the
// anchor guard for a single workbook, the sheets a package zip carries for
// the rest). Given anyway, --package is checked against what the file
// sniffs as and a disagreement is refused by name.
//
// book.toml and lines.jsonl are written through app/lib/diya-gl-canonical.js,
// the one form D is compared in, so a re-ordered line, a re-ordered field or
// a formatting difference can never register as a data difference. The
// exported book is validated against the published v2 schemas before it is
// written. --file also emits report.json: R, computed by the JS engine from
// the D just extracted, through the same modules report.js --data uses, so
// one run is the whole extract-recalculate-report loop. Alongside it goes
// overtyped.json, every sum the template computes that this copy of it
// carries as a typed value instead -- present only when the input carried an
// actual workbook to compare against a computed value in the first place.
// --file also emits bookchecks.json: the book checks and warnings
// app/lib/book-checks.js runs over D, for whichever of the five kinds the
// input sniffed as -- the tax data behind the VAT threshold warning comes
// from loadTaxDataForBook, the book's own declared year read straight off
// app/data/, so the figure is real rather than a stand-in constant.
//
// The rows of the workbook that the book leaves out are named on standard error.
// The accounts the workbook was saved with are compared with the figures
// worked out from its entries, on standard error. When a figure differs the
// files are still written, and the command ends with FIGURES_DIFFER_EXIT_CODE.

import { readFileSync, writeFileSync, mkdirSync } from "fs";
import { resolve, dirname, basename } from "path";
import { extractBook, extractLines, payrollNotCarried } from "../lib/xlsx-exporter.js";
import { workbookSetFromDirectory } from "../lib/workbook-set.js";
import { canonicalBookToml, canonicalLinesJsonl } from "../lib/diya-gl-canonical.js";
import { stampV5 } from "../lib/diya-gl-v5.js";
import { validateBook, validateLines } from "../lib/diya-gl-schema.js";
import { extractTaxDataFromBook, diyaGlToScenario } from "../lib/diya-gl-loader.js";
import { calculateFromDiyaGl } from "../lib/diya-gl-calculator.js";
import { calculateExpectedTax } from "../lib/tax/income-tax.js";
import { buildReportDocument, serializeReportDocument } from "../lib/report-serializer.js";
import { provisionalTotal } from "../lib/posting-status.js";
import { runBookChecks, bookChecksJson } from "../lib/book-checks.js";
import { loadTaxDataForBook, productOf } from "../lib/product-workbook.js";
import {
  readBookSource,
  packageInFolder,
  AnchorError,
  XlsBookSourceError,
  UnknownBookSourceError,
  InvalidDiyaGlBookError,
  InvalidDiyaGlJsonError,
  PackagePartError,
  ProductNotAvailableError,
} from "../lib/diya-gl-interchange.js";
import { LaterFormatError } from "../lib/app-resources.js";
import { frcSuiteConcepts } from "../lib/frc-suite-concepts-node.js";
import { PRODUCTS } from "../lib/products.js";
import { exitWithUsageOnHelp } from "../lib/cli-help.js";
import { NO_ENTRIES_EXIT_CODE, NoEntriesError } from "../lib/no-entries-error.js";
import { COPY_ERRORS, SecondCopyError, notReadInWords } from "../lib/second-copies.js";
import { openingBalanceDifference, openingDifferenceReport } from "../lib/diya-gl-edits-opening.js";
import { leftOutReport } from "../lib/left-out-rows.js";
import { notCarriedReport, notCarriedToShow } from "../lib/not-carried.js";
import { placesInWords } from "../lib/unknown-fields.js";
import { figuresHeldBack, UnknownNeedError } from "../lib/book-needs.js";
import { OlderPackageError, YearEndQuestionError, YearEndNotUsableError, packageInWords } from "../lib/workbook-layouts.js";
import { workbookAgreement, differingFigures, agreementReport } from "../lib/workbook-agreement.js";

const FIGURES_DIFFER_EXIT_CODE = 4;

// A book read through --file whose sniffed product disagrees with the
// --package it was given, so the CLI reports it by name rather than
// building R for the wrong product.
export class PackageMismatchError extends Error {
  constructor(given, actualProductName) {
    super(`--package ${given} was given but the file is a ${actualProductName} workbook`);
    this.name = "PackageMismatchError";
  }
}

// Every error a book source can refuse a read with, named rather than a
// stack trace: --file prints the message and exits, exactly as the anchor
// guard already did before diya-gl-interchange.js grew four more ways a file
// can be rejected.
const NAMED_BOOK_SOURCE_ERRORS = [
  AnchorError,
  OlderPackageError,
  YearEndQuestionError,
  YearEndNotUsableError,
  XlsBookSourceError,
  UnknownBookSourceError,
  InvalidDiyaGlBookError,
  LaterFormatError,
  InvalidDiyaGlJsonError,
  PackagePartError,
  ProductNotAvailableError,
  PackageMismatchError,
  ...COPY_ERRORS,
  UnknownNeedError,
];

/** What --year-end is for, in the usage of each command that reads a workbook. */
export const YEAR_END_USAGE = "--year-end: the year end of a workbook whose own year end is not the one of its entries.";

/** What --use is for, in the same place. */
export const USE_USAGE =
  "--use: what to read where a package has a workbook twice, by the name that the refusal gives. Give it once for each question.";

function isNamedBookSourceError(err) {
  return NAMED_BOOK_SOURCE_ERRORS.some((ErrorClass) => err instanceof ErrorClass);
}

/** Each value that an option is given, in order. */
export function everyArg(args, name) {
  return args.flatMap((arg, index) => (arg === name && args[index + 1] ? [args[index + 1]] : []));
}

function parseArgs(argv) {
  const args = argv.slice(2);
  const getArg = (name) => {
    const idx = args.indexOf(name);
    return idx !== -1 && args[idx + 1] ? args[idx + 1] : null;
  };

  const packageName = getArg("--package");
  const sourceDir = getArg("--source-dir");
  const file = getArg("--file");
  const outputDir = getArg("--output-dir");
  const yearEnd = getArg("--year-end") ?? undefined;
  const use = everyArg(args, "--use");

  const usage =
    "Usage: diya-gl read-workbook --package <bst|taxi|se|ltd> --source-dir <path> --output-dir <path> [--use <name.xlsx>]\n" +
    "   or: diya-gl read-workbook --file <path.xlsx|path.zip> [--package <bst|taxi|se|ltd>] [--output-dir <path>] [--year-end <YYYY-MM-DD>] [--use <name.xlsx>]\n" +
    `${YEAR_END_USAGE}\n${USE_USAGE}\n` +
    "Exit 3: the workbook has no entries yet.\n" +
    "Exit 4: the files are written, and a figure in the workbook's accounts differs from the one worked out from its entries.";
  exitWithUsageOnHelp(argv, usage);

  if (!sourceDir && !file) {
    console.error(usage);
    process.exit(1);
  }
  if (sourceDir && file) {
    console.error("Error: --source-dir and --file are mutually exclusive");
    process.exit(1);
  }
  if (sourceDir && yearEnd) {
    console.error("Error: --year-end goes with --file");
    process.exit(1);
  }
  if (sourceDir && !packageName) {
    console.error(usage);
    process.exit(1);
  }
  if (sourceDir && !outputDir) {
    console.error("Error: --output-dir is required with --source-dir");
    process.exit(1);
  }

  return { packageName, sourceDir, file, outputDir, yearEnd, use };
}

// R for a (book, lines) pair: the JS engine's own D -> R loop --
// diyaGlToScenario -> calculateFromDiyaGl -> checkCompliance ->
// buildReportDocument -- the same loop report.js's --data mode runs, so the
// CLI's --file mode, report.js and the MCP server's tools never diverge on
// how R is built from the same D. Pure: no disk access, no console output.
// A book holding provisional lines gets their total as `provisional`; no
// figure takes them.
//
// attribute asks for each attributed figure's entryNumbers. A year's book
// lists every line under each total it reaches, which multiplies R's size
// many times over, so the written report.json leaves them out and a caller
// that drills from a figure to its lines asks for them.
export function buildFileReportDocument(book, lines, packageName, productMod, { attribute = false } = {}) {
  const taxData = extractTaxDataFromBook(book, packageName);
  const scenario = diyaGlToScenario(book, lines, packageName);
  const attribution = attribute ? {} : undefined;
  const results = calculateFromDiyaGl(book, lines, packageName, taxData, scenario, { attribution });
  const mergedScenario = { ...scenario, ...scenario.expected };
  const periodEnd = book.documentInfo?.periodCoveredEnd;
  const yearEnd = periodEnd ? new Date(periodEnd).toISOString().slice(0, 10) : null;
  const checks =
    typeof productMod.checkCompliance === "function"
      ? productMod.checkCompliance({ ...results }, mergedScenario, taxData, calculateExpectedTax, yearEnd, { book, lines })
      : [];
  const document = buildReportDocument({
    packageName,
    engine: "js",
    results,
    attribution,
    productMod,
    scenario: mergedScenario,
    taxData,
    checks,
    scenarioName: book.documentInfo?.entriesComment,
    yearEnd,
  });
  const provisional = provisionalTotal(lines);
  return provisional ? { ...document, provisional } : document;
}

function writeReportJson(outputDir, document) {
  writeFileSync(resolve(outputDir, "report.json"), serializeReportDocument(document));
  console.log(`  report.json: ${document.values.length} values`);
}

function writeOvertypedJson(outputDir, overtyped) {
  writeFileSync(resolve(outputDir, "overtyped.json"), `${JSON.stringify(overtyped, null, 2)}\n`);
  const count = Object.keys(overtyped).length;
  console.log(`  overtyped.json: ${count} ${count === 1 ? "cell" : "cells"} typed over a template formula`);
}

// R's calculated cell map alone, the same D -> R half buildFileReportDocument
// runs before it builds a whole report document -- for a caller (the book
// checks, which only read a handful of R's cells for a warning like Ltd's
// distributable-profits one) that has no use for the rest of it.
export function calculatedResultsFor(book, lines, taxData) {
  const packageName = productOf(book);
  const scenario = diyaGlToScenario(book, lines, packageName);
  return calculateFromDiyaGl(book, lines, packageName, taxData, scenario);
}

// The book checks and warnings, run over D with the book's own tax year's
// data behind the VAT threshold warning -- loadTaxDataForBook resolves that
// year from book.documentInfo alone, so this runs the same way whichever of
// the five kinds --file read the book from. Also carries R, so a
// product's own warning that reads the calculated accounts (Ltd's dividend
// warning against distributable profits) sees them here too, not just
// through the report.
async function writeBookChecksJson(outputDir, book, lines) {
  const taxData = await loadTaxDataForBook(book);
  const calculatedResults = calculatedResultsFor(book, lines, taxData);
  const { results } = runBookChecks({ book, lines, taxData, results: calculatedResults });
  writeFileSync(resolve(outputDir, "bookchecks.json"), bookChecksJson(results));
  const failing = results.filter((r) => r.result === "fail").length;
  console.log(`  bookchecks.json: ${results.length} rules, ${failing} failing`);
}

// The whole --file extraction: diya-gl-interchange.js sniffs the input and
// turns it into D (a workbook or a package zip runs the anchor guard and
// the extractors over a workbook set; a diya-gl zip, a JSON file or that
// JSON zipped validate straight against the published schemas), then this
// builds R from that D. --source-dir's CLI path and the MCP server's
// extract_book tool both call this rather than each reaching into
// diya-gl-interchange.js on their own, so a change to how D or R are produced
// can only ever happen in one place.
//
// The product is whichever of the four the file sniffs as; a caller that
// already knows which product it expects (--package, or the MCP tool's own
// argument) passes it as `product` and gets a named refusal when the file
// disagrees, rather than silently reading it as something it is not.
export async function extractBookFromFile(filePath, { product, yearEnd, use } = {}) {
  const resolvedFile = resolve(filePath);
  const bytes = readFileSync(resolvedFile);
  const {
    product: sniffedProduct,
    book,
    lines,
    overtyped,
    agreement,
    leftOut,
    layout,
    unknown,
    notRead,
    notCarried,
    openingBalances,
  } = await readBookSource(bytes, basename(resolvedFile), { products: PRODUCTS, suiteConcepts: frcSuiteConcepts, yearEnd, use });
  if (product && product !== sniffedProduct) {
    throw new PackageMismatchError(product, PRODUCTS[sniffedProduct].PRODUCT.name);
  }
  const productMod = PRODUCTS[sniffedProduct];
  const heldBack = figuresHeldBack(book);
  const document = heldBack ? undefined : buildFileReportDocument(book, lines, sniffedProduct, productMod);
  return {
    product: sniffedProduct,
    book,
    lines,
    document,
    heldBack,
    unknown,
    overtyped,
    agreement,
    leftOut,
    layout,
    notRead,
    notCarried,
    openingBalances,
  };
}

// The v2 schema validation, then book.toml + lines.jsonl written through
// diya-gl-canonical.js, shared by both --source-dir and --file so the two
// can only ever differ in how they got to (book, lines), never in how that
// pair reaches disk -- which is what the byte-for-byte verification rests on.
function writeDiyaGlData(outputDir, book, lines) {
  const stamped = stampV5(book);
  const bookErrors = validateBook(stamped);
  if (!bookErrors.valid) {
    console.error(`The exported book does not conform to the published v2 book schema:`);
    for (const error of bookErrors.errors) console.error(`  ${error}`);
    process.exit(1);
  }
  const lineErrors = validateLines(lines, stamped);
  if (!lineErrors.valid) {
    console.error(`The exported lines do not conform to the published v2 lines schema:`);
    for (const error of lineErrors.errors.slice(0, 20)) console.error(`  ${error}`);
    if (lineErrors.errors.length > 20) console.error(`  ... and ${lineErrors.errors.length - 20} more`);
    process.exit(1);
  }

  mkdirSync(outputDir, { recursive: true });
  writeFileSync(resolve(outputDir, "lines.jsonl"), canonicalLinesJsonl(lines, stamped));
  writeFileSync(resolve(outputDir, "book.toml"), canonicalBookToml(stamped));

  console.log(`  lines.jsonl: ${lines.length} entries`);
  console.log(`  book.toml: ${Object.keys(stamped).length} tables`);
}

/**
 * A whole book directory from a (book, lines) pair already in hand: book.toml,
 * lines.jsonl, report.json and bookchecks.json, written the way --file writes
 * them. The new-book and roll-forward commands write their output through it.
 * @param {string} outputDir
 * @param {Object} book
 * @param {Array} lines
 */
export async function writeBookDirectory(outputDir, book, lines) {
  const product = productOf(book);
  writeDiyaGlData(outputDir, book, lines);
  writeReportJson(outputDir, buildFileReportDocument(book, lines, product, PRODUCTS[product]));
  await writeBookChecksJson(outputDir, book, lines);
}

/**
 * How the workbook's own accounts compare with the figures worked out from its
 * entries, on standard error. A source that is no workbook has nothing to say.
 * @param {Object} [agreement] - from workbookAgreement
 */
function sayAgreement(agreement) {
  if (agreement) for (const line of agreementReport(agreement)) console.error(line);
}

/**
 * The rows of a workbook that its book leaves out, on standard error, and
 * nothing for a source with none.
 * @param {Array} [leftOut] - from readBookSource
 */
function sayLeftOut(leftOut = []) {
  for (const line of leftOutReport(leftOut)) console.error(line);
}

/**
 * What the payroll of a workbook holds and its book does not in the same way,
 * on standard error, and nothing for a source with none.
 * @param {Array} [notCarried] - from readBookSource
 */
function sayNotCarried(notCarried) {
  for (const line of notCarriedReport(notCarriedToShow(notCarried))) console.error(line);
}

/**
 * The fields of a book that this version does not know, on standard error, and nothing for a book with none.
 * @param {string[]} [unknown] - from readBookSource or unknownFields
 */
export function sayUnknownFields(unknown = []) {
  if (unknown.length > 0)
    console.error(`This version of DIYA-GL does not know these fields. The book keeps them: ${placesInWords(unknown)}.`);
}

/**
 * Everything that the read of a source has to say beside the book, on
 * standard error. A DIYA-GL book says its opening balances that are out.
 * @param {{leftOut?: Array, agreement?: Object, notRead?: string[], notCarried?: Array, openingBalances?: Object}} source - from readBookSource
 */
export function sayWhatWasRead({ leftOut, agreement, notRead = [], notCarried, openingBalances }) {
  if (notRead.length > 0) console.error(notReadInWords(notRead));
  if (openingBalances) console.error(openingDifferenceReport(openingBalances, agreement ? "Your workbook shows the same." : ""));
  sayLeftOut(leftOut);
  sayNotCarried(notCarried);
  sayAgreement(agreement);
}

function endOnAgreement(agreement) {
  if (agreement && differingFigures(agreement).length > 0) process.exitCode = FIGURES_DIFFER_EXIT_CODE;
}

function refusalLines(error) {
  const details = (error.details ?? []).map((line) => `  - ${line}`);
  if (error instanceof SecondCopyError) {
    const flags = ({ name }) => [...error.answered, name].map((one) => `--use ${JSON.stringify(one)}`).join(" ");
    const choices = error.copies.map((copy) => `  ${flags(copy)}`);
    return [error.message, ...details, `Run the command again with ${choices.length === 1 ? "this" : "one of these"}:`, ...choices];
  }
  if (!(error instanceof YearEndQuestionError)) return [error.message, ...details];
  const keep = error.stated ? `, or with --year-end ${error.stated} to keep the year end of the workbook` : "";
  return [error.message, `Run the command again with --year-end ${error.suggested}${keep}.`];
}

/**
 * Why a command stopped, on standard error: the message, the list behind it,
 * and what to run where there is a year end to choose.
 * @param {Error} error
 */
export function sayRefusal(error) {
  for (const line of refusalLines(error)) console.error(line);
}

/**
 * End a command on an error: a refusal of the file in words, and anything else with its stack.
 * @param {Error} error
 */
export function endOnError(error) {
  if (isNamedBookSourceError(error)) sayRefusal(error);
  else console.error(error);
  process.exit(1);
}

async function runFileMode(filePath, outputDirArg, packageName, { yearEnd, use }) {
  const resolvedFile = resolve(filePath);
  const resolvedOutput = resolve(outputDirArg || dirname(resolvedFile));

  console.log(`=== export.js ===`);
  console.log(`File:       ${resolvedFile}`);
  console.log(`Output:     ${resolvedOutput}`);

  const source = await extractBookFromFile(resolvedFile, { product: packageName, yearEnd, use });
  const { product, book, lines, document, heldBack, unknown, overtyped, agreement, layout } = source;
  console.log(`Package:    ${product}`);
  if (layout)
    console.log(
      `Opened:     ${packageInWords(product, new Date(book.documentInfo.periodCoveredEnd).toISOString().slice(0, 10))}, as ${layout}`,
    );
  writeDiyaGlData(resolvedOutput, book, lines);
  if (document) writeReportJson(resolvedOutput, document);
  if (overtyped) writeOvertypedJson(resolvedOutput, overtyped);
  if (document) await writeBookChecksJson(resolvedOutput, book, lines);

  console.log(`\nExported ${lines.length} transactions to ${resolvedOutput}`);
  sayUnknownFields(unknown);
  if (heldBack) console.error(heldBack.message);
  sayWhatWasRead({ ...source, openingBalances: openingBalanceDifference(book, lines) });
  endOnAgreement(agreement);
}

async function main() {
  const { packageName, sourceDir, file, outputDir, yearEnd, use } = parseArgs(process.argv);
  if (packageName && !PRODUCTS[packageName]) {
    console.error(`Unknown package: ${packageName}. Available: ${Object.keys(PRODUCTS).join(", ")}`);
    process.exit(1);
  }

  if (file) {
    await runFileMode(file, outputDir, packageName, { yearEnd, use });
    return;
  }

  const productMod = PRODUCTS[packageName];
  const resolvedSource = resolve(sourceDir);
  const resolvedOutput = resolve(outputDir);

  console.log(`=== export.js ===`);
  console.log(`Package:    ${packageName}`);
  console.log(`Source:     ${resolvedSource}`);
  console.log(`Output:     ${resolvedOutput}`);

  const inFolder = await workbookSetFromDirectory(resolvedSource);
  if (inFolder.names().length === 0) {
    console.error(`No xlsx file found in ${resolvedSource}`);
    process.exit(1);
  }

  const { set, notRead } = productMod.MULTI_FILE ? await packageInFolder(inFolder, packageName, { use }) : { set: inFolder, notRead: [] };

  const leftOut = [];
  const lines = await extractLines(set, packageName, undefined, leftOut);
  const book = await extractBook(set, packageName, lines, productMod.CELL_MAP);
  writeDiyaGlData(resolvedOutput, book, lines);
  console.log(`\nExported ${lines.length} transactions to ${resolvedOutput}`);
  const agreement = await workbookAgreement(set, packageName, book, lines);
  const notCarried = productMod.MULTI_FILE ? await payrollNotCarried(set, packageName, book) : [];
  sayWhatWasRead({ leftOut, agreement, notRead, notCarried, openingBalances: openingBalanceDifference(book, lines) });
  endOnAgreement(agreement);
}

// Only run as a CLI when invoked directly; a caller importing
// extractBookFromFile or buildFileReportDocument (the MCP server does both)
// must never trigger a second, argv-driven run of this file's own main().
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    if (err instanceof NoEntriesError) {
      console.error(err.message);
      process.exit(NO_ENTRIES_EXIT_CODE);
    }
    endOnError(err);
  });
}
