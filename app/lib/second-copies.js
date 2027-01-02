// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// second-copies.js — a zip that holds a workbook of the package twice, such as
// Purchases.xlsx and the Purchases(AutoRecovered).xlsx that Excel left beside
// it. Which one is right is the person's to say: the read stops with what each
// copy is, and goes on with the one they name. A workbook that is no file of
// the package is not read, and is named.

import { externalLinks } from "./link-caches.js";
import { buildSheetMap } from "./xlsx-parts.js";

const HUB = "Financialaccounts.xlsx";

const PACKAGE_WORKBOOKS = {
  se: [HUB, "Sales.xlsx", "Purchases.xlsx", "Bank.xlsx", "Cash.xlsx", "Fixedassets.xlsx", "Payslips.xlsx", "Salesinvoice.xlsx", "Vat.xlsx"],
  ltd: [
    HUB,
    "Sales.xlsx",
    "Purchases.xlsx",
    "Currentaccount.xlsx",
    "Savingaccount.xlsx",
    "Cashaccount.xlsx",
    "Creditcardaccount.xlsx",
    "Fixedassets.xlsx",
    "Payslips.xlsx",
    "Salesinvoice.xlsx",
    "Vatreturns.xlsx",
    "Companysecretary.xlsx",
    "expensesform.xlsx",
    "CT600OnlineLookALike.xlsx",
  ],
};

const inWords = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const numberInWords = (count) => (count === 2 ? "two" : String(count));
const countOf = (count) => `${count.toLocaleString("en-GB")} ${count === 1 ? "entry" : "entries"}`;

/** One copy of a workbook as a line for the person who picks: its name, the day it was saved, its entries, and the link. */
export function copyInWords({ name, saved, entries, isLinked }) {
  return [
    `"${name}"`,
    saved ? `last saved ${inWords(saved)}` : "with no date of its last save",
    entries === null ? null : countOf(entries),
    isLinked ? "the accounts workbook was worked out with this one" : null,
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * A zip with two copies of one workbook, or more. A caller shows copies, asks which
 * one is right, and reads the zip again with its name in use.
 */
export class SecondCopyError extends Error {
  /**
   * @param {string} holds - what the zip has more than one of, such as "two copies of Sales.xlsx"
   * @param {Array<{name: string, saved: string|null, entries: number|null, isLinked: boolean}>} copies
   */
  constructor(holds, copies) {
    super(`This zip has ${holds}. Which one is right?`);
    this.name = "SecondCopyError";
    this.copies = copies;
    this.details = copies.map(copyInWords);
  }
}

/** A copy that the person named and the zip does not have, or has only one of. */
export class CopyNotUsableError extends Error {
  constructor(name) {
    super(`"${name}" is not one of two copies of a workbook in this zip, so there is nothing to choose. Open it without that name.`);
    this.name = "CopyNotUsableError";
  }
}

// What a program or a person adds to the name of a copy.
const COPY_MARKS = [
  /\([^)]*\)|\[[^\]]*\]/g,
  /\b(?:copy of|conflicted copy|auto ?recovered|auto ?saved|recovered|copy|backup|old|new|final)\b/g,
  /\b(?:v|version)? ?\d+\b/g,
];

function plainName(name) {
  const words = name
    .toLowerCase()
    .replace(/\.xlsx$/, "")
    .replace(/[-_.]+/g, " ");
  return COPY_MARKS.reduce((left, mark) => left.replace(mark, " "), words).replace(/[^a-z0-9]/g, "");
}

async function tabsOf(set, { path }) {
  const zip = await set.choosing([{ name: "workbook.xlsx", path }]).zip("workbook.xlsx");
  return [...(await buildSheetMap(zip)).keys()].sort().join("\n");
}

// The file of the package that each workbook is or is a copy of. Its name
// says so, or its sheets do where they are those of one file alone: every bank
// workbook has the same twelve.
async function filesOfThePackage(set, workbooks) {
  const entries = set.entries();
  const named = (entry) => workbooks.find((file) => file.toLowerCase() === entry.name.toLowerCase());
  const fileOf = new Map(entries.map((entry) => [entry, named(entry)]));
  const own = entries.filter((entry) => fileOf.get(entry));
  const others = entries.filter((entry) => !fileOf.get(entry));
  if (others.length === 0) return fileOf;

  const tabsOfFile = new Map();
  for (const entry of own) tabsOfFile.set(fileOf.get(entry), await tabsOf(set, entry));
  for (const entry of others) {
    const byName = workbooks.find((file) => plainName(file) === plainName(entry.name));
    // A file that is no workbook inside, such as one with a password, is not read, and the rest of the package is.
    const tabs = await tabsOf(set, entry).catch(() => null);
    const byTabs = [...tabsOfFile].filter(([, own]) => own === tabs).map(([file]) => file);
    fileOf.set(entry, byName ?? (byTabs.length === 1 ? byTabs[0] : undefined));
  }
  return fileOf;
}

// The day that the spreadsheet program last saved a workbook, which it writes in the file.
async function lastSaved(zip) {
  const core = zip.file("docProps/core.xml");
  const stated = core && /<dcterms:modified[^>]*>(\d{4}-\d\d-\d\d)/.exec(await core.async("string"));
  return stated ? stated[1] : null;
}

