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
  const why = words
    ? { code: "final-trading-date-not-a-date", values: { typed: words } }
    : { code: "final-trading-date", values: { date } };
  return { file, sheet, row, amount: null, ...why };
}

const ACCOUNT_WORDS = {
  "other-expenses": "other expenses",
  "first-kind-of-sale": "the first kind of sale",
  "other-direct-costs": "other direct costs",
};

/** The English sentence of each reason, from the values that go with its code. */
export const LEFT_OUT_REASONS = {
  "column-total": () => "its amount adds up other rows of the column",
  "below-last-row": ({ lastRow }) => `it is below row ${lastRow}, the last row that the sheet adds up`,
  "no-date": () => "it has no date",
  "date-not-a-date": ({ typed }) => `its date is "${typed}", which is not a date`,
  "no-amount": () => "it has a date and no amount",
  "amount-not-a-number": ({ typed }) => `its amount is "${typed}", which is not a number`,
  "column-not-a-number": ({ column, typed }) => `column ${column} holds "${typed}", which is not a number`,
  "no-place-on-row": ({ caption }) => `the row "${caption}" has no place for a figure in this column`,
  "no-day": () => "the sheet has no day in column B of this row",
  "no-letter": ({ account }) => `it has no letter, so it counts in ${ACCOUNT_WORDS[account]}`,
  "unknown-letter": ({ letter, account }) =>
    `its letter is "${letter}", which the sheet does not have, so it counts in ${ACCOUNT_WORDS[account]}`,
  "final-trading-date": ({ date }) => `its final date of trading, ${date}, is not in the book`,
  "final-trading-date-not-a-date": ({ typed }) => `its final date of trading, "${typed}", is not in the book`,
};

/**
 * Why a row was left out, in English, for a command and for the assistant.
 * @param {{code: string, values: Object}} entry
 * @returns {string}
 */
export const leftOutReason = ({ code, values }) => LEFT_OUT_REASONS[code](values);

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
 * @param {{file: string, sheet: string, row: number, amount: number|null, code: string, values: Object}} entry
 * @returns {string}
 */
export function leftOutLine({ file, sheet, row, amount, code, values }) {
  return `${file}, sheet ${sheet}, row ${row}${amount === null ? "" : `, ${inPounds(amount)}`}: ${leftOutReason({ code, values })}`;
}

/**
 * The list as the lines a command prints.
 * @param {Array} leftOut
 * @returns {string[]}
 */
export function leftOutReport(leftOut) {
  return leftOut.length === 0 ? [] : [leftOutInWords(leftOut), ...leftOut.map((entry) => `  ${leftOutLine(entry)}`)];
}
