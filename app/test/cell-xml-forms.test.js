// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// cell-xml-forms.test.js — two spreadsheet programs can write one cell in two
// ways: a number with t="n" or with no type, the attributes in another order,
// an empty cell closed in one tag or in two. A package reads the same in each.

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "fs";
import { resolve } from "path";
import JSZip from "jszip";
import { readBookSource } from "../lib/diya-gl-interchange.js";
import { YearEndQuestionError } from "../lib/workbook-layouts.js";
import { PRODUCTS } from "../lib/products.js";
import { applyCellWrites } from "../lib/spreadsheet-runner.js";
import { asAnyYearPackage, entriesOfYear, todaysPackage, zipOfPackage } from "./helpers/any-year-package.js";

const TIMEOUT = 120000;
const CELL = /<c r="([A-Z]+\d+)"([^>]*?)(\/>|>([\s\S]*?)<\/c>)/g;

const FORMS = {
  "each number marked, the attributes turned round and each empty cell in two tags": (xml) =>
    xml.replace(CELL, (cell, ref, attributes, end, content) => {
      const isNumber = /<v>/.test(content ?? "") && !/\st="/.test(attributes);
      const turned = [...`${attributes}${isNumber ? ' t="n"' : ""}`.matchAll(/\s[\w:]+="[^"]*"/g)].reverse().join("");
      return `<c r="${ref}"${turned}${end === "/>" ? "></c>" : end}`;
    }),
  // The dates of the packages here fall in these days, and no amount is a whole number among them.
  "each date as a day in words, as a date cell holds it": (xml) =>
    xml.replace(CELL, (cell, ref, attributes, end, content) => {
      const serial = Number(/<v>(\d{5})<\/v>/.exec(content ?? "")?.[1]);
      if (/\st="/.test(attributes.replace(' t="n"', "")) || !(serial > 45600 && serial < 47000)) return cell;
      const day = new Date(Date.UTC(1899, 11, 30) + serial * 86400000).toISOString().slice(0, 10);
      const text = serial % 2 ? day : `${day}T00:00:00`;
      return `<c r="${ref}"${attributes.replace(' t="n"', "")} t="d"${end.replace(`<v>${serial}</v>`, `<v>${text}</v>`)}`;
    }),
  "no number marked": (xml) => xml.replace(CELL, (cell, ref, attributes, end) => `<c r="${ref}"${attributes.replace(' t="n"', "")}${end}`),
};

async function inForm(files, form) {
  const written = {};
  for (const [name, bytes] of Object.entries(files)) {
    const zip = await JSZip.loadAsync(bytes);
    for (const path of Object.keys(zip.files).filter((entry) => /^xl\/worksheets\/[^/]+\.xml$/.test(entry))) {
      zip.file(path, form(await zip.file(path).async("string")));
    }
    written[name] = await zip.generateAsync({ type: "nodebuffer" });
  }
  return written;
}

const exampleFiles = (name) => {
  const directory = resolve(process.cwd(), "examples", name);
  return Object.fromEntries(
    readdirSync(directory)
      .filter((file) => file.endsWith(".xlsx"))
      .map((file) => [file, readFileSync(resolve(directory, file))]),
  );
};

async function withWrites(files, writes) {
  const changed = { ...files };
  for (const [file, cells] of Object.entries(writes)) {
    const name = file === "*" ? Object.keys(files)[0] : file;
    changed[name] = Buffer.from(await applyCellWrites(files[name], cells, { refreshFormulaResults: false }));
  }
  return changed;
}

async function read(files, options = {}) {
  const [name] = Object.keys(files);
  const isPackage = Object.keys(files).length > 1;
  const source = await readBookSource(isPackage ? await zipOfPackage(files) : files[name], isPackage ? "package.zip" : name, {
    products: PRODUCTS,
    ...options,
  });
  const { lines, book, leftOut, overtyped, agreement, layout } = source;
  return { lines, book, leftOut, overtyped, agreement, layout };
}

const YEAR_END = "2026-10-31";
const anyYearPackage = async (options) => {
  const entries = entriesOfYear(YEAR_END);
  entries["Purchases.xlsx"][2] = { B9: "Example Seller", E9: "o", F9: 40 };
  entries["Sales.xlsx"][3] = { F1: 5 };
  return asAnyYearPackage(await todaysPackage(YEAR_END, entries), YEAR_END, options);
};

// Each package has a row that is left out and a formula that is typed over.
const PACKAGES = {
  "Basic Sole Trader": () =>
    withWrites(exampleFiles("bst-latest"), { "*": { "PurchasesMay": { G190: 40 }, "Profit & Loss Acc": { C22: 5 } } }),
  "Taxi Driver": () => withWrites(exampleFiles("taxi-latest"), { "*": { "PurchasesMay": { F190: 40 }, "Profit & Loss Acc": { B5: 5 } } }),
  "Self Employed": () =>
    withWrites(exampleFiles("se-latest"), {
      "Sales.xlsx": { May: { H4: 12.5, G290: 40 }, Jul: { G1: 5 } },
      "Financialaccounts.xlsx": { Wagesinterface: { C6: 900 } },
    }),
  "Company": () =>
    withWrites(exampleFiles("ltd-latest"), {
      "Purchases.xlsx": { Jun: { F1: 5, F290: 40 } },
      "Financialaccounts.xlsx": { WagesInterface: { C6: 900 } },
    }),
  "Company for any year end": () => anyYearPackage(),
};

describe.each(Object.entries(PACKAGES))("a filled %s package", (name, filled) => {
  it(
    "gives the same lines, book, rows left out, formulas typed over and comparison in each form",
    async () => {
      const files = await filled();
      const before = await read(files);
      expect(before.lines.length).toBeGreaterThan(8);
      expect(before.leftOut.length).toBeGreaterThan(0);
      expect(Object.keys(before.overtyped).length).toBeGreaterThan(0);
      expect(before.agreement.figures.length).toBeGreaterThan(0);
      for (const [form, rewrite] of Object.entries(FORMS)) expect(await read(await inForm(files, rewrite)), form).toEqual(before);
    },
    TIMEOUT,
  );
});

describe("the year end of a Company package for any year end", () => {
  const questionOf = (reading) =>
    reading.then(
      () => null,
      (error) => error,
    );

  it(
    "is asked for in each form where the entries belong to another year",
    async () => {
      const files = await anyYearPackage({ typed: "2026-04-30" });
      for (const [form, rewrite] of Object.entries(FORMS)) {
        const written = await inForm(files, rewrite);
        const question = await questionOf(read(written));
        expect(question, form).toBeInstanceOf(YearEndQuestionError);
        expect(question, form).toMatchObject({ stated: null, suggested: YEAR_END });
        await expect(read(written, { yearEnd: "2026-08-31" }), form).rejects.toThrow("they do not fit a year to 31 August 2026");
        expect((await read(written, { yearEnd: YEAR_END })).book.documentInfo.periodCoveredEnd, form).toBe(YEAR_END);
      }
    },
    TIMEOUT,
  );

  it(
    "is asked for where the dates are formulas",
    async () => {
      const entries = entriesOfYear(YEAR_END);
      const files = await asAnyYearPackage(await todaysPackage(YEAR_END, entries), YEAR_END, { typed: "2026-04-30" });
      const worked = await inForm(files, (xml) =>
        xml.replace(/(<c r="[AS](?:5|6)"[^>]*>)<v>(4\d{4})<\/v>/g, (cell, open, serial) => `${open}<f>${serial}+0</f><v>${serial}</v>`),
      );
      expect(await questionOf(read(worked))).toMatchObject({ name: "YearEndQuestionError", suggested: YEAR_END });
    },
    TIMEOUT,
  );

  it(
    "is asked for where there are entries and no date can be read, and the answer opens the package",
    async () => {
      const entries = entriesOfYear(YEAR_END);
      const undated = Object.fromEntries(
        Object.entries(entries).map(([file, months]) => [
          file,
          Object.fromEntries(
            Object.entries(months).map(([place, cells]) => [
              place,
              Object.fromEntries(Object.entries(cells).map(([ref, value]) => [ref, /^[AS]\d/.test(ref) ? "3rd of the month" : value])),
            ]),
          ),
        ]),
      );
      const files = await asAnyYearPackage(await todaysPackage(YEAR_END, undated), YEAR_END, { typed: "2026-04-30" });
      const question = await questionOf(read(files));
      expect(question).toBeInstanceOf(YearEndQuestionError);
      expect(question).toMatchObject({ stated: null, suggested: "2026-04-30" });
      expect(question.message).toBe(
        "This workbook has a year end of 30 April 2026, and none of its entries has a date that we can read. What is the year end?",
      );
      const answered = await questionOf(read(files, { yearEnd: YEAR_END }));
      expect(answered).not.toBeInstanceOf(YearEndQuestionError);
    },
    TIMEOUT,
  );

  it(
    "is not asked for where the package has no entry",
    async () => {
      const files = await asAnyYearPackage(await todaysPackage(YEAR_END), YEAR_END);
      expect(await questionOf(read(files))).not.toBeInstanceOf(YearEndQuestionError);
    },
    TIMEOUT,
  );
});
