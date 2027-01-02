// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited

import { toExcelSerial } from "../spreadsheet-runner.js";
import { parseDate } from "../scenario-loader.js";
import {
  PAYE_SCHEDULE_FIRST_ROW,
  PAYE_SCHEDULE_MONTH_TABS,
  PAYSLIP_PRINT_CELLS,
  PAYSLIP_PRINT_FIRST_PAYROLL_NUMBER,
  PAYSLIP_PRINT_MONTHLY_HEADING,
  PAYSLIP_PRINT_PERIOD_CELLS,
  PAYSLIP_PRINT_TO_DATE_CELLS,
  PAYSLIPS_DEDUCTION_COLUMNS,
  PAYSLIPS_EMPLOYEE_BASE_ROWS,
  PAYSLIPS_EMPLOYEE_LEAVING_DATE_OFFSET,
  PAYSLIPS_EMPLOYEE_START_DATE_OFFSET,
  PAYSLIPS_ENTRY_COLUMNS,
  PAYSLIPS_SMALL_EMPLOYERS_RELIEF_CELL,
  monthlyPayrollBlockRow,
  payeTaxMonthDates,
  payrollMonthOf,
  payrollRecordOpened,
  payslipsLeavingDate,
  payslipsMonthEntryRows,
  payslipsStartDate,
  payslipsWagesPaidCell,
  weeklyPayrollRow,
} from "../payslips-layout.js";
import { payrollYear } from "../payroll-year.js";
import { shiftMonths } from "../period-shift.js";
import { SHEET_BLANK } from "../calculators/shared.js";
import { taxPeriodOf } from "../tax-calendar.js";

// Payslips.xlsx Jul (sheet5.xml) and Aug (sheet6.xml) shipped with 35 dead
// #REF! cells: Jul!F11:F15 lost the weekly-block pay-date reference
// (Employee!F$24/F$26 compared against E$9), Jul!T41 carried a stray
// formula where every other month has a literal 0, and Aug!H11:M15 (K only
// on rows 12-15) lost the previous month's row-41 brought-forward
// reference. additionalReads never read either tab directly -- only the
// Payment/Admin aggregates -- so none of it ever surfaced. Every fixture's
// employees pay monthly, so the weekly-block gate (Employee!D$28 etc = "m")
// and the carry-forward gate (Aug!T$9 = "Y") are never true: both blocks
// always resolve to their blank/nil branch regardless of what the broken
// formula pointed at, which is exactly why the #REF!s shipped unnoticed.
export const PAYSLIPS_WEEKLY_ROWS = [11, 12, 13, 14, 15];
export const PAYSLIPS_JUL_DEAD_CELLS = [...PAYSLIPS_WEEKLY_ROWS.map((row) => `F${row}`), "T41"];
export const PAYSLIPS_AUG_BROUGHT_FORWARD_CELLS = PAYSLIPS_WEEKLY_ROWS.flatMap((row) => {
  const cells = ["H", "I", "J", "L", "M"].map((col) => `${col}${row}`);
  if (row >= 12) cells.push(`K${row}`);
  return cells;
});

// The cells Payslips.xlsx cellWrites populates for a month's payroll, one
// employee a row down the month's own monthly block, plus the wages-paid date
// the block is dated from.
export const payslipsMonthEntryCells = (monthIndex) => [
  payslipsWagesPaidCell(monthIndex),
  ...payslipsMonthEntryRows(monthIndex).flatMap((row) => Object.values(PAYSLIPS_ENTRY_COLUMNS).map((col) => `${col}${row}`)),
];

