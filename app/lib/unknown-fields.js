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

const PLACES_SHOWN = 10;

/** The places of the unknown fields for a person: ten of them at the most, and the count of the rest. */
export function placesInWords(places) {
  const shown = places.slice(0, PLACES_SHOWN).join(", ");
  const more = places.length - PLACES_SHOWN;
  return more > 0 ? `${shown} and ${more} more` : shown;
}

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

// An assignment to the name of an object's prototype sets no field.
const setOwn = (table, name, value) => Object.defineProperty(table, name, { value, enumerable: true, writable: true, configurable: true });

const valueAt = (value, place) => place.reduce((current, step) => current?.[step], value);

/** How many lists and tables of an unknown field can stand one in the other. The TOML parser stops at 1,000 for the whole book. */
export const DEEPEST = 900;
const TOO_DEEP = `lists or tables more than ${DEEPEST} deep`;

// What a value holds that a form of a book cannot keep, or null. TOML has no
// empty value, JSON has no inf and no nan, and a number here is exact up to
// 9,007,199,254,740,991.
function unkeptPart(value, depth = 0) {
  if (value === null) return "an empty value";
  if (typeof value === "bigint") return `a whole number that is too long (${value})`;
  if (Number.isNaN(value)) return "a value that is no number (nan)";
  if (value === Infinity || value === -Infinity) return `a number that has no end (${value > 0 ? "inf" : "-inf"})`;
  if (!Array.isArray(value) && !isTable(value)) return null;
  if (depth === DEEPEST) return TOO_DEEP;
  for (const member of Object.values(value)) {
    const part = member === undefined ? null : unkeptPart(member, depth + 1);
    if (part) return part;
  }
  return null;
}

/** A book that holds what no form of a book can keep. */
export class UnkeptValueError extends Error {
  constructor(where, part) {
    super(`${where} holds ${part}, which a book cannot keep`);
    this.name = "UnkeptValueError";
  }
}

/** The value of an unknown field for a writer, which puts down nothing that no reader takes. */
export function keptValue(name, value) {
  const part = unkeptPart(value);
  if (part) throw new UnkeptValueError(name, part);
  return value;
}

/**
 * A book.toml read by a parser that gives a long whole number as a bigint.
 * @param {Function} parse - () => Object
 * @returns {Object} the book
 * @throws {UnkeptValueError} for what the parser cannot give as it stands
 */
export function keptBook(parse) {
  let book;
  try {
    book = parse();
  } catch (error) {
    if (/excessively nested/.test(error.message)) throw new UnkeptValueError("book.toml", TOO_DEEP);
    throw error;
  }
  const place = placeOfBigint(book);
  if (place) throw new UnkeptValueError(placeInWords(place), unkeptPart(valueAt(book, place)));
  return book;
}

function placeOfBigint(value) {
  if (typeof value === "bigint") return [];
  if (!Array.isArray(value) && !isTable(value)) return null;
  for (const [name, member] of Object.entries(value)) {
    const place = placeOfBigint(member);
    if (place) return [Array.isArray(value) ? Number(name) : name, ...place];
  }
  return null;
}

/**
 * The unknown fields that no writer could put back.
 * @param {Object} table - a book or a line
 * @param {Array<Array<string|number>>} places
 * @returns {string[]} what to tell the person
 */
export function unkeptFaults(table, places) {
  return places.flatMap((place) => {
    const part = unkeptPart(valueAt(table, place));
    return part
      ? [`${placeInWords(place)} is a field that this version does not know, and it holds ${part}, which a book cannot keep`]
      : [];
  });
}

const textOf = (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : value);

/** A table without the field at one place in it. */
export function withoutPlace(table, [step, ...rest]) {
  if (Array.isArray(table)) return table.map((entry, index) => (index === step ? withoutPlace(entry, rest) : entry));
  const fields = Object.entries(table);
  const left =
    rest.length === 0
      ? fields.filter(([name]) => name !== step)
      : fields.map(([name, value]) => [name, name === step ? withoutPlace(value, rest) : value]);
  return Object.fromEntries(left);
}

// The entry of a list that is the same record as one of another list: every
// word and day that the two have is the same, apart from the unknown fields,
// and no other entry of either list has them all.
function counterpartOf(list, entries, index, unknownNames) {
  const wordsOf = (entry) => Object.keys(entry).filter((key) => typeof textOf(entry[key]) === "string" && !unknownNames.has(key));
  const entry = entries[index];
  const names = wordsOf(entry);
  const isSame = (other) => [...new Set([...names, ...wordsOf(other)])].every((key) => textOf(other[key]) === textOf(entry[key]));
  const found = list.filter(isSame);
  return names.length > 0 && found.length === 1 && entries.filter(isSame).length === 1 ? found[0] : undefined;
}

// The unknown fields that the entries of a list have.
const unknownNamesOfEntries = (places, list) =>
  new Set(
    places.filter((place) => place.length === list.length + 2 && list.every((step, at) => step === place[at])).map((place) => place.at(-1)),
  );

/**
 * A book made from another with the other's unknown fields in it again, in
 * each table that it still has. A table that has the field keeps its own.
 * @param {Object} book - changed in place
 * @param {Object} source - the book that it was made from
 * @param {Array<Array<string|number>>} places - the unknown fields of source
 * @returns {Object} book
 */
export function withUnknownFieldsOf(book, source, places) {
  for (const place of places) {
    const name = place.at(-1);
    let from = source;
    let to = book;
    place.slice(0, -1).forEach((step, depth) => {
      const isEntry = typeof step === "number";
      to = isEntry
        ? counterpartOf(Array.isArray(to) ? to : [], from, step, unknownNamesOfEntries(places, place.slice(0, depth)))
        : to?.[step];
      from = from[step];
    });
    if (isTable(to) && !Object.hasOwn(to, name)) setOwn(to, name, from[name]);
  }
  return book;
}

/** The names of a table that its schema does not have, in the order of the alphabet. */
export const unknownNamesIn = (table, properties) =>
  Object.keys(table)
    .filter((name) => !Object.hasOwn(properties, name) && table[name] !== undefined)
    .sort();
