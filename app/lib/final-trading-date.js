// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// final-trading-date.js — the day a sole trader's trade ended: the book field
// that states it, and the cell each workbook has for it.

export const FINAL_TRADING_DATE_FIELD = "diya-gl:finalTradingDate";

/** The Business Details cell for box 7, by product. A Company workbook has none. */
export const FINAL_TRADING_DATE_CELLS = { se: "N24", bst: "N21", taxi: "N21" };

const PRODUCTS_OF_A_TRADER = ["SelfEmployed", "BasicSoleTrader", "TaxiDriver"];

const day = (date) => (date instanceof Date ? date.toISOString().slice(0, 10) : String(date).slice(0, 10));

/**
 * What the schema cannot say of the field: the book is a sole trader's, and the
 * day is one of the book's year.
 * @param {Object} book - parsed book.toml
 * @returns {string[]}
 */
export function finalTradingDateFaults(book) {
  const stated = book?.entityInformation?.[FINAL_TRADING_DATE_FIELD];
  if (stated === undefined) return [];
  const faults = [];
  const product = book.entityInformation["diya-gl:product"];
  if (!PRODUCTS_OF_A_TRADER.includes(product)) {
    faults.push(
      `entityInformation: ${FINAL_TRADING_DATE_FIELD} belongs to a ${PRODUCTS_OF_A_TRADER.join(", ")} book, got diya-gl:product ${product === undefined ? "none" : `"${product}"`}`,
    );
  }
  const { periodCoveredStart, periodCoveredEnd } = book.documentInfo ?? {};
  if (!periodCoveredStart || !periodCoveredEnd) return faults;
  if (day(stated) < day(periodCoveredStart) || day(stated) > day(periodCoveredEnd)) {
    faults.push(
      `entityInformation: ${FINAL_TRADING_DATE_FIELD} is ${day(stated)}, outside the book's year ${day(periodCoveredStart)} to ${day(periodCoveredEnd)}`,
    );
  }
  return faults;
}