// The Employee sheet of Payslips.xlsx: the business details and up to five
// employee blocks. payrollStart is the payroll year the package's calendar runs
// on, payrollOpened the date the payroll record opened.
export function writePayslipsEmployee(scenario, { payrollStart, payrollOpened, shiftDate }) {
  // Employee blocks start at rows 13, 39, 65, 91, 117 (26-row intervals)
  const EMP_BASE_ROWS = PAYSLIPS_EMPLOYEE_BASE_ROWS;
  const emp = {};

  // Business details in Payslips Employee sheet
  const biz = scenario.business || {};
  if (biz.name) emp.D5 = biz.name;
  if (biz.address) emp.D6 = biz.address;
  if (biz.town) emp.D7 = biz.town;
  if (biz.postcode) emp.D9 = biz.postcode;
  // Small Employers' Relief, which sets the share of statutory pay each month
  // tab recovers (103%, 108.5% or 109% with it, by the tax year, and 92% without).
  if (scenario.small_employers_relief !== undefined)
    emp[PAYSLIPS_SMALL_EMPLOYERS_RELIEF_CELL] = scenario.small_employers_relief ? "Y" : "N";

  for (let i = 0; i < Math.min(scenario.employees.length, 5); i++) {
    const e = scenario.employees[i];
    const base = EMP_BASE_ROWS[i];
    if (e.name) {
      const parts = e.name.split(" ");
      emp[`D${base + 2}`] = parts.slice(-1)[0]; // surname
      emp[`D${base + 3}`] = parts.slice(0, -1).join(" "); // forename(s)
    }
    if (e.niNumber) emp[`M${base + 2}`] = e.niNumber;
    // The date the employee joined, read against the payroll year this
    // package's calendar runs on. Without it the employee's line on every
    // month tab stays blank and the printed payslip prints no figures.
    if (e.startDate && payrollStart) {
      const joined = parseDate(e.startDate);
      const onSheet = payslipsStartDate(joined, payrollOpened, shiftDate(joined), payrollStart);
      emp[`D${base + PAYSLIPS_EMPLOYEE_START_DATE_OFFSET}`] = toExcelSerial(
        onSheet.getUTCFullYear(),
        onSheet.getUTCMonth() + 1,
        onSheet.getUTCDate(),
      );
    }
    // The last day of employment, in the package's frame and its payroll year.
    // The month tabs end the employee's run at the payroll month it falls in.
    if (e.leavingDate && payrollStart) {
      const left = payslipsLeavingDate(shiftDate(parseDate(e.leavingDate)), payrollStart);
      emp[`D${base + PAYSLIPS_EMPLOYEE_LEAVING_DATE_OFFSET}`] = toExcelSerial(
        left.getUTCFullYear(),
        left.getUTCMonth() + 1,
        left.getUTCDate(),
      );
    }
    emp[`D${base + 15}`] = e.payFrequency === "weekly" ? "W" : "M";
    // The payroll number, not the scenario's own employee id. The printed
    // payslip adds this cell to its block's start row to find the
    // employee's line on the month tab, so a name in it takes the whole
    // page's arithmetic with it.
    emp[`D${base + 16}`] = i + 1;
    emp[`D${base + 17}`] = e.isDirector ? "D" : e.niCategory || "A";
  }
  return emp;
}

const dayOfMonth = (day) =>
  day + (day % 10 === 1 && day !== 11 ? "st" : day % 10 === 2 && day !== 12 ? "nd" : day % 10 === 3 && day !== 13 ? "rd" : "th");