// The name of each workbook that the accounts workbook read its figures from.
async function linkedNames(set) {
  if (!set.has(HUB)) return [];
  return (await externalLinks(await set.zip(HUB))).map(({ targetFile }) => targetFile?.toLowerCase());
}

const sharesItsName = (copies, { name }) => copies.filter((copy) => copy.name.toLowerCase() === name.toLowerCase()).length > 1;

// The name that tells a copy from the others: its path, where two share a file name.
const shownName = (copies, copy) => (sharesItsName(copies, copy) ? copy.path : copy.name);

/**
 * A package's workbooks with each file there once. The copy that the person
 * named in use stands in for its file.
 * @param {Object} set - a workbook set
 * @param {"se"|"ltd"} product
 * @param {Object} options
 * @param {string[]} options.use - the names that the person gave
 * @param {Function} options.countEntries - how many entries a file of a set has, or null: (set, file) => Promise<number|null>
 * @returns {Promise<{set: Object, notRead: string[]}>} notRead names the workbooks that are no file of the package
 * @throws {SecondCopyError} for a file with two copies and none of them named
 */
export async function withoutSecondCopies(set, product, { use, countEntries }) {
  const fileOf = await filesOfThePackage(set, PACKAGE_WORKBOOKS[product]);
  const isThere = (file) => [...fileOf].some(([entry, of]) => of === file && entry.name.toLowerCase() === file.toLowerCase());
  // A copy whose file is not in the zip is no second one, and the guard names the file that is missing.
  const entries = [...fileOf].map(([entry, file]) => ({ ...entry, file: file && isThere(file) ? file : undefined }));

  const files = [...new Set(entries.map(({ file }) => file).filter(Boolean))];
  const copiesOf = new Map(files.map((file) => [file, entries.filter((entry) => entry.file === file)]));
  const askedAbout = files.filter((file) => copiesOf.get(file).length > 1);
  const isNamed = (copies) => (copy) => use.some((name) => name.toLowerCase() === shownName(copies, copy).toLowerCase());

  const chosen = new Map(files.map((file) => [file, copiesOf.get(file)[0]]));
  const answered = new Set();
  for (const file of askedAbout) {
    const picked = copiesOf.get(file).filter(isNamed(copiesOf.get(file)));
    if (picked.length !== 1) continue;
    chosen.set(file, picked[0]);
    answered.add(file);
  }
  const choosing = (picks) => set.choosing([...picks].map(([file, { path }]) => ({ name: file, path })));

  const open = askedAbout.find((file) => !answered.has(file));
  if (open) {
    const copies = copiesOf.get(open);
    const linked = open === HUB ? [] : await linkedNames(choosing(chosen));
    throw new SecondCopyError(
      `${numberInWords(copies.length)} copies of ${open}`,
      await Promise.all(
        copies.map(async (copy) => {
          const withIt = choosing(new Map([...chosen, [open, copy]]));
          return {
            name: shownName(copies, copy),
            saved: await lastSaved(await withIt.zip(open)),
            entries: await countEntries(withIt, open),
            isLinked: !sharesItsName(copies, copy) && linked.includes(copy.name.toLowerCase()),
          };
        }),
      ),
    );
  }
  refuseUnused(
    use,
    askedAbout.flatMap((file) => copiesOf.get(file).map((copy) => shownName(copiesOf.get(file), copy))),
  );
  return { set: choosing(chosen), notRead: entries.filter(({ file }) => !file).map(({ path }) => path) };
}

/** Refuse a name in use that is no copy to choose. */
export function refuseUnused(use, names) {
  const spare = use.find((name) => !names.some((one) => one.toLowerCase() === name.toLowerCase()));
  if (spare !== undefined) throw new CopyNotUsableError(spare);
}

/**
 * The one workbook of a package that is a single workbook, out of a zip of several.
 * @param {Object} set - a workbook set
 * @param {Array<{name: string, path: string}>} ours - its entries that are such a package
 * @param {Object} options - as withoutSecondCopies
 * @returns {Promise<{set: Object, notRead: string[]}>}
 */
export async function oneWorkbookOf(set, ours, { use, countEntries }) {
  const named = ours.filter((copy) => use.some((name) => name.toLowerCase() === shownName(ours, copy).toLowerCase()));
  const picked = ours.length === 1 ? ours : named;
  refuseUnused(use, ours.length === 1 ? [] : ours.map((copy) => shownName(ours, copy)));
  if (picked.length !== 1) {
    const copies = ours.map(async (copy) => {
      const alone = set.choosing([copy]);
      return {
        name: shownName(ours, copy),
        saved: await lastSaved(await alone.zip(copy.name)),
        entries: await countEntries(alone, copy.name),
        isLinked: false,
      };
    });
    throw new SecondCopyError(`${numberInWords(ours.length)} of our workbooks`, await Promise.all(copies));
  }
  return {
    set: set.choosing(picked),
    notRead: set
      .entries()
      .filter(({ path }) => path !== picked[0].path)
      .map(({ path }) => path),
  };
}

/** What a zip holds that is no file of the package, in one sentence, or "" where there is nothing. */
export function notReadInWords(notRead) {
  if (notRead.length === 0) return "";
  const names = notRead.map((name) => `"${name}"`);
  const listed = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return `Not read: ${listed}, because ${names.length === 1 ? "it is no file" : "they are no files"} of the package.`;
}
