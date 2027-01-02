// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// payslip-places.recalc.spec.js — the row, the tab and the day of each payslip
// of a book in its package, worked out by LibreOffice: each employee's pay to
// date, the printed payslip and the accounts. The book read from the package
// and the package that it is saved as have the same figures.

import { describe, it, expect } from "vitest";
import { readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { parse } from "smol-toml";
import { runBookChecks } from "../lib/book-checks.js";
import { buildSelfEmploymentQuarterlyUpdates } from "../lib/calculators/se-derivations.js";
import { buildNewBook } from "../lib/diya-gl-new-book.js";
import { readBookSource } from "../lib/diya-gl-interchange.js";
import { payeByTaxMonth } from "../lib/paye-report.js";
import { saveWorkbookFiles } from "../lib/product-workbook.js";
import { PRODUCTS } from "../lib/products.js";
import { applyCellWrites } from "../lib/spreadsheet-runner.js";
import { HUB_WORKBOOK, recalculateSet, sheetCells } from "../lib/workbook-recalc.js";
import { failing, pageOf } from "./helpers/recalculated-book.js";
import { RUN_PRODUCTS } from "./helpers/workbook-recalc-books.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TIMEOUT = 900000;
const PAYSLIPS = "Payslips.xlsx";
const BOOKS = {
  ltd: { yearEnd: "2026-03-31", rates: "ltd-2026.toml", account: "casual-wages", profit: "MnthP&L!B45" },
  se: { yearEnd: "2026-04-05", rates: "se-2025-2026.toml", account: "wages-and-salaries", profit: "Profit & Loss Account!B39" },
};
const PRODUCTS_WITH_PAYROLL = RUN_PRODUCTS.filter((product) => BOOKS[product]);

const person = (number, name, more) => ({
  employeeID: `E-${number}`,
  name,
  grossPay: 1000,
  payFrequency: "monthly",
  taxCode: "1257L",
  niCategory: "A",
  startDate: "2024-04-06",
  ...more,
});
const ANN = person(1, "Ann Example");
const BEN = person(2, "Ben Sample");

const payslip = (number, employee, postingDate, gross, { tax = gross / 10 } = {}) => ({
  "entryNumber": `P-${number}`,
  "sourceJournalID": "payroll",
  postingDate,
  "amount": gross,
  "detailComment": employee.name,
  "diya-gl:employeeID": employee.employeeID,
  "diya-gl:grossPay": gross,
  "diya-gl:incomeTax": tax,
  "diya-gl:employeeNI": gross / 20,
  "diya-gl:employerNI": gross / 8,
  "diya-gl:netPay": gross - tax - gross / 20,
});

function bookWith(product, { employees, payroll, ...own }) {
  const { yearEnd, rates, account } = { ...BOOKS[product], ...own };
  const form = { product, businessName: "Example Trading", yearEnd, vatRegistered: false };
  const book = buildNewBook(form, parse(readFileSync(join(ROOT, "app", "data", rates), "utf8")));
  const sale = {
    entryNumber: "S-1",
    sourceJournalID: "sales",
    accountMainID: "sales-product-a",
    amount: 90000,
    documentType: "invoice",
    postingDate: `${Number(yearEnd.slice(0, 4)) - 1}-09-10`,
    documentReference: "INV-1",
    detailComment: "Example Buyer",
    taxCode: "NA",
    taxRate: 0,
  };
  return { book: { ...book, employees }, lines: [sale, ...payroll.map((line) => ({ ...line, accountMainID: account }))] };
}

// A book's package with what a person typed on its payslip tabs, worked out:
// its cells by place, and the book read from it.
async function throughLibreOffice(product, name, { book, lines }, typed) {
  const { files, ...told } = await saveWorkbookFiles(book, lines);
  const workbooks = Object.fromEntries(files.filter((file) => file.name.endsWith(".xlsx")).map((file) => [file.name, file.bytes]));
  if (typed) workbooks[PAYSLIPS] = await applyCellWrites(workbooks[PAYSLIPS], typed, { refreshFormulaResults: false });
  const dir = join(ROOT, "target", "workbook-recalc", product, "payslip-places", name);
  rmSync(dir, { recursive: true, force: true });
  const workedOut = await recalculateSet(workbooks, dir);
  const [hub, payslips] = await Promise.all([sheetCells(workedOut[HUB_WORKBOOK]), sheetCells(workedOut[PAYSLIPS])]);
  const zip = new JSZip();
  for (const [file, bytes] of Object.entries(workedOut)) zip.file(file, bytes);
  const source = await readBookSource(await zip.generateAsync({ type: "uint8array" }), "package.zip", { products: PRODUCTS });
  const errors = [];
  for (const [file, bytes] of Object.entries(workedOut)) {
    for (const [cell, { value }] of await sheetCells(bytes)) if (value?.error) errors.push(`${file} ${cell} ${value.error}`);
  }
  return { told, source, errors, profit: hub.get(BOOKS[product].profit)?.value, at: (cell) => payslips.get(cell)?.value };
}

const figuresOf = (lines) =>
  lines
    .filter((line) => line.sourceJournalID === "payroll")
    .map((line) => [line.postingDate, line.detailComment, line.amount, line["diya-gl:incomeTax"]]);

const PRINTED = ["M8", "I9", "G14", "H14", "I14", "M14", "G16", "H16", "I16", "M16", "M18"];
const asPrinted = (value) => (typeof value === "string" ? value.trim() : (value ?? ""));
const pageAsPrinted = (valueAt) => Object.fromEntries(PRINTED.map((cell) => [cell, asPrinted(valueAt(cell))]));

describe.each(PRODUCTS_WITH_PAYROLL)("each employee's own row of a %s package", (product) => {
  it(
    "adds up a starter's pay to date apart from the leaver's",
    async () => {
      const book = bookWith(product, {
        employees: [
          { ...ANN, leavingDate: "2025-06-20" },
          { ...BEN, startDate: "2025-07-07" },
        ],
        payroll: [
          payslip(1, ANN, "2025-05-30", 1000),
          payslip(2, ANN, "2025-06-20", 400, { tax: -350 }),
          payslip(3, BEN, "2025-07-31", 1200),
          payslip(4, BEN, "2025-08-29", 1200),
        ],
      });
      const { at, source } = await throughLibreOffice(product, "starter", book);
      expect(["F52", "M52", "V52", "W52"].map((cell) => at(`Aug!${cell}`))).toEqual(["Ben Sample", 1200, 2400, 240]);
      expect(["V51", "W51"].map((cell) => at(`Aug!${cell}`))).toEqual([1400, -250]);
      expect(figuresOf(source.lines)).toEqual(figuresOf(book.lines));
    },
    TIMEOUT,
  );

  it(
    "has both payslips of a month, added up",
    async () => {
      const payroll = [payslip(1, BEN, "2025-05-09", 500), payslip(2, ANN, "2025-05-09", 300), payslip(3, BEN, "2025-05-23", 500)];
      const book = bookWith(product, { employees: [ANN, BEN], payroll });
      const { at, profit } = await throughLibreOffice(product, "two-payslips", book);
      expect([at("May!M51"), at("May!M52"), at("May!N52"), at("May!T52")]).toEqual([300, 1000, 100, 125]);
      expect(profit).toBe(90000 - 1300 * 1.125);
    },
    TIMEOUT,
  );
});

// A row as a person types it, with the pay in the overtime column.
const typedPay = (row, name, gross) => ({
  [`F${row}`]: name,
  [`L${row}`]: gross,
  [`N${row}`]: gross / 10,
  [`O${row}`]: gross / 20,
  [`T${row}`]: gross / 8,
});

describe.each(PRODUCTS_WITH_PAYROLL)("a payslip typed under another name on an employee's row of a %s package", (product) => {
  it.each([
    ["a new surname", { Apr: typedPay(51, "Ann Example", 1000), May: typedPay(51, "Ann Married", 1000) }, ["Ann Example", "Ann Married"]],
    ["the surname alone", { Apr: { ...typedPay(51, "Example", 1000), ...typedPay(52, "Ben Sample", 1500) } }, ["Example", "Ben Sample"]],
    ["a weekly row", { Apr: { ...typedPay(11, "Ann Married", 400), ...typedPay(21, "Ann Married", 600) } }, ["Ann Married"]],
  ])(
    "is that employee's with %s, and is in the package that the book is saved as",
    async (title, typed, names) => {
      const name = title.replaceAll(" ", "-");
      const first = await throughLibreOffice(product, name, bookWith(product, { employees: [ANN, BEN], payroll: [] }), typed);
      const payroll = first.source.lines.filter((line) => line.sourceJournalID === "payroll");
      expect(payroll.map((line) => line.detailComment)).toEqual(names);
      const [ann] = first.source.book.employees;
      for (const line of payroll) {
        expect(line["diya-gl:employeeID"]).toBe(
          line.detailComment.startsWith("Ben") || line.detailComment === ann.name ? undefined : ann.employeeID,
        );
      }
      const again = await throughLibreOffice(product, `${name}-again`, first.source);
      expect(again.told).not.toHaveProperty("leftOut");
      expect(figuresOf(again.source.lines)).toEqual(figuresOf(first.source.lines));
      expect(again.profit).toBe(first.profit);
      expect(runBookChecks(first.source).results.find(({ id }) => /names-employee$/.test(id)).result).toBe("pass");
    },
    TIMEOUT,
  );
});

describe.each(PRODUCTS_WITH_PAYROLL)("the one date of a month's payslips in a %s package", (product) => {
  it(
    "is the last payslip's, and the save names the payslip that moves to the next tax month",
    async () => {
      const weeks = ["2025-10-03", "2025-10-10", "2025-10-17", "2025-10-24", "2025-10-31"];
      const payroll = weeks.map((day, index) => payslip(index + 1, ANN, day, 300));
      const book = bookWith(product, { employees: [{ ...ANN, payFrequency: "weekly" }, BEN], payroll });
      const { told, source, profit } = await throughLibreOffice(product, "five-weeks", book);
      expect(figuresOf(source.lines)).toEqual([["2025-10-31", "Ann Example", 1500, 150]]);
      expect(profit).toBe(90000 - 1500 * 1.125);
      expect(told.movedPayslips).toMatchObject([
        { entryNumber: "P-1", date: "2025-10-03", paidOn: "2025-10-31", employee: "Ann Example", paye: 82.5 },
      ]);
      const due = (read) => payeByTaxMonth(read.book, read.lines).months.map((month) => [month.taxMonth, month.due]);
      expect(due(book)).toEqual([
        ["2025-09", 82.5],
        ["2025-10", 330],
      ]);
      expect(due(source)).toEqual([["2025-10", 412.5]]);
    },
    TIMEOUT,
  );
});

describe.runIf(RUN_PRODUCTS.includes("se"))("a payslip of the last five days of a Self Employed tax year", () => {
  it(
    "is on the tab of March, and stays in the last quarter and the last tax month",
    async () => {
      const payroll = [payslip(1, ANN, "2025-04-30", 1000), payslip(2, ANN, "2026-03-31", 1000), payslip(3, ANN, "2026-04-03", 300)];
      const book = bookWith("se", { employees: [ANN, BEN], payroll });
      const { told, source, at } = await throughLibreOffice("se", "year-end", book);
      expect([at("Apr!M51"), at("Mar!M71"), at("Mar!V71")]).toEqual([1000, 1300, 2300]);
      expect(told).not.toHaveProperty("movedPayslips");
      expect(figuresOf(source.lines)).toEqual([
        ["2025-04-30", "Ann Example", 1000, 100],
        ["2026-04-03", "Ann Example", 1300, 130],
      ]);
      const taxData = parse(readFileSync(join(ROOT, "app", "data", BOOKS.se.rates), "utf8"));
      const wagesOf = (read) =>
        buildSelfEmploymentQuarterlyUpdates(read.book, read.lines, taxData, { quarterlyPeriodType: "standard" }).periods.map(
          ({ periodExpenses }) => periodExpenses?.wagesAndStaffCosts ?? 0,
        );
      expect(wagesOf(book)).toEqual([1125, 0, 0, 1462.5]);
      expect(wagesOf(source)).toEqual(wagesOf(book));
      const due = (read) => payeByTaxMonth(read.book, read.lines).months.map((month) => [month.taxMonth, month.due]);
      expect(due(source)).toEqual(due(book));
      const again = await throughLibreOffice("se", "year-end-again", source);
      expect(figuresOf(again.source.lines)).toEqual(figuresOf(source.lines));
    },
    TIMEOUT,
  );
});

describe.each(PRODUCTS_WITH_PAYROLL)("the printed payslip of a %s package", (product) => {
  const april = "2025-04-30";
  const may = "2025-05-30";
  const weekly = { ...ANN, payFrequency: "weekly" };
  const notStarted = { ...ANN, startDate: "2025-08-07" };
  const hasLeft = { ...ANN, leavingDate: april };
  const annThenBen = [payslip(1, ANN, april, 1000), payslip(2, BEN, may, 800)];
  it.each([
    [
      "has the first employee's figures where another is the first in the book",
      ANN,
      [payslip(1, BEN, may, 800), payslip(2, ANN, may, 1000)],
      1000,
    ],
    ["has the pay to date alone in a month that does not pay the first employee", ANN, annThenBen, ""],
    ["has the pay to date alone in a month that pays nobody", ANN, [payslip(1, ANN, april, 1000), payslip(2, ANN, "2025-06-30", 900)], ""],
    ["is blank for a first employee who has not started", notStarted, [payslip(1, BEN, may, 800), payslip(2, ANN, "2025-08-29", 1000)], ""],
    ["is blank for a first employee who has left", hasLeft, annThenBen, ""],
    ["is blank for a first employee who is paid weekly", weekly, [payslip(1, ANN, may, 900)], ""],
  ])(
    "%s",
    async (title, first, payroll, grossPay) => {
      const book = bookWith(product, { employees: [first, BEN], payroll });
      const { at } = await throughLibreOffice(product, title.replaceAll(/[^a-z]+/gi, "-"), book);
      const printed = pageAsPrinted((cell) => at(`Payslips!${cell}`));
      expect(printed.G14).toBe(grossPay);
      const { inputs, cells } = await pageOf(book);
      expect(pageAsPrinted((cell) => cells["Payslips.xlsx!Payslips"][cell])).toEqual(printed);
      const sheets = {
        ...cells,
        "Payslips.xlsx!Payslips": Object.fromEntries(["H3", "L7", "I10", ...PRINTED].map((cell) => [cell, at(`Payslips!${cell}`)])),
      };
      expect(failing(sheets, inputs).filter((name) => name.startsWith("Payslips"))).toEqual([]);
    },
    TIMEOUT,
  );
});

// The payroll year of a package to March 2026 and of one to June 2025 is the same.
const PAYROLL_YEAR_OPENS = "2025-04-06";
const JUNE = { yearEnd: "2025-06-30", rates: "ltd-2025.toml" };
const PAID_IN_JULY = [payslip(1, ANN, "2024-07-31", 1000), payslip(2, BEN, "2024-08-30", 800), payslip(3, BEN, "2025-05-30", 800)];
const PAID_TO_OCTOBER = [...[7, 8, 9].map((month) => payslip(month, ANN, `2024-0${month}-30`, 1000)), payslip(10, ANN, "2024-10-31", 1000)];
const NOT_PAID = [payslip(1, BEN, "2025-04-30", 800), payslip(2, BEN, "2025-05-30", 800)];
const PAID_ALL_YEAR = [payslip(1, ANN, "2025-04-30", 1000), payslip(2, ANN, "2025-05-30", 1000), payslip(3, ANN, "2026-03-31", 1000)];

describe.each(PRODUCTS_WITH_PAYROLL)("an employee who left outside the payroll year of a %s package", (product) => {
  it.each([
    ...(product === "ltd"
      ? [
          ["before it, in the first month of a book to June", "2024-07-31", PAID_IN_JULY, JUNE],
          ["before it, in the fourth month of a book to June", "2024-10-31", PAID_TO_OCTOBER, JUNE],
          ["after it, past the end of a book to June", "2026-05-15", PAID_IN_JULY, JUNE],
        ]
      : []),
    ["before it and before the book", "2025-03-20", NOT_PAID, {}],
    ["before it, on its last day but one", "2025-04-04", NOT_PAID, {}],
    ["after it, past the end of the book", "2026-05-15", PAID_ALL_YEAR, {}],
  ])(
    "%s, puts no error in any cell, and the profit and the printed payslip are the page's",
    async (title, leavingDate, payroll, own) => {
      const book = bookWith(product, { employees: [{ ...ANN, leavingDate }, BEN], payroll, ...own });
      const name = `left-${title.replaceAll(/[^a-z]+/gi, "-")}`;
      const { at, errors, profit, source } = await throughLibreOffice(product, name, book);
      expect(errors).toEqual([]);
      const { cells } = await pageOf(book);
      const [, sheet, cell] = /^(.+)!(.+)$/.exec(BOOKS[product].profit);
      expect(profit).toBe(90000 - payroll.reduce((total, { amount }) => total + amount * 1.125, 0));
      expect(cells[sheet][cell]).toBeCloseTo(profit, 2);
      expect(pageAsPrinted((place) => cells["Payslips.xlsx!Payslips"][place])).toEqual(pageAsPrinted((place) => at(`Payslips!${place}`)));
      expect(figuresOf(source.lines)).toEqual(figuresOf(book.lines));
      const onTheSheet = leavingDate < PAYROLL_YEAR_OPENS ? PAYROLL_YEAR_OPENS : leavingDate;
      expect(source.book.employees[0].leavingDate).toBe(onTheSheet);
    },
    TIMEOUT,
  );
});