// The PAYE remittance schedule: one row per tax month, each with the month it
// ends and the day the payment falls due.
export function checkPayeSchedule({ check, num }, paymentSchedule, payrollYearOpens) {
  if (paymentSchedule && payrollYearOpens) {
    const asSerial = (day) => toExcelSerial(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate());
    const dueDay = payrollYear(payrollYearOpens.getUTCFullYear()).paye.due_day;
    PAYE_SCHEDULE_MONTH_TABS.forEach((tab, taxMonth) => {
      const row = PAYE_SCHEDULE_FIRST_ROW + taxMonth;
      const { ends, due } = payeTaxMonthDates(payrollYearOpens, taxMonth, dueDay);
      check(
        `Payslips!Payment B${row} tax month ${taxMonth + 1} ends on the last day of ${tab}`,
        num(paymentSchedule[`B${row}`]),
        asSerial(ends),
        0,
      );
      check(
        `Payslips!Payment C${row} tax month ${taxMonth + 1} is due on the ${dayOfMonth(dueDay)} after it`,
        num(paymentSchedule[`C${row}`]),
        asSerial(due),
        0,
      );
    });
  }
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

// A payslip's employee: the one its employeeID names, or on a book read back
// from a package, whose payroll lines carry no id, the one it names.
function employeePositionOf(employees, entry) {
  return entry.employeeID
    ? employees.findIndex((employee) => employee.employeeID === entry.employeeID)
    : employees.findIndex((employee) => employee.name === entry.name);
}

/**
 * Whether an employee's pay counts as directors' pay. A month tab adds up its
 * directors from the monthly rows alone, and a monthly row has no director
 * flag for an employee paid weekly.
 * @param {Object|undefined} employee - one of the book's employees
 * @returns {boolean}
 */
export const isPaidAsDirector = (employee) => employee?.isDirector === true && employee.payFrequency !== "weekly";

/**
 * Whether a payslip is directors' pay, from the payslip's own employee.
 * @param {Array} employees - the book's employees, in Employee sheet order
 * @param {Object} entry - a scenario payroll entry
 * @returns {boolean}
 */
export function isDirectorsPayslip(employees, entry) {
  return isPaidAsDirector(employees[employeePositionOf(employees, entry)]);
}

/**
 * The month tab line a payslip lands on: its employee's position on the
 * Employee sheet, whose block the line's formulas read the name and the
 * director flag from. Refuses a payslip whose employee has no line.
 * @param {Array} employees - the book's employees, in Employee sheet order
 * @param {Object} entry - a scenario payroll entry
 * @returns {number} 0 to 4
 */
export function payslipLineOf(employees, entry) {
  const position = employeePositionOf(employees, entry);
  const who = entry.name || entry.employeeID;
  const date = parseDate(entry.date);
  const month = `${MONTH_NAMES[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
  if (position < 0) throw new Error(`The payslip for ${who} in ${month} names no employee the book declares`);
  if (position >= PAYSLIPS_EMPLOYEE_BASE_ROWS.length) {
    throw new Error(
      `The Payslips workbook has no line for ${who} in ${month}: each month tab holds the first ${PAYSLIPS_EMPLOYEE_BASE_ROWS.length} employees`,
    );
  }
  return position;
}

const SUMMED_PAYSLIP_FIELDS = [
  "grossPay",
  "incomeTax",
  "employeeNI",
  "employerNI",
  "netPay",
  "studentLoan",
  "otherDeductions",
  "pensionEmployer",
  "class1ANI",
];

// The statutory pay of several payslips, by its kind, in the order it is met.
function statutoryPayByKind(entries) {
  const byKind = new Map();
  for (const { statutoryPayKind: kind, statutoryPay: amount } of entries) {
    if (kind) byKind.set(kind, Math.round(((byKind.get(kind) ?? 0) + amount) * 100) / 100);
  }
  return [...byKind].map(([kind, amount]) => ({ kind, amount }));
}

/**
 * A month's payslips on the month tab's employee lines, one slot per line:
 * each payslip on its own employee's line, and two payslips of one employee
 * summed onto that line. A line has one kind of statutory pay, so any further
 * kind stays apart from it: HMRC pays back some kinds and not others. A payslip whose employee has no line stays off the
 * tab: the book check book-ltd-payroll-line-names-employee reports one that
 * names no declared employee, and addPayrollLine refuses one past the fifth.
 * @param {Array} employees - the book's employees, in Employee sheet order
 * @param {Array} entries - a month's scenario payroll entries
 * @returns {Array<{entry: Object, entries: Array, furtherStatutoryPay: Array<{kind: string, amount: number}>}|undefined>}
 *   the line's payslip, the payslips it sums, and the statutory pay of other kinds
 */
export function payslipLines(employees, entries) {
  return linesAt(entries, (entry) => employeePositionOf(employees, entry));
}

function linesAt(entries, positionOf) {
  const lines = new Array(PAYSLIPS_EMPLOYEE_BASE_ROWS.length).fill(undefined);
  for (const entry of entries) {
    const position = positionOf(entry);
    if (position < 0 || position >= lines.length) continue;
    const held = lines[position];
    if (!held) {
      lines[position] = { entry, entries: [entry], furtherStatutoryPay: [] };
      continue;
    }
    const summed = { ...held.entry };
    for (const field of SUMMED_PAYSLIP_FIELDS) {
      if (entry[field] !== undefined) summed[field] = (summed[field] || 0) + entry[field];
    }
    const entriesOfLine = [...held.entries, entry];
    const [ofLine, ...furtherStatutoryPay] = statutoryPayByKind(entriesOfLine);
    if (ofLine) Object.assign(summed, { statutoryPayKind: ofLine.kind, statutoryPay: ofLine.amount });
    summed.reference = [...new Set([held.entry.reference, entry.reference].filter(Boolean))].join(", ") || undefined;
    lines[position] = { entry: summed, entries: entriesOfLine, furtherStatutoryPay };
  }
  return lines;
}

const PAYSLIP_FIGURES = ["grossPay", "incomeTax", "employeeNI", "netPay", "studentLoan", "otherDeductions", "statutoryPay", "employerNI"];

/**
 * A Self Employed month's payslips on its tab's employee lines. Each employee
 * has their own line, as payslipLines() gives it. A person who has none takes
 * a line that no employee has, or else one whose employee is not paid in the
 * month. A payslip of no pay, such as the one that carries an employer's
 * pension alone, takes no line from a person who is paid.
 * @param {Array} employees - the book's employees, in Employee sheet order
 * @param {Array} entries - a month's scenario payroll entries
 * @returns {Array} as payslipLines() returns it
 */
export function payslipLinesWithEveryone(employees, entries) {
  const ownLineOf = (entry) => {
    const position = employeePositionOf(employees, entry);
    return position < PAYSLIPS_EMPLOYEE_BASE_ROWS.length ? position : -1;
  };
  const paysSomething = (entry) => PAYSLIP_FIGURES.some((figure) => entry[figure]);
  const personOf = (entry) => entry.employeeID || entry.name || entry;
  const ownLinesOf = (some) => new Set(some.map(ownLineOf));
  const paid = ownLinesOf(entries.filter(paysSomething));
  const named = ownLinesOf(entries);
  const claimOn = (position) => (named.has(position) ? 2 : employees[position] ? 1 : 0);
  const free = PAYSLIPS_EMPLOYEE_BASE_ROWS.map((_, position) => position)
    .filter((position) => !paid.has(position))
    .sort((a, b) => claimOn(a) - claimOn(b) || a - b);

  const lineOfPerson = new Map();
  for (const entry of entries.filter((other) => paysSomething(other) && ownLineOf(other) < 0)) {
    if (lineOfPerson.has(personOf(entry))) continue;
    if (free.length === 0) refuseMorePeopleThanLines(entries.filter(paysSomething), entry);
    lineOfPerson.set(personOf(entry), free.shift());
  }
  for (const entry of entries.filter((other) => !paysSomething(other) && ownLineOf(other) < 0)) {
    if (lineOfPerson.has(personOf(entry))) continue;
    lineOfPerson.set(personOf(entry), free.length > 0 && !named.has(free[0]) ? free.shift() : -1);
  }
  const givenAway = new Set(lineOfPerson.values());
  return linesAt(entries, (entry) => {
    const own = ownLineOf(entry);
    if (own < 0) return lineOfPerson.get(personOf(entry));
    return givenAway.has(own) ? -1 : own;
  });
}

function refuseMorePeopleThanLines(entries, { name, date, grossPay }) {
  const people = new Set(entries.map((entry) => entry.employeeID || entry.name || entry)).size;
  const month = parseDate(date).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const amount = (grossPay || 0).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  throw new Error(
    `The package has no row for "${name}" in ${month}, £${amount}: a Payslips tab holds five people, and the month has ${people}. ` +
      "Put the month's pay on five people's payslips.",
  );
}

/**
 * Puts a month's payslips on the rows of its tab's monthly block.
 * @param {Object} sheet - the tab's cell writes, added to
 * @param {string} tabName
 * @param {number} blockRow - the row the monthly block starts on
 * @param {Array} lines - from payslipLines() or payslipLinesWithEveryone()
 * @param {string} accountColumn - the column that keeps each payslip's account
 */
export function writePayslipLines(sheet, tabName, blockRow, lines, accountColumn) {
  for (const [i, line] of lines.entries()) {
    if (!line) continue;
    const row = blockRow + 3 + i;
    const e = line.entry;
    if (e.name) sheet[`F${row}`] = e.name;
    // Column D is the block's own "Tax Code" column, headed in D3 and
    // read by no formula, so the code the employee is taxed under
    // reaches the payslip it belongs on.
    if (e.taxCode) sheet[`D${row}`] = e.taxCode;
    sheet[`M${row}`] = e.grossPay;
    sheet[`N${row}`] = e.incomeTax;
    sheet[`O${row}`] = e.employeeNI;
    sheet[`R${row}`] = e.netPay;
    // Column P is the block's student loan column, which the month's row 1
    // totals and the PAYE schedule adds to what HMRC is paid.
    if (e.studentLoan) sheet[`${PAYSLIPS_DEDUCTION_COLUMNS.studentLoan}${row}`] = e.studentLoan;
    // Q is the block's other deductions column: the employee's pension and
    // any other deduction from net pay. H is the statutory pay inside the
    // gross, with its kind in G, which the tab's recovery cells read.
    if (e.otherDeductions) sheet[`${PAYSLIPS_DEDUCTION_COLUMNS.otherDeductions}${row}`] = e.otherDeductions;
    if (e.statutoryPayKind) {
      sheet[`${PAYSLIPS_DEDUCTION_COLUMNS.statutoryPayKind}${row}`] = e.statutoryPayKind;
      sheet[`${PAYSLIPS_DEDUCTION_COLUMNS.statutoryPay}${row}`] = e.statutoryPay;
    }
    // The tab recovers statutory pay from its weekly rows too, so a kind
    // that the row has no room for goes on a week's row with no pay of
    // its own: the gross above has it already.
    for (const [weeksBack, { kind, amount }] of line.furtherStatutoryPay.entries()) {
      const weekRow = weeklyPayrollRow(blockRow, weeksBack, i);
      if (weekRow === undefined) {
        throw new Error(`${e.name} has more kinds of statutory pay in ${tabName} than the Payslips tab has rows for`);
      }
      sheet[`${PAYSLIPS_DEDUCTION_COLUMNS.statutoryPayKind}${weekRow}`] = kind;
      sheet[`${PAYSLIPS_DEDUCTION_COLUMNS.statutoryPay}${weekRow}`] = amount;
      sheet[`M${weekRow}`] = 0;
    }
    // Column S is a blank spacer in the template (self-closing, no
    // formula, never summed) -- the payslip's own reference goes there,
    // since nothing else on the row reads it; column T is the real
    // employer-NI data entry cell -- the block's own total row sums it
    // into T1, which the accounts' wages sheet reads. Verified against the
    // templates.
    if (e.reference) sheet[`S${row}`] = e.reference;
    sheet[`T${row}`] = e.employerNI;
    if (e.accountMainID) sheet[`${accountColumn}${row}`] = e.accountMainID;
  }
}

const LAST_DAY_OF_TAX_YEAR = "04-05";

/**
 * The calendar month whose tab a payslip goes on. A Self Employed package has
 * one April, which opens its tax year, so a payslip of the last five days of
 * the tax year goes on the tab of March: both are in the tax month from 6 March.
 * @param {string} product - se or ltd
 * @param {string} bookEnds - the last day of the book, YYYY-MM-DD
 * @param {string} day - the payslip's day, YYYY-MM-DD
 * @returns {string} YYYY-MM
 */
export function payslipTabMonth(product, bookEnds, day) {
  const year = bookEnds.slice(0, 4);
  const isAfterLastTab = product === "se" && bookEnds <= `${year}-${LAST_DAY_OF_TAX_YEAR}` && day > `${year}-03-31`;
  return isAfterLastTab && day <= `${year}-${LAST_DAY_OF_TAX_YEAR}` ? `${year}-03` : day.slice(0, 7);
}

/**
 * The payslip whose day goes in a month tab's one date cell: the month's last.
 * @param {Array<{date: string}>} entries - a month's payslips
 * @returns {Object|undefined} undefined where there are none
 */
export const lastPaidOf = (entries) =>
  entries.reduce((last, entry) => (!last || parseDate(entry.date) > parseDate(last.date) ? entry : last), undefined);

const PAYE_FIELDS = ["incomeTax", "employeeNI", "employerNI", "class1ANI", "studentLoan", "postgraduateLoan"];

/**
 * The payslips that a package has in another tax month than the book, because
 * a month tab has one date cell, which takes the day of its last payslip.
 * @param {Array} lines - the payroll lines that the package has
 * @param {(day: string) => string} tabMonthOf - the month whose tab a day's payslip is on
 * @returns {Array<{entryNumber: string|null, date: string, paidOn: string, employee: string|null, paye: number, reason: string}>}
 *   paidOn is the day that the package gives the payslip, and paye what it pays HMRC
 */
export function payslipsInAnotherTaxMonth(lines, tabMonthOf) {
  const byMonth = new Map();
  for (const line of lines) {
    const month = tabMonthOf(line.postingDate);
    byMonth.set(month, [...(byMonth.get(month) ?? []), { line, date: line.postingDate }]);
  }
  return [...byMonth.values()].flatMap((entries) => {
    const paidOn = lastPaidOf(entries).date;
    return entries
      .filter(({ date }) => taxPeriodOf(date).taxMonth !== taxPeriodOf(paidOn).taxMonth)
      .map(({ line, date }) => ({
        entryNumber: line.entryNumber ?? null,
        date,
        paidOn,
        employee: line.detailComment ?? null,
        paye: Math.round(PAYE_FIELDS.reduce((total, field) => total + (line[`diya-gl:${field}`] || 0), 0) * 100) / 100,
        reason: "the month's sheet has one date, the day of its last payslip, which is in the next tax month.",
      }));
  });
}

/**
 * Each Employee sheet block that the writer fills, as the month tabs see it:
 * the surname it writes in D15, the first payroll month the sheet's F24 looks
 * up for the start date it writes in D24, the tax month that date falls in
 * (6th to 5th, counted from the payroll year's 6 April), and the last month
 * F26 looks up for the leaving date in D26. A block with no start date, or a
 * weekly employee, never shows on a monthly block.
 * @param {Object} scenario
 * @param {Date} yearStart - payrollYearStart() for this package
 * @param {number} monthOffset - the months between the book's dates and the package's
 * @returns {Array<{surname: string, firstMonth: number, lastMonth?: number}|undefined>}
 */
export function rosteredEmployees(scenario, yearStart, monthOffset) {
  const opened = payrollRecordOpened(scenario.payroll, parseDate);
  return (scenario.employees || []).slice(0, PAYSLIPS_EMPLOYEE_BASE_ROWS.length).map((employee) => {
    if (!employee.startDate || !employee.name || employee.payFrequency === "weekly") return undefined;
    const joined = parseDate(employee.startDate);
    const onSheet = payslipsStartDate(joined, opened, shiftMonths(joined, monthOffset), yearStart);
    const rostered = { surname: employee.name.split(" ").slice(-1)[0], firstMonth: payrollMonthOf(onSheet, yearStart) };
    if (employee.leavingDate) {
      const left = shiftMonths(parseDate(employee.leavingDate), monthOffset);
      rostered.lastMonth = payrollMonthOf(payslipsLeavingDate(left, yearStart), yearStart);
    }
    return rostered;
  });
}

/**
 * Whether a monthly block shows an employee, from their first payroll month to their last.
 * @param {Object|undefined} rostered - from rosteredEmployees()
 * @param {number} month - 1 to 12, the tab's place in the package's year
 * @returns {boolean}
 */
export const isOnMonthlyBlock = (rostered, month) =>
  rostered !== undefined && rostered.firstMonth <= month && !(rostered.lastMonth < month);

// The printed figures that the page takes from a cell which is blank on a row with no pay.
const BLANK_WITH_NO_PAY = new Set(["grossPay", "netPay"]);

/**
 * The page the employer prints. H3 and H4 are the join -- the tab the chosen
 * period lands on and the row its block starts at -- and I9, I10 and L7 the
 * heading above the figures. Every figure below the heading is the first
 * employee's own line on that month tab, gated on M8, the payroll number that
 * a month tab gives them while it shows them. The year-to-date row adds the
 * same line over every month up to the one printed.
 * @param {Object} page
 * @param {number} page.period - 1 to 12
 * @param {string} page.tab - the month tab of the period
 * @param {Array<Object|undefined>} page.firstLines - the first employee's payslip in each month up to the period
 * @param {boolean} page.isShown - whether the tab shows the first employee
 * @param {number} page.periodEnds - the tab's one date, as a serial
 * @returns {Object} the page's cells
 */
export function printedPayslip({ period, tab, firstLines, isShown, periodEnds }) {
  const sheet = {
    [PAYSLIP_PRINT_CELLS.tab]: tab,
    [PAYSLIP_PRINT_CELLS.blockRow]: monthlyPayrollBlockRow(period - 1),
    [PAYSLIP_PRINT_CELLS.heading]: PAYSLIP_PRINT_MONTHLY_HEADING,
    [PAYSLIP_PRINT_CELLS.periodNumber]: period,
    [PAYSLIP_PRINT_CELLS.periodEnd]: periodEnds,
  };
  const figures = [...Object.keys(PAYSLIP_PRINT_PERIOD_CELLS), ...Object.keys(PAYSLIP_PRINT_TO_DATE_CELLS)];
  if (!isShown) {
    for (const cell of ["M8", ...figures, "M18"]) sheet[cell] = SHEET_BLANK;
    return sheet;
  }
  sheet.M8 = PAYSLIP_PRINT_FIRST_PAYROLL_NUMBER;
  const line = firstLines[period - 1];
  for (const [cell, field] of Object.entries(PAYSLIP_PRINT_PERIOD_CELLS)) {
    sheet[cell] = !line && BLANK_WITH_NO_PAY.has(field) ? SHEET_BLANK : line?.[field] || 0;
  }
  for (const [cell, field] of Object.entries(PAYSLIP_PRINT_TO_DATE_CELLS)) {
    sheet[cell] = firstLines.reduce((total, paid) => total + (paid?.[field] || 0), 0);
  }
  // M18's ADDRESS points at the same cell I9 does -- the wages-paid date.
  sheet.M18 = periodEnds;
  return sheet;
}

/**
 * The student and postgraduate loans a month's payslips deduct, which the
 * PAYE schedule adds to what HMRC is paid.
 * @param {Array} entries - a month's scenario payroll entries
 * @returns {number}
 */
export function loansOf(entries) {
  return entries.reduce((total, entry) => total + (entry.studentLoan || 0), 0);
}

/**
 * The statutory pay a month's payslips recover from HMRC: every kind but SSP,
 * at the payroll year's rate (statutoryPayRecoveryRate in payroll-year.js).
 * The rate is asked for only when the month paid some, so a month without
 * statutory pay needs no payroll year.
 * @param {Array} entries - a month's scenario payroll entries
 * @param {(entries: Array) => number} rateOf - gives the share recovered
 * @returns {number}
 */
export function statutoryPayRecoveredOf(entries, rateOf) {
  const recoverable = entries.reduce(
    (total, entry) => total + (entry.statutoryPayKind && entry.statutoryPayKind !== "SSP" ? entry.statutoryPay : 0),
    0,
  );
  return recoverable === 0 ? 0 : recoverable * rateOf(entries);
}
