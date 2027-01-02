#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// write-workbook.js — diya-gl data in, an Excel package out. The other
// direction from export.js: this takes a book.toml + lines.jsonl (or any of
// the kinds diya-gl-interchange.js reads) and writes the workbook(s) the
// template composes them onto, through product-workbook.js's saveWorkbook
// path. No LibreOffice: the writes land as cached formula results the same
// way the books page's client-side export does, never a recalculation pass.
// The rows of a workbook given as --file that the book leaves out, and how its
// accounts compare with the figures worked out from its entries, go to standard error.
//
// Usage:
//   node app/bin/write-workbook.js --data examples/precision-code-ltd/bst --output-dir /tmp/out
//   node app/bin/write-workbook.js --file my-book-diya-gl.zip --output-dir /tmp/out
//   node app/bin/write-workbook.js --data examples/precision-code-ltd/full --zip --output-dir /tmp/out

import { readFileSync, writeFileSync, mkdirSync } from "fs";
import { resolve } from "path";
import { loadDiyaGlData } from "../lib/diya-gl-loader.js";
import { readBookSource } from "../lib/diya-gl-interchange.js";
import { frcSuiteConcepts } from "../lib/frc-suite-concepts-node.js";
import { saveWorkbook, saveWorkbookFiles, savePackageZip, productOf } from "../lib/product-workbook.js";
import { productModule, PRODUCTS } from "../lib/products.js";
import { unknownFields } from "../lib/diya-gl-schema.js";
import { placesInWords } from "../lib/unknown-fields.js";
import { endOnError, everyArg, sayWhatWasRead, USE_USAGE, YEAR_END_USAGE } from "./export.js";
import { exitWithUsageOnHelp } from "../lib/cli-help.js";

function parseArgs(argv) {
  const args = argv.slice(2);
  const getArg = (name) => {
    const idx = args.indexOf(name);
    return idx !== -1 && args[idx + 1] ? args[idx + 1] : null;
  };

  const dataDir = getArg("--data");
  const file = getArg("--file");
  const outputDir = getArg("--output-dir");
  const offset = getArg("--offset");
  const yearEnd = getArg("--year-end") ?? undefined;
  const use = everyArg(args, "--use");
  const asZip = args.includes("--zip");

  const usage =
    "Usage: diya-gl write-workbook --data <dir> --output-dir <dir> [--zip] [--offset <duration>]\n" +
    "   or: diya-gl write-workbook --file <path> --output-dir <dir> [--zip] [--year-end <YYYY-MM-DD>] [--use <name.xlsx>]\n" +
    `${YEAR_END_USAGE}\n${USE_USAGE}`;
  exitWithUsageOnHelp(argv, usage);

  if (!dataDir && !file) {
    console.error(usage);
    process.exit(1);
  }
  if (dataDir && file) {
    console.error("Error: --data and --file are mutually exclusive");
    process.exit(1);
  }
  if (dataDir && yearEnd) {
    console.error("Error: --year-end goes with --file");
    process.exit(1);
  }
  if (dataDir && use.length > 0) {
    console.error("Error: --use goes with --file");
    process.exit(1);
  }
  if (!outputDir) {
    console.error("Error: --output-dir is required");
    process.exit(1);
  }

  return { dataDir, file, outputDir, offset, asZip, yearEnd, use };
}

async function loadBookAndLines(dataDir, file, offset, { yearEnd, use }) {
  if (dataDir) {
    return loadDiyaGlData(resolve(dataDir), offset);
  }
  const bytes = readFileSync(resolve(file));
  const source = await readBookSource(bytes, file, {
    products: PRODUCTS,
    suiteConcepts: frcSuiteConcepts,
    yearEnd,
    use,
  });
  sayWhatWasRead(source);
  return source;
}

// The lines of the book that the workbook does not hold, the ones it holds
// without their tax code, and the payslips that it has in another tax month,
// each with its reason.
function sayWhatDiffers({ leftOut = [], codeLost = [], movedPayslips = [] }) {
  const say = (words, lines) => {
    for (const { entryNumber, date, account, amount, reason } of lines) {
      console.warn(`  ${words}: ${entryNumber ?? "a line"}, ${date}, ${account}, £${amount.toFixed(2)}: ${reason}`);
    }
  };
  say("Left out", leftOut);
  say("Tax code not in it", codeLost);
  for (const { entryNumber, employee, date, paidOn, paye, reason } of movedPayslips) {
    console.warn(
      `  Another day: ${entryNumber ?? "a payslip"}, ${employee}, ${date} is ${paidOn} in the workbook, with £${paye.toFixed(2)} of PAYE: ${reason}`,
    );
  }
}

async function main() {
  const { dataDir, file, outputDir, offset, asZip, yearEnd, use } = parseArgs(process.argv);
  const resolvedOutput = resolve(outputDir);

  console.log(`=== write-workbook.js ===`);
  console.log(`Source:     ${dataDir ? resolve(dataDir) : resolve(file)}`);
  console.log(`Output:     ${resolvedOutput}`);

  const { book, lines } = await loadBookAndLines(dataDir, file, offset, { yearEnd, use });
  const product = productModule(productOf(book));
  const unknown = unknownFields(book, lines);
  if (unknown.length > 0) console.warn(`  Left out, because a workbook has no place for them: ${placesInWords(unknown)}`);

  mkdirSync(resolvedOutput, { recursive: true });

  if (asZip) {
    const { zip, filename, ...differing } = await savePackageZip(book, lines);
    writeFileSync(resolve(resolvedOutput, filename), zip);
    console.log(`  Written: ${filename}`);
    sayWhatDiffers(differing);
    return;
  }

  if (product.MULTI_FILE) {
    const { files, ...differing } = await saveWorkbookFiles(book, lines);
    for (const { name, bytes } of files) {
      writeFileSync(resolve(resolvedOutput, name), bytes);
      console.log(`  Written: ${name}`);
    }
    sayWhatDiffers(differing);
  } else {
    const { workbook, filename, ...differing } = await saveWorkbook(book, lines);
    writeFileSync(resolve(resolvedOutput, filename), workbook);
    console.log(`  Written: ${filename}`);
    sayWhatDiffers(differing);
  }

  console.log(`\nWritten to ${resolvedOutput}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(endOnError);
}
