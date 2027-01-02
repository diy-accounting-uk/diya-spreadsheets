// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// book-needs.js — the fields of a book that change its figures, by the names
// that the book states in diya-gl:needs. A program that does not know a name
// there opens the book, shows it and saves it, and gives no figure from it,
// because the figure would leave the field out. The names that this version
// knows are in app/data/supported-versions.json.

import supported from "../data/supported-versions.json" with { type: "json" };
import { schemaVersionOf } from "./app-resources.js";

export const NEEDS_FIELD = "diya-gl:needs";

const WRITTEN_FORMAT = supported.bookFormats.find(({ writes }) => writes);

/**
 * The needs that this version works out: {name: {field, words, since, statedFrom}}.
 * since is the release that first works the field out, and is absent when no
 * release does. statedFrom is the release that first states the need, and is
 * absent when no writer states it.
 */
export const KNOWN_NEEDS = WRITTEN_FORMAT.needs;

const valueAt = (book, path) => path.split(".").reduce((value, key) => value?.[key], book);
const isTable = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * The needs of a book that this version does not know.
 * @param {Object} book - parsed book.toml
 * @returns {Array<{name: string, words: string}>} words is what the book calls the field
 */
export function unknownNeeds(book) {
  const stated = book?.documentInfo?.[NEEDS_FIELD];
  if (!isTable(stated)) return [];
  return Object.entries(stated)
    .filter(([name]) => !Object.hasOwn(KNOWN_NEEDS, name))
    .map(([name, words]) => ({ name, words: String(words) }));
}

const listed = (words) => (words.length === 1 ? words[0] : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

/** A figure asked of a book that needs something this version cannot work out. */
export class UnknownNeedError extends Error {
  constructor(needs) {
    const these = `These records use ${listed(needs.map(({ words }) => words))}, which this`;
    super(`${these} version of DIYA-GL cannot work out yet. Update DIYA-GL, or reload the page. Your records are not changed.`);
    this.name = "UnknownNeedError";
    this.needs = needs;
    // The same, for a page to show.
    this.inPlainWords = `${these} page cannot work out yet. Reload the page. Your records are not changed.`;
  }
}

/**
 * Why no figure is given from a book, for a program that opens and keeps it all the same.
 * @param {Object} book - parsed book.toml
 * @returns {UnknownNeedError|null} null for a book whose figures this version works out
 */
export function figuresHeldBack(book) {
  const needs = unknownNeeds(book);
  return needs.length > 0 ? new UnknownNeedError(needs) : null;
}

/**
 * Stop before a figure is worked out from a book that needs what this version does not know.
 * @param {Object} book - parsed book.toml
 * @throws {UnknownNeedError}
 */
export function refuseFiguresOfUnknownNeeds(book) {
  const held = figuresHeldBack(book);
  if (held) throw held;
}

/**
 * The book with diya-gl:needs as it has to be written: each known need that a
 * writer states and whose field the book has, and each name that this version
 * does not know. A book that needs nothing has no such field, because an
 * engine from before the field refuses a book that has it.
 * @param {Object} book - parsed book.toml
 * @param {Object} [knownNeeds] - the needs to state from
 * @returns {Object} the same book where nothing changes
 */
export function withNeedsStated(book, knownNeeds = KNOWN_NEEDS) {
  if (schemaVersionOf(book) !== WRITTEN_FORMAT.schema) return book;
  const { [NEEDS_FIELD]: stated, ...documentInfo } = book.documentInfo;
  const needed = Object.entries(knownNeeds).filter(
    ([, { field, statedFrom }]) => statedFrom !== undefined && valueAt(book, field) !== undefined,
  );
  const needs = {
    ...Object.fromEntries(needed.map(([name, { words }]) => [name, words])),
    ...Object.fromEntries(unknownNeeds(book).map(({ name, words }) => [name, words])),
  };
  if (Object.keys(needs).length > 0) return { ...book, documentInfo: { ...documentInfo, [NEEDS_FIELD]: needs } };
  return stated === undefined ? book : { ...book, documentInfo };
}
