// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// payroll-typed.js — a payroll typed into an empty package and worked out by
// LibreOffice, against the book read from it: the wages, the profit and what is
// owed to HMRC and the employees. The book is then saved as a package and
// worked out again. The specs that use it are apart, so that they run side by side.

import { describe, expect } from "vitest";
import { readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { parse } from "smol-toml";
import { buildNewBook } from "../../lib/diya-gl-new-book.js";
import { readBookSource } from "../../lib/diya-gl-interchange.js";
import { saveWorkbookFiles } from "../../lib/product-workbook.js";
import { PRODUCTS } from "../../lib/products.js";
import { applyCellWrites } from "../../lib/spreadsheet-runner.js";
import { HUB_WORKBOOK, recalculateSet, sheetCells } from "../../lib/workbook-recalc.js";
import { notCarriedToShow } from "../../lib/not-carried.js";
import { payeByTaxMonth } from "../../lib/paye-report.js";
import { pageOf } from "./recalculated-book.js";
import { RUN_PRODUCTS } from "./workbook-recalc-books.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const TIMEOUT = 900000;
export const PAYSLIPS = "Payslips.xlsx";

const FIGURES = {
  ltd: {
    employeesWages: "MnthP&L!B18",
    directorsWages: "MnthP&L!B19",
    employersNI: "MnthP&L!B20",
    profit: "MnthP&L!B45",
    netWagesOwed: "TrialBalance!EJ29",
    payeOwed: "TrialBalance!EJ34",
    payeSchedule: `${PAYSLIPS}!Payment!I`,
  },
  se: { wages: "Profit & Loss Account!B21", profit: "Profit & Loss Account!B39", payeSchedule: `${PAYSLIPS}!Payment!I` },
};
const SCHEDULE_ROWS = Array.from({ length: 12 }, (_, index) => 4 + index);

// Each figure to the penny, the PAYE schedule as the total of its twelve months.
const figuresOf = (product, valueAt) =>
  Object.fromEntries(
    Object.entries(FIGURES[product]).map(([figure, place]) => {
      const cells = place.endsWith("!I") ? SCHEDULE_ROWS.map((row) => `${place}${row}`) : [place];
      const total = cells.reduce((sum, cell) => sum + (Number(valueAt(cell)) || 0), 0);
      return [figure, Math.round(total * 100) / 100 || 0];
    }),
  );

export const person = (number, name, more) => ({
  employeeID: `E-${number}`,
  name,
  grossPay: 1000,
  payFrequency: "monthly",
  taxCode: "1257L",
  niCategory: "A",
  startDate: "2024-04-06",
  ...more,
});
export const ANN = person(1, "Ann Example");
export const ANN_WEEKLY = { ...ANN, payFrequency: "weekly" };
export const BEN = person(2, "Ben Sample");

// A row as a person types it: the pay in the overtime column, from which the
// row works out the gross and the net pay.
export const pay = (row, gross, { tax = gross / 10, ni = gross / 20, employerNI = gross / 8 } = {}) => ({
  [`L${row}`]: gross,
  [`N${row}`]: tax,
  [`O${row}`]: ni,
  [`T${row}`]: employerNI,
});
// The name of a monthly row is a formula that gives the surname alone.
export const payNamed = (row, name, gross, figures) => ({ ...pay(row, gross, figures), [`F${row}`]: name });

function emptyBook(product, { yearEnd = "2026-03-31", employees }) {
  const rates = product === "se" ? "se-2025-2026.toml" : `ltd-${yearEnd.slice(0, 4)}.toml`;
  const form = { product, businessName: "Example Trading", yearEnd, vatRegistered: false };
  const book = buildNewBook(form, parse(readFileSync(join(ROOT, "app", "data", rates), "utf8")));
  const sale = { entryNumber: "S-1", sourceJournalID: "sales", accountMainID: "sales-product-a", amount: 90000, documentType: "invoice" };
  const postingDate = `${Number(yearEnd.slice(0, 4)) - 1}-09-10`;
  return {
    book: { ...book, employees },
    lines: [{ ...sale, postingDate, documentReference: "INV-1", detailComment: "Example Buyer", taxCode: "NA", taxRate: 0 }],
  };
}

async function workbooksOf({ book, lines }) {
  const { files } = await saveWorkbookFiles(book, lines);
  return Object.fromEntries(files.filter(({ name }) => name.endsWith(".xlsx")).map(({ name, bytes }) => [name, bytes]));
}

async function workedOut(product, name, workbooks) {
  const dir = join(ROOT, "target", "workbook-recalc", product, "payroll-typed", name);
  rmSync(dir, { recursive: true, force: true });
  const files = await recalculateSet(workbooks, dir);
  const [hub, payslips] = await Promise.all([sheetCells(files[HUB_WORKBOOK]), sheetCells(files[PAYSLIPS])]);
  const valueAt = (place) => (place.startsWith(PAYSLIPS) ? payslips.get(place.slice(PAYSLIPS.length + 1)) : hub.get(place))?.value;
  // What the PAYE schedule asks for in each month, with a month below nil as a credit.
  const schedule = SCHEDULE_ROWS.map((row) => Math.round((Number(valueAt(`${PAYSLIPS}!Payment!I${row}`)) || 0) * 100) / 100 || 0);
  return { files, figures: figuresOf(product, valueAt), schedule };
}

async function onPage(product, source) {
  const { cells } = await pageOf(source);
  return figuresOf(product, (place) => {
    const cut = place.lastIndexOf("!");
    return cells[place.slice(0, cut)]?.[place.slice(cut + 1)];
  });
}

/**
 * The workbook's figures for a payroll typed in it, and the book's read from it
 * and from the package that the book is saved as, which are always the same.
 */
export async function readFromTyped(product, name, { writes, ...start }) {
  const workbooks = await workbooksOf(emptyBook(product, start));
  for (const [file, sheets] of Object.entries(writes)) {
    workbooks[file] = await applyCellWrites(workbooks[file], sheets, { refreshFormulaResults: false });
  }
  const before = await workedOut(product, name, workbooks);
  const zip = new JSZip();
  for (const [file, bytes] of Object.entries(before.files)) zip.file(file, bytes);
  const source = await readBookSource(await zip.generateAsync({ type: "uint8array" }), "package.zip", { products: PRODUCTS });
  const ours = await onPage(product, source);
  const again = await workedOut(product, `${name}-again`, await workbooksOf(source));
  expect(again.figures).toEqual(ours);
  const payroll = source.lines.filter((line) => line.sourceJournalID === "payroll");
  const named = (path) =>
    notCarriedToShow(source.notCarried)
      .filter((entry) => entry.path === path)
      .map(({ sheet, row, code, values, difference }) => ({ at: `${sheet}!${row}`, code, ...values, difference }));
  const due = ({ book, lines }) => payeByTaxMonth(book, lines);
  const second = new JSZip();
  for (const [file, bytes] of Object.entries(again.files)) second.file(file, bytes);
  const secondSource = await readBookSource(await second.generateAsync({ type: "uint8array" }), "package.zip", { products: PRODUCTS });
  return {
    workbook: before.figures,
    schedule: before.schedule,
    ours,
    payroll,
    named,
    book: source.book,
    paye: due(source),
    payeAgain: due(secondSource),
    payrollAgain: secondSource.lines.filter((line) => line.sourceJournalID === "payroll"),
  };
}

/**
 * Tests for each product that has payroll, skipped where the run is of another
 * product: a spec with no suite at all fails.
 */
export function describeWithPayroll(titleOf, tests) {
  for (const product of Object.keys(FIGURES)) describe.runIf(RUN_PRODUCTS.includes(product))(titleOf(product), () => tests(product));
}

// What each month is due, or is in credit, before a credit of an earlier month is used.
export const ownDue = ({ months }) =>
  Object.fromEntries(
    months.map(({ taxMonth, due, creditUsed, credit }) => [taxMonth, Math.round((due + creditUsed - credit) * 100) / 100]),
  );
