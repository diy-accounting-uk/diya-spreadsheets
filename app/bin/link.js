#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// link.js — print the diya-gl.co.uk link that opens a whole book, the book
// carried in the URL fragment.
//
// Usage:
//   node app/bin/link.js examples/basic-taxi-driver
//   node app/bin/link.js my-book-diya-gl.zip
//   node app/bin/link.js my-book.json --base http://localhost:8080
//
// The book is a directory holding book.toml and lines.jsonl, or any diya-gl
// zip, JSON or workbook file diya-gl-interchange.js reads. The link goes to stdout;
// its length, any warning, the rows of a workbook that the book leaves out, and
// how the workbook's own accounts compare with the figures worked out from its
// entries go to stderr.

import { existsSync, readFileSync, statSync } from "fs";
import { join, resolve } from "path";
import { fileURLToPath } from "url";
import { parseDiyaGlData } from "../lib/diya-gl-loader.js";
import { readBookSource } from "../lib/diya-gl-interchange.js";
import { frcSuiteConcepts } from "../lib/frc-suite-concepts-node.js";
import { canonicalBookToml, canonicalLinesJsonl } from "../lib/diya-gl-canonical.js";
import { productIdOf } from "../lib/xlsx-exporter.js";
import { PRODUCTS } from "../lib/products.js";
import { encodeBookFragment, FRAGMENT_KEY } from "../lib/diya-gl-link.js";
import { sayRefusal, sayWhatWasRead, USE_USAGE, YEAR_END_USAGE } from "./export.js";
import { exitWithUsageOnHelp } from "../lib/cli-help.js";

const DEFAULT_BASE = "https://diya-gl.co.uk";
const USAGE =
  "Usage: diya-gl link <book directory | diya-gl zip | diya-gl JSON file | workbook> [--base <url>] [--year-end <YYYY-MM-DD>] [--use <name.xlsx>]\n" +
  `${YEAR_END_USAGE}\n${USE_USAGE}`;

function parseArgs(argv) {
  const args = argv.slice(2);
  let base = DEFAULT_BASE;
  let yearEnd;
  const use = [];
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--base") {
      base = args[++i];
      if (!base) throw new Error(`--base needs a URL. ${USAGE}`);
    } else if (args[i] === "--year-end") {
      yearEnd = args[++i];
      if (!yearEnd) throw new Error(`--year-end needs a date. ${USAGE}`);
    } else if (args[i] === "--use") {
      if (!args[++i]) throw new Error(`--use needs the name of a workbook. ${USAGE}`);
      use.push(args[i]);
    } else {
      positional.push(args[i]);
    }
  }
  if (positional.length !== 1) throw new Error(USAGE);
  return { source: positional[0], base: base.replace(/\/+$/, ""), yearEnd, use };
}

async function readBookText(source, { yearEnd, use }) {
  const path = resolve(source);
  if (!existsSync(path)) throw new Error(`${source} does not exist.`);
  if (statSync(path).isDirectory()) {
    if (yearEnd !== undefined) throw new Error("--year-end goes with a workbook. A book directory has its own year end.");
    if (use?.length > 0) throw new Error("--use goes with a zip of workbooks. A book directory has one of each.");
    const toml = readFileSync(join(path, "book.toml"), "utf8");
    const lines = readFileSync(join(path, "lines.jsonl"), "utf8");
    return { toml, lines, book: parseDiyaGlData(toml, lines).book };
  }
  const read = await readBookSource(readFileSync(path), source, {
    products: PRODUCTS,
    suiteConcepts: frcSuiteConcepts,
    yearEnd,
    use,
  });
  const { book, lines } = read;
  return { read, toml: canonicalBookToml(book), lines: canonicalLinesJsonl(lines, book), book };
}

export async function readBookFragment(source, options = {}) {
  const { toml, lines, book, read = {} } = await readBookText(source, options);
  const declared = book.entityInformation && book.entityInformation["diya-gl:product"];
  const product = productIdOf(declared);
  if (!product)
    throw new Error(`The book declares no product with a page: entityInformation."diya-gl:product" is ${JSON.stringify(declared)}.`);
  return { product, read, ...encodeBookFragment({ toml, lines }) };
}

export async function bookLink(source, base = DEFAULT_BASE, options = {}) {
  const { product, fragment, length, warning, read } = await readBookFragment(source, options);
  return { url: `${base}/${product}.html#${FRAGMENT_KEY}=${fragment}`, length, warning, read };
}

async function main() {
  exitWithUsageOnHelp(process.argv, USAGE);
  const { source, base, yearEnd, use } = parseArgs(process.argv);
  const { url, length, warning, read } = await bookLink(source, base, { yearEnd, use });
  console.log(url);
  console.error(`Fragment length: ${length} characters`);
  if (warning) console.error(`Warning: ${warning}`);
  sayWhatWasRead(read);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    sayRefusal(error);
    process.exit(1);
  });
}
