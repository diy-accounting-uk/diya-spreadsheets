// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// unknown-fields.js — the fields of a book that its schema does not name: a
// book of a later version, or of another program, has them. They stay in the
// book where they stand, no figure reads them, and each writer puts them back.
// A place in a book is a list of names and positions: ["fixedAssets", 0, "colour"].

const isTable = (value) => value !== null && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date);

// The tables whose names are data and no fields: an account, a figure of a
// filing. A name that does not fit there is a wrong name.
const KEYED_TABLES = [
  ["accounts", null],
  ["openingBalances", "bankAccounts"],
  ["diya-gl:filings", null, "figures"],
  ["diya-gl:statementBalances"],
  ["documentInfo", "diya-gl:needs"],
];

const isKeyedTable = (place) =>
  KEYED_TABLES.some((table) => table.length === place.length && table.every((name, index) => name === null || name === place[index]));

/** A place in the words that a person reads: fixedAssets[0].colour. */
export const placeInWords = (place) =>
  place.reduce((words, step) => (typeof step === "number" ? `${words}[${step}]` : words ? `${words}.${step}` : step), "");

// An account can have digits for its name, so the book says whether a step is a position.
function stepsOf(pointer, data) {
  let current = data;
  return pointer
    .split("/")
    .slice(1)
    .map((step) => {
      const name = Array.isArray(current) ? Number(step) : step.replaceAll("~1", "/").replaceAll("~0", "~");
      current = current?.[name];
      return name;
    });
}

/**
 * The place of the field that a validation error names because the schema does not, or null for any other error.
 * @param {Object} error - one of ajv's
 * @param {Object} data - the book or the line that was judged
 * @returns {Array<string|number>|null}
 */
export function unknownPlaceOf(error, data) {
  if (error.keyword !== "additionalProperties") return null;
  const table = stepsOf(error.instancePath, data);
  return isKeyedTable(table) ? null : [...table, error.params.additionalProperty];
}

const valueAt = (value, place) => place.reduce((current, step) => current?.[step], value);

/** Whether a value can stand in each form of a book. TOML has no null, and JSON has no infinity. */
function canBeKept(value) {
  if (Array.isArray(value)) return value.every(canBeKept);
  if (isTable(value)) return Object.values(value).every((member) => member === undefined || canBeKept(member));
  return value !== null && (typeof value !== "number" || Number.isFinite(value));
}

/**
 * The unknown fields that no writer could put back.
 * @param {Object} table - a book or a line
 * @param {Array<Array<string|number>>} places
 * @returns {string[]} what to tell the person
 */
export function unkeptFaults(table, places) {
  return places
    .filter((place) => !canBeKept(valueAt(table, place)))
    .map(
      (place) => `${placeInWords(place)} is a field that this version does not know, and it holds an empty value, which a book cannot keep`,
    );
}

// The entry of a list that stands for one of another list: the one with the
// same ID, or the same words where the entries have none.
function counterpartOf(list, entry) {
  const names = Object.keys(entry).filter((key) => typeof entry[key] === "string");
  const ids = names.filter((key) => /(ID|Ref)$/.test(key)).slice(0, 1);
  const keys = ids.length > 0 ? ids : names;
  return keys.length === 0 ? undefined : list.find((other) => keys.every((key) => other[key] === entry[key]));
}

/**
 * A book made from another with the other's unknown fields in it again, in
 * each table that it still has.
 * @param {Object} book - changed in place
 * @param {Object} source - the book that it was made from
 * @param {Array<Array<string|number>>} places - the unknown fields of source
 * @returns {Object} book
 */
export function withUnknownFieldsOf(book, source, places) {
  for (const place of places) {
    let from = source;
    let to = book;
    for (const step of place.slice(0, -1)) {
      to = typeof step === "number" ? counterpartOf(Array.isArray(to) ? to : [], from[step]) : to?.[step];
      from = from[step];
    }
    if (isTable(to)) to[place.at(-1)] = from[place.at(-1)];
  }
  return book;
}

/** The names of a table that its schema does not have, in the order of the alphabet. */
export const unknownNamesIn = (table, properties) =>
  Object.keys(table)
    .filter((name) => !Object.hasOwn(properties, name) && table[name] !== undefined)
    .sort();
