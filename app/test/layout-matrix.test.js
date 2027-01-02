// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// layout-matrix.test.js — every layout of our packages that DIYA-GL reads, and
// every book format, gives the same figures as the present one: the fixture,
// the importer, the engine, and the saved book read back. Each layout also
// proves that the comparison can fail, with one figure typed over.

import { describe, it, expect, beforeAll } from "vitest";
import { readdirSync, readFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import JSZip from "jszip";
import { BST_ANCHORS } from "../lib/anchors/bst.js";
import { ltdAnchors } from "../lib/anchors/ltd.js";
import { AnchorError, validateAnchors } from "../lib/anchors/run.js";
import { SE_ANCHORS } from "../lib/anchors/se.js";
import { TAXI_ANCHORS } from "../lib/anchors/taxi.js";
import { calculateFromDiyaGl } from "../lib/diya-gl-calculator.js";
import { openWorkbookPackage, readBookSource, writeBookJson } from "../lib/diya-gl-interchange.js";
import { diyaGlToScenario } from "../lib/diya-gl-loader.js";
import { loadTaxDataForBook, saveWorkbookFiles } from "../lib/product-workbook.js";
import { AGREEMENT_FIGURES, AGREEMENT_STATES, differingFigures } from "../lib/workbook-agreement.js";
import { SUPPORTED_BOOK_FORMATS } from "../lib/workbook-layouts.js";
import { workbookSetFromZipBytes } from "../lib/workbook-set.js";
import {
  fixtureOfLayout,
  READ_LAYOUTS,
  readPackage,
  TODAYS_LAYOUTS,
  workbooksOfFixture,
  zipOfWorkbooks,
} from "../../scripts/build-layouts-lock.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const BOOKS = resolve(HERE, "fixtures", "layouts", "books");
const TIMEOUT = 60000;
const CHANGE = 1000;

/** The compared figures of a book, as the engine works them out. */
async function figuresOf(product, { book, lines }) {
  const taxData = await loadTaxDataForBook(book);
  const scenario = diyaGlToScenario(book, lines, product);
  const results = calculateFromDiyaGl(book, lines, product, taxData, { ...scenario, ...scenario.expected });
  return Object.fromEntries(AGREEMENT_FIGURES[product].map(([name, sheet, cell]) => [name, results[sheet][cell]]));
}

const savedAndReadBack = ({ book, lines }) => readBookSource(new TextEncoder().encode(writeBookJson(book, lines)), "book.json");

const readFixture = async (fixture) => readPackage(await workbooksOfFixture(fixture));

describe.each(READ_LAYOUTS)("$id: $name", ({ id, product }) => {
  let source;
  let present;

  beforeAll(async () => {
    source = await readFixture(fixtureOfLayout(id));
    present = id === TODAYS_LAYOUTS[product] ? source : await readFixture(fixtureOfLayout(TODAYS_LAYOUTS[product]));
  }, TIMEOUT);

  it("is known as itself, and no row of it is left out", () => {
    expect(source).toMatchObject({ product, layout: id, leftOut: [] });
  });

  it("gives the lines and the book of the present layout", () => {
    expect(source.lines.length).toBeGreaterThan(1);
    expect(source.lines).toEqual(present.lines);
    expect(source.book).toEqual(present.book);
  });

  it("has accounts that agree with the engine, and the same figures when its saved book is read back", async () => {
    expect(source.agreement.state).toBe(AGREEMENT_STATES.agrees);
    const workbook = Object.fromEntries(source.agreement.figures.map(({ name, workbook: saved }) => [name, saved]));
    const figures = await figuresOf(product, source);
    for (const [name, figure] of Object.entries(figures)) expect(figure, name).toBeCloseTo(workbook[name], 2);
    expect(figures.Turnover).toBeGreaterThan(0);
    expect(await figuresOf(product, await savedAndReadBack(source))).toEqual(figures);
  });

  it(
    "says so when one figure of its accounts is typed over",
    async () => {
      const [name, sheet, cell] = AGREEMENT_FIGURES[product].find(([figure]) => figure === "Profit before tax");
      const fixture = fixtureOfLayout(id);
      const file = fixture.files["Financialaccounts.xlsx"] ? "Financialaccounts.xlsx" : Object.keys(fixture.files)[0];
      fixture.files[file][sheet][cell] += CHANGE;
      const { agreement } = await readFixture(fixture);
      expect(differingFigures(agreement).map((figure) => figure.name)).toEqual([name]);
    },
    TIMEOUT,
  );
});

describe.each(Object.entries(TODAYS_LAYOUTS))("the %s book of its fixtures", (product, layout) => {
  it(
    "has the same figures when it is saved as today's package and read back",
    async () => {
      const source = await readFixture(fixtureOfLayout(layout));
      const { files } = await saveWorkbookFiles(source.book, source.lines);
      const again = await readPackage(
        Object.fromEntries(files.filter(({ name }) => name.endsWith(".xlsx")).map(({ name, bytes }) => [name, bytes])),
      );
      expect(again.layout).toBe(layout);
      expect(again.agreement.state).toBe(AGREEMENT_STATES.agrees);
      expect(await figuresOf(product, again)).toEqual(await figuresOf(product, source));
    },
    TIMEOUT,
  );
});

// ── the books that each release wrote ──

const BOOK_FORMATS = readdirSync(BOOKS).sort();
const PRESENT_FORMAT = BOOK_FORMATS.at(-1);

const filesOfBook = (format, product) => ({
  toml: readFileSync(resolve(BOOKS, format, product, "book.toml"), "utf8"),
  jsonl: readFileSync(resolve(BOOKS, format, product, "lines.jsonl"), "utf8"),
});

async function openedBook({ toml, jsonl }) {
  const zip = new JSZip();
  zip.file("book.toml", toml);
  zip.file("lines.jsonl", jsonl);
  return readBookSource(await zip.generateAsync({ type: "uint8array" }), "book.zip");
}

it("has a book of each format that DIYA-GL reads", () => {
  const formats = SUPPORTED_BOOK_FORMATS.filter(({ reads }) => reads).map(({ format }) => format.replace("/", "-"));
  expect(BOOK_FORMATS).toEqual(expect.arrayContaining(formats));
  expect(PRESENT_FORMAT).toBe(formats.at(-1));
});

describe.each(BOOK_FORMATS.flatMap((format) => Object.keys(TODAYS_LAYOUTS).map((product) => ({ format, product }))))(
  "the $product book that $format wrote",
  ({ format, product }) => {
    it("gives the figures of the present format, and the same again when it is saved", async () => {
      const book = filesOfBook(format, product);
      expect(book.toml).toContain(`"diya-gl:formatVersion" = "${format.replace(/-(\d)$/, "/$1")}"`);
      const source = await openedBook(book);
      const figures = await figuresOf(product, source);
      expect(figures.Turnover).toBeGreaterThan(0);
      expect(figures).toEqual(await figuresOf(product, await openedBook(filesOfBook(PRESENT_FORMAT, product))));
      expect(await figuresOf(product, await savedAndReadBack(source))).toEqual(figures);
    });

    it("gives another turnover when one sale of it is changed", async () => {
      const { toml, jsonl } = filesOfBook(format, product);
      const lines = jsonl.trim().split("\n").map(JSON.parse);
      lines.find(({ sourceJournalID }) => sourceJournalID === "sales").amount += CHANGE;
      const changed = await openedBook({ toml, jsonl: lines.map((line) => JSON.stringify(line)).join("\n") });
      const present = await openedBook(filesOfBook(PRESENT_FORMAT, product));
      expect((await figuresOf(product, changed)).Turnover).toBeGreaterThan((await figuresOf(product, present)).Turnover);
    });
  },
);

// ── a heading that an older layout lacks ──

const ANCHORS = { bst: BST_ANCHORS, taxi: TAXI_ANCHORS, se: SE_ANCHORS, ltd: ltdAnchors(3) };

// What a guard with one more required heading says of each layout that is read.
async function layoutsRefusedWith(product, file, header) {
  const table = {
    ...ANCHORS[product],
    [file]: { ...ANCHORS[product][file], headers: [...(ANCHORS[product][file].headers ?? []), header] },
  };
  const refused = [];
  for (const { id } of READ_LAYOUTS.filter((layout) => layout.product === product)) {
    const zip = await zipOfWorkbooks(await workbooksOfFixture(fixtureOfLayout(id)));
    const { set } = await openWorkbookPackage(await workbookSetFromZipBytes(zip));
    await validateAnchors(set, table, product).catch((error) => {
      if (!(error instanceof AnchorError)) throw error;
      refused.push(id);
    });
  }
  return refused;
}

describe("a guard that asks for a heading", () => {
  it(
    "is refused by each older layout that lacks it",
    async () => {
      const entertainment = { sheet: "Apr", cell: "AJ4", label: "E" };
      expect(await layoutsRefusedWith("ltd", "Purchases.xlsx", entertainment)).toEqual(["company-2026-08", "company-2025", "company-any"]);
      expect(await layoutsRefusedWith("ltd", "Purchases.xlsx", { ...entertainment, addedLater: true })).toEqual([]);
      const buildings = { sheet: "Schedule", cell: "C114", label: "Building name" };
      expect(await layoutsRefusedWith("se", "Fixedassets.xlsx", buildings)).toEqual(["se-2024", "se-2026-08"]);
      const cars = { sheet: "Fixed Assets", cell: "A46", label: "Cars bought in the year" };
      expect(await layoutsRefusedWith("taxi", "*", cars)).toEqual(["taxi-2024", "taxi-2026-03"]);
    },
    TIMEOUT,
  );
});
