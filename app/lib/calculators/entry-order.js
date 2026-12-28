// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// entry-order.js — The one order the engine reads a book's lines in: by date,
// then by entry number.
//
// Order reaches a figure in two ways. A sale that names no asset takes the
// first one that is free, and a sum of amounts that are not whole binary
// fractions ends a last bit higher or lower, which moves a total that stands
// on half a penny. The same book then gave another figure when two of its
// lines changed places.

import { entryOf } from "../entry-attribution.js";

const byValue = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function dayOf(record) {
  const date = record.postingDate ?? record.date;
  return date instanceof Date ? date.toISOString().slice(0, 10) : String(date ?? "").slice(0, 10);
}

// Two records of one day that share an entry number, or have none, take the
// order of what they say, so that only records alike in all can change places.
function inOrder(a, b) {
  return byValue(dayOf(a), dayOf(b)) || byValue(entryOf(a) ?? "", entryOf(b) ?? "") || byValue(JSON.stringify(a), JSON.stringify(b));
}

/**
 * Lines, or the scenario transactions built from them, by date and then by
 * entry number.
 * @param {Array<Object>} records
 * @returns {Array<Object>} a new array of the same records
 */
export function inEntryOrder(records) {
  return [...records].sort(inOrder);
}

// A journal's months, each in entry order, with the month that opens first at the front.
function journalInEntryOrder(journal) {
  return Object.fromEntries(
    Object.entries(journal)
      .map(([month, transactions]) => [month, inEntryOrder(transactions)])
      .sort(([, a], [, b]) => (a.length > 0 && b.length > 0 ? inOrder(a[0], b[0]) : b.length - a.length)),
  );
}

const JOURNALS = ["sales", "purchases", "bank"];
const LISTS = ["journals", "vat_straddling_sales", "vat_straddling_purchases"];

/**
 * A scenario whose journals are in entry order. Every other field is the
 * scenario's own.
 * @param {Object} scenario - diyaGlToScenario's output
 * @returns {Object}
 */
export function scenarioInEntryOrder(scenario) {
  const ordered = { ...scenario };
  for (const name of JOURNALS) if (scenario[name]) ordered[name] = journalInEntryOrder(scenario[name]);
  for (const name of LISTS) if (scenario[name]) ordered[name] = inEntryOrder(scenario[name]);
  return ordered;
}
