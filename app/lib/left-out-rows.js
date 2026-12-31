// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// left-out-rows.js — the words for what a workbook holds that its book does
// not: the rows that extractLines() could not read as an entry, the ones it
// read on another account than their letter asks for, and a final date of trading.

const inPounds = (amount) =>
  `${amount < 0 ? "-" : ""}£${Math.abs(amount).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const countOf = (count, one, many) => (count === 1 ? `1 ${one}` : `${count} ${many}`);

/**
 * The entry that names a final date of trading as left out.
 * @param {{file: string, sheet: string, row: number, date?: string, words?: string}} stated - from statedFinalTradingDate
 * @returns {Object}
 */
export function finalTradingDateLeftOut({ file, sheet, row, date, words }) {
  return { file, sheet, row, amount: null, reason: `its final date of trading, ${words ? `"${words}"` : date}, is not in the book` };
}

/**
 * What was left out of a book, in one or two sentences for the owner of the workbook.
 * @param {Array} leftOut - what extractLines() filled
 * @returns {string} "" where nothing was
 */
export function leftOutInWords(leftOut) {
  const counted = leftOut.filter((entry) => entry.counted).length;
  const absent = leftOut.length - counted;
  return [
    absent > 0 && `${countOf(absent, "row of the workbook is", "rows of the workbook are")} left out.`,
    counted > 0 && `${countOf(counted, "row counts", "rows count")} in a general account, because the letter is missing or unknown.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * One entry of the list as a line of text: where it is, the amount and the reason.
 * @param {{file: string, sheet: string, row: number, amount: number|null, reason: string}} entry
 * @returns {string}
 */
export function leftOutLine({ file, sheet, row, amount, reason }) {
  return `${file}, sheet ${sheet}, row ${row}${amount === null ? "" : `, ${inPounds(amount)}`}: ${reason}`;
}

/**
 * The list as the lines a command prints.
 * @param {Array} leftOut
 * @returns {string[]}
 */
export function leftOutReport(leftOut) {
  return leftOut.length === 0 ? [] : [leftOutInWords(leftOut), ...leftOut.map((entry) => `  ${leftOutLine(entry)}`)];
}
