// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// not-carried.js — the words for what the payroll of an opened workbook holds
// and its book does not hold in the same way. Each such entry of notCarried is
// { path, file, sheet, row, code, values, difference }: a code with the values
// of its sentence, and by how many pounds the book is apart from the workbook.

/** The English sentence of each code, with a place for each value. */
export const NOT_CARRIED_SENTENCES = {
  "statutory-pay-kind":
    'The sheet does not know the kind of statutory pay "{typed}", so nothing of the {amount} is recovered from HMRC, in the workbook or in the book. ' +
    "Choose the kind from the cell's list.",
  "wages-below-nil":
    "The employees' wages of {month} are {inWorkbook} in the workbook, because the directors' wages typed below them are more than the payslips. " +
    "The book takes the {inBook} of the employees' own payslips.",
  "director-paid-weekly":
    "{name} is a director paid monthly, with {amount} on weekly rows. The accounts add it to the employees' wages, and the book to the directors'.",
  "wages-off-the-schedule":
    "The wages of {month} are typed in the accounts, with {inBook} of tax, National Insurance and student loans. " +
    "The Payment sheet of Payslips.xlsx has {inWorkbook} for the month, and the book has the {inBook}.",
  "employment-allowance":
    "The workbook uses {inWorkbook} of the Employment Allowance in {month}, and the book uses {inBook}, " +
    "because a claim takes each month's whole employer's National Insurance until the year's allowance is spent.",
};

const LINES_SAID = 10;

const inPounds = (amount) => amount.toLocaleString("en-GB", { style: "currency", currency: "GBP" });
const monthInWords = (month) => new Date(`${month}-01`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/**
 * The values of an entry as its sentence says them: a number in pounds, and a month (YYYY-MM) in words.
 * @param {{values: Object}} entry
 * @returns {Object<string, string>}
 */
export function notCarriedWords({ values }) {
  return Object.fromEntries(
    Object.entries(values).map(([name, value]) => [
      name,
      typeof value === "number" ? inPounds(value) : name === "month" ? monthInWords(value) : value,
    ]),
  );
}

/**
 * An entry as an English sentence.
 * @param {{code: string, values: Object}} entry
 * @returns {string}
 */
export function notCarriedSentence(entry) {
  const words = notCarriedWords(entry);
  return NOT_CARRIED_SENTENCES[entry.code].replace(/\{(\w+)\}/g, (_place, name) => words[name]);
}

/**
 * The entries that a person looks at, those with no difference in money last.
 * The others say what no package has a cell for, whatever is in it.
 * @param {Array} [notCarried] - from readBookSource
 * @returns {Array}
 */
export function notCarriedToShow(notCarried = []) {
  const coded = notCarried.filter(({ code }) => code !== undefined);
  return [...coded.filter(({ difference }) => difference !== 0), ...coded.filter(({ difference }) => difference === 0)];
}

/**
 * How many there are, in a sentence.
 * @param {Array} shown - from notCarriedToShow
 * @returns {string} "" where there is none
 */
export function notCarriedInWords(shown) {
  if (shown.length === 0) return "";
  return `The payroll of the workbook has ${shown.length === 1 ? "1 point" : `${shown.length} points`} to look at.`;
}

/**
 * The lines that a command prints, ten at the most.
 * @param {Array} shown - from notCarriedToShow
 * @returns {string[]}
 */
export function notCarriedReport(shown) {
  if (shown.length === 0) return [];
  const lines = shown.map((entry) => `  ${entry.file}, sheet ${entry.sheet}, row ${entry.row}: ${notCarriedSentence(entry)}`);
  const all = [notCarriedInWords(shown), ...lines];
  return all.length <= LINES_SAID ? all : [...all.slice(0, LINES_SAID - 1), `  and ${all.length - LINES_SAID + 1} more`];
}
