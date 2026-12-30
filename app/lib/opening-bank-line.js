// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// opening-bank-line.js — which bank line is an account's opening balance.
// Both products code it BC, the code a transfer to or from the Cash account
// carries as well, so the line's own day tells the two apart. A Company
// book's first day comes from its month tabs (ltd-layout.js). A Self Employed
// year can open on 6 April, after its April tab does, so its first day is the
// one the book states. Which lines are transfers follows from it.

import { BANK_TRANSFER_CODES, isLtdBookOpeningBankLine } from "./ltd-layout.js";
import { postingPeriodStartYear } from "./period-shift.js";
import { MONTH_KEYS } from "../products/se/layout.js";

const COMPANY_PRODUCT = "Company";
const APRIL = 3;
const CONTRA_CODE = "X";
const OWN_ACCOUNT_CODES = new Set([CONTRA_CODE, ...Object.values(BANK_TRANSFER_CODES)]);

const isoDay = (value) => (value instanceof Date ? value.toISOString() : String(value ?? "")).slice(0, 10);

/**
 * Whether a Self Employed bank entry is its account's opening balance: coded
 * BC and dated on or before the first day of the period. On any later day BC
 * is cash paid into the bank or withdrawn from it.
 * @param {string} code - the entry's bank code
 * @param {string|Date} date - the entry's day
 * @param {string|Date} firstDay - the first day of the period
 * @returns {boolean}
 */
export function isSeOpeningBankLine(code, date, firstDay) {
  return code === "BC" && isoDay(date) <= isoDay(firstDay);
}

/**
 * The first day of the period a Self Employed scenario's entries sit in. A
 * scenario file states no period: it opens on 6 April of the tax year its
 * postings open in.
 * @param {Object} scenario
 * @returns {string} YYYY-MM-DD
 */
export function seScenarioFirstDay(scenario) {
  if (scenario.period_covered_start) return isoDay(scenario.period_covered_start);
  return `${postingPeriodStartYear(scenario, APRIL)}-04-06`;
}

/**
 * The month tab that takes a Self Employed account's opening balance, which
 * is the first day's own: an entry dated before that day names a month the
 * year does not open in.
 * @param {string} firstDay - YYYY-MM-DD
 * @returns {string} a key of the scenario's months, such as "apr"
 */
export function seOpeningMonthKey(firstDay) {
  return MONTH_KEYS[(Number(firstDay.slice(5, 7)) - 1 - APRIL + MONTH_KEYS.length) % MONTH_KEYS.length];
}

/**
 * Whether a line of a book is a bank account's opening balance, by the rule
 * of the book's own product.
 * @param {Object} book
 * @param {Object} line
 * @returns {boolean}
 */
export function isOpeningBankLine(book, line) {
  if (line.sourceJournalID !== "bank") return false;
  if (book?.entityInformation?.["diya-gl:product"] === COMPANY_PRODUCT) return isLtdBookOpeningBankLine(book, line);
  return isSeOpeningBankLine(line["diya-gl:bankCode"], line.postingDate, book?.documentInfo?.periodCoveredStart);
}

/**
 * The balance that an opening bank entry opens its account at: below nil for
 * an account that opens overdrawn, which states its amount on the payment side.
 * @param {Object} entry - a scenario's bank entry (direction) or a book's bank line (debitCreditCode)
 * @returns {number}
 */
export function openingBankBalance({ amount, direction, debitCreditCode }) {
  return direction === "out" || debitCreditCode === "C" ? -amount : amount;
}

/**
 * Whether a line of a book is one side of a movement between the book's own
 * bank accounts: a contra (X), or a line under another bank account's code
 * that is not an opening balance.
 * @param {Object} book
 * @param {Object} line
 * @returns {boolean}
 */
export function isOwnAccountTransfer(book, line) {
  return line.sourceJournalID === "bank" && OWN_ACCOUNT_CODES.has(line["diya-gl:bankCode"]) && !isOpeningBankLine(book, line);
}
