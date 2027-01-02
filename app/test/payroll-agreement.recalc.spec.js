// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// payroll-agreement.recalc.spec.js — a payroll typed into an empty package and
// worked out by LibreOffice, against the book read from it: the wages, the
// profit and what is owed to HMRC and the employees. The book is then saved as
// a package and worked out again. A figure that the book does not hold as the
// workbook does is named.

import { describe, it, expect } from "vitest";
import { readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { parse } from "smol-toml";
import { buildNewBook } from "../lib/diya-gl-new-book.js";
import { readBookSource } from "../lib/diya-gl-interchange.js";
import { saveWorkbookFiles } from "../lib/product-workbook.js";
import { PRODUCTS } from "../lib/products.js";
import { applyCellWrites } from "../lib/spreadsheet-runner.js";
import { HUB_WORKBOOK, recalculateSet, sheetCells } from "../lib/workbook-recalc.js";
import { pageOf } from "./helpers/recalculated-book.js";
import { RUN_PRODUCTS } from "./helpers/workbook-recalc-books.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TIMEOUT = 900000;
const PAYSLIPS = "Payslips.xlsx";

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
const ANN_WEEKLY = { ...ANN, payFrequency: "weekly" };
const BEN = person(2, "Ben Sample");

// A row as a person types it: the pay in the overtime column, from which the
// row works out the gross and the net pay.
const pay = (row, gross, { tax = gross / 10, ni = gross / 20, employerNI = gross / 8 } = {}) => ({
  [`L${row}`]: gross,
  [`N${row}`]: tax,
  [`O${row}`]: ni,
  [`T${row}`]: employerNI,
});
// The name of a monthly row is a formula that gives the surname alone.
const payNamed = (row, name, gross, figures) => ({ ...pay(row, gross, figures), [`F${row}`]: name });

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
  const dir = join(ROOT, "target", "workbook-recalc", product, "payroll-agreement", name);
  rmSync(dir, { recursive: true, force: true });
  const files = await recalculateSet(workbooks, dir);
  const [hub, payslips] = await Promise.all([sheetCells(files[HUB_WORKBOOK]), sheetCells(files[PAYSLIPS])]);
  const valueAt = (place) => (place.startsWith(PAYSLIPS) ? payslips.get(place.slice(PAYSLIPS.length + 1)) : hub.get(place))?.value;
  return { files, figures: figuresOf(product, valueAt) };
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
async function readFromTyped(product, name, { writes, ...start }) {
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
  const named = (path) => (source.notCarried ?? []).filter((entry) => entry.path === path).map(({ reason }) => reason);
  return { workbook: before.figures, ours, payroll, named, book: source.book };
}

const PRODUCTS_WITH_PAYROLL = RUN_PRODUCTS.filter((product) => FIGURES[product]);

describe.each(PRODUCTS_WITH_PAYROLL)("a payslip row of a %s package", (product) => {
  it(
    "with no pay gives its tax, its National Insurance and its loan",
    async () => {
      const april = { ...pay(11, 400), N21: 30, O21: 6, P21: 4, ...payNamed(52, "Ben Sample", 1500) };
      const { workbook, ours } = await readFromTyped(product, "no-pay", {
        employees: [ANN_WEEKLY, BEN],
        writes: { [PAYSLIPS]: { Apr: april } },
      });
      expect(workbook.payeSchedule).toBe(562.5);
      expect(ours).toEqual(workbook);
    },
    TIMEOUT,
  );

  it(
    "gives back tax on a weekly row with no pay, beside the month's payslip of the same employee",
    async () => {
      const { workbook, ours, payroll } = await readFromTyped(product, "weekly-refund", {
        employees: [ANN, BEN],
        writes: { [PAYSLIPS]: { Apr: { N11: -260, ...payNamed(51, "Ann Example", 1000) } } },
      });
      expect(workbook.payeSchedule).toBe(100 + 50 + 125 - 260);
      expect(ours).toEqual(workbook);
      const paid = payroll.map((line) => [line.detailComment, line.amount, line["diya-gl:incomeTax"], line["diya-gl:netPay"]]);
      expect(paid).toEqual([
        ["Ann Example", 1000, 100, 850],
        ["Ann Example", 0, -260, 260],
      ]);
    },
    TIMEOUT,
  );
});

describe.each(PRODUCTS_WITH_PAYROLL)("the statutory pay of one employee and month in a %s package", (product) => {
  it(
    "is recovered by its own kind where a week pays one and the month's row another",
    async () => {
      const week = { ...pay(11, 100), H11: 100, G11: "SSP", M11: 200, R11: 185 };
      const month = { ...payNamed(51, "Ann Example", 500), H51: 300, G51: "SMP" };
      const { workbook, ours } = await readFromTyped(product, "week-and-month", {
        employees: [ANN, BEN],
        writes: { [PAYSLIPS]: { Apr: { ...week, ...month } } },
      });
      expect(workbook.profit).toBe(89201);
      expect(ours).toEqual(workbook);
    },
    TIMEOUT,
  );

  it(
    "stays two figures where two weeks pay two kinds",
    async () => {
      const sick = { ...pay(11, 100), H11: 100, G11: "SSP" };
      const maternity = { H21: 180, G21: "SMP", N21: 5, O21: 4, T21: 9 };
      const { workbook, ours, payroll } = await readFromTyped(product, "two-kinds", {
        employees: [ANN_WEEKLY, BEN],
        writes: { [PAYSLIPS]: { Apr: { ...sick, ...maternity } } },
      });
      expect(workbook.profit).toBe(89764.1);
      expect(ours).toEqual(workbook);
      expect(payroll.map((line) => [line.detailComment, line.amount])).toEqual([
        ["Ann Example", 200],
        ["Ann Example", 180],
      ]);
      expect(payroll.map((line) => [line["diya-gl:statutorySickPay"], line["diya-gl:statutoryMaternityPay"]])).toEqual([
        [100, undefined],
        [undefined, 180],
      ]);
    },
    TIMEOUT,
  );
});

describe.runIf(RUN_PRODUCTS.includes("ltd"))("the directors' wages of a Company package", () => {
  const DIRECTOR = person(1, "Dee Director", { isDirector: true });

  it(
    "leave out a director paid weekly, as the accounts do",
    async () => {
      const { workbook, ours } = await readFromTyped("ltd", "director-weekly", {
        employees: [{ ...DIRECTOR, payFrequency: "weekly" }, BEN],
        writes: { [PAYSLIPS]: { Apr: { ...pay(11, 800), ...pay(21, 820), ...payNamed(52, "Ben Sample", 1500) }, Jun: pay(31, 900) } },
      });
      expect(workbook).toMatchObject({ employeesWages: 4020, directorsWages: 0 });
      expect(ours).toEqual(workbook);
    },
    TIMEOUT,
  );

  it(
    "name the weekly pay of a director paid monthly",
    async () => {
      const { workbook, ours, named } = await readFromTyped("ltd", "director-on-weekly-rows", {
        employees: [DIRECTOR, BEN],
        writes: { [PAYSLIPS]: { Apr: { ...pay(11, 800), M11: 800, R11: 680 } } },
      });
      expect(workbook).toMatchObject({ employeesWages: 800, directorsWages: 0 });
      expect(ours).toEqual({ ...workbook, employeesWages: 0, directorsWages: 800 });
      expect(named("lines[payroll].diya-gl:grossPay")).toEqual([
        "Payslips.xlsx, sheet Apr: Dee Director is a director paid monthly, with £800.00 on weekly rows. " +
          "The accounts add it to the employees' wages, and the book to the directors'.",
      ]);
    },
    TIMEOUT,
  );
});

describe.runIf(RUN_PRODUCTS.includes("ltd"))("directors' wages typed above the payslips of a Company package", () => {
  it(
    "leave the employees their own payslips, and name the figure below nil",
    async () => {
      const typed = { C17: 1100, D17: 110, E17: 55, H17: 137.5 };
      const { workbook, ours, named } = await readFromTyped("ltd", "typed-directors", {
        employees: [person(1, "Dee Director", { isDirector: true }), { ...BEN, payFrequency: "weekly" }],
        writes: { [PAYSLIPS]: { Apr: { ...pay(12, 400), ...pay(22, 400) } }, [HUB_WORKBOOK]: { WagesInterface: typed } },
      });
      expect(workbook).toMatchObject({ employeesWages: -300, directorsWages: 1100 });
      expect(ours).toMatchObject({ employeesWages: 800, directorsWages: 1100, employersNI: 237.5, profit: 87862.5 });
      expect(named("lines[payroll].diya-gl:grossPay")).toEqual([
        "Financialaccounts.xlsx, sheet WagesInterface, cell C4: the employees' wages of April 2025 are -£300.00, " +
          "because the directors' wages typed below them are more than the payslips. " +
          "The book takes the £800.00 of the employees' own payslips.",
      ]);
    },
    TIMEOUT,
  );
});

describe.runIf(RUN_PRODUCTS.includes("ltd"))("the Employment Allowance of a Company package", () => {
  const SUMMARIES = "employerPaymentSummaries[].employmentAllowance";

  it(
    "has the limit of each tax year, and states none as used before the book",
    async () => {
      const { workbook, ours, book, named } = await readFromTyped("ltd", "allowance-two-limits", {
        yearEnd: "2025-06-30",
        employees: [ANN, BEN],
        writes: {
          [PAYSLIPS]: {
            Jul: payNamed(51, "Ann Example", 45000, { employerNI: 6000 }),
            May: payNamed(51, "Ann Example", 50000, { employerNI: 7000 }),
          },
          [HUB_WORKBOOK]: { WagesInterface: { P4: 5000, P14: 7000 } },
        },
      });
      expect(ours).toEqual(workbook);
      expect(named(SUMMARIES)).toEqual([]);
      expect(book.employerPaymentSummaries).toEqual([
        { taxYear: "2024-25", taxMonth: 4, employmentAllowance: true },
        { taxYear: "2025-26", taxMonth: 2, employmentAllowance: true },
      ]);
    },
    TIMEOUT,
  );

  const twoMonths = (employerNI, allowance) => ({
    employees: [ANN, BEN],
    writes: {
      [PAYSLIPS]: {
        Apr: payNamed(51, "Ann Example", 4000, { employerNI }),
        May: payNamed(51, "Ann Example", 4000, { employerNI }),
      },
      [HUB_WORKBOOK]: { WagesInterface: { P4: allowance[0], P5: allowance[1] } },
    },
  });
  const because = "because a claim takes each month's whole employer's National Insurance until the year's allowance is spent.";

  it.each([
    [
      "in whole pounds",
      437.5,
      [437, 437],
      { workbook: 1, ours: 0 },
      [
        "WagesInterface!P4 uses £437.00 of the Employment Allowance in April 2025, and the book uses £437.50",
        "WagesInterface!P5 uses £437.00 of the Employment Allowance in May 2025, and the book uses £437.50",
      ],
    ],
    [
      "in part of a month",
      500,
      [200, 500],
      { workbook: 300, ours: 500 },
      ["WagesInterface!P4 uses £200.00 of the Employment Allowance in April 2025, and the book uses £0.00"],
    ],
    [
      "over its limit",
      9000,
      [9000, 9000],
      { workbook: 0, ours: 7500 },
      ["WagesInterface!P5 uses £9,000.00 of the Employment Allowance in May 2025, and the book uses £1,500.00"],
    ],
  ])(
    "typed %s is claimed as near as a claim can be, and the rest is named",
    async (how, employerNI, allowance, costs, reasons) => {
      const { workbook, ours, named } = await readFromTyped(
        "ltd",
        `allowance-${how.replaceAll(" ", "-")}`,
        twoMonths(employerNI, allowance),
      );
      expect({ workbook: workbook.employersNI, ours: ours.employersNI }).toEqual(costs);
      expect(Math.round((ours.profit - workbook.profit) * 100) / 100).toBe(costs.workbook - costs.ours);
      expect(named(SUMMARIES)).toEqual(reasons.map((reason) => `${reason}, ${because}`));
    },
    TIMEOUT,
  );
});
