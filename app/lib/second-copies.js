// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// second-copies.js — a zip that holds a workbook of the package twice, such as
// Purchases.xlsx and the Purchases(AutoRecovered).xlsx that Excel left beside
// it, or the whole package twice, in two folders. Which one is right is the
// person's to say: the read stops with what each one is, and goes on with the
// one they name. A workbook that is no file of the package is not read, and is
// named.

import { collectExternalCellRefs, externalLinks, HUB_FILE as HUB } from "./link-caches.js";
import { shortList } from "./anchors/run.js";
import { buildSheetMap, loadSharedStrings, readCellValue } from "./xlsx-parts.js";

// The files that a book is read from. A second copy of any other file of the
// package changes nothing, so nobody is asked about it.
const FILES_READ = {
  se: [HUB, "Sales.xlsx", "Purchases.xlsx", "Bank.xlsx", "Cash.xlsx", "Fixedassets.xlsx", "Payslips.xlsx"],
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
    "Companysecretary.xlsx",
  ],
};
const OTHER_FILES = {
  se: ["Salesinvoice.xlsx", "Vat.xlsx"],
  ltd: ["Salesinvoice.xlsx", "Vatreturns.xlsx", "expensesform.xlsx", "CT600OnlineLookALike.xlsx"],
};
const filesOf = (product) => [...FILES_READ[product], ...OTHER_FILES[product]];
const ONLY_A_COMPANY_HAS = filesOf("ltd").filter((file) => !filesOf("se").includes(file));

const inWords = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const numberInWords = (count) => (count === 2 ? "two" : String(count));
const inPounds = (amount) => `£${amount.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const quoted = (name) => `"${name}"`;
const listed = (words, last = "and") => (words.length === 1 ? words[0] : `${words.slice(0, -1).join(", ")} ${last} ${words.at(-1)}`);

function entriesInWords({ count, total }) {
  if (count === 0) return "no entries";
  const entries = `${count.toLocaleString("en-GB")} ${count === 1 ? "entry" : "entries"}`;
  return `${entries} that come${count === 1 ? "s" : ""} to ${inPounds(total)}`;
}

/** One copy as a line for the person who picks: its name, the day it was saved, its entries, and what the accounts read from it. */
export function copyInWords({ name, saved, entries, problem, readBy }) {
  return [
    quoted(name),
    saved ? `last saved ${inWords(saved)}` : null,
    problem,
    entries ? entriesInWords(entries) : null,
    readBy ? `the accounts read ${readBy} from it` : null,
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * A zip with two copies of one workbook, or more, or of a whole package. A caller shows
 * copies, asks which one is right, and reads the zip again with its name in use.
 */
export class SecondCopyError extends Error {
  /**
   * @param {string} message - what the zip has more than one of, and the question
   * @param {Array<{name: string, saved?: string|null, entries?: {count: number, total: number}|null, problem?: string|null, readBy?: string|null}>} copies
   *   readBy is what the accounts read from the copy: "every figure", or its months
   * @param {string[]} answered - the names that the person gave for the questions before this one
   */
  constructor(message, copies, answered) {
    super(message);
    this.name = "SecondCopyError";
    this.copies = copies;
    this.answered = answered;
    this.details = copies.map(copyInWords);
  }
}

/** A copy that the person named and that cannot be read: the zip has no such copy, or it does not go with the package. */
export class CopyNotUsableError extends Error {
  constructor(message) {
    super(message);
    this.name = "CopyNotUsableError";
  }
}

/** A package with a file under another name than its own. */
export class RenamedFilesError extends Error {
  /** @param {Array<{file: string, names: string[]}>} renamed - each file of the package, and the names that stand for it in the zip */
  constructor(renamed) {
    const [{ file, names }] = renamed;
    const is = names.length === 1 ? "is" : "are";
    const others = renamed.length - 1;
    const more = others === 0 ? "" : ` ${others} more ${others === 1 ? "file has" : "files have"} another name too.`;
    super(
      `${file} is not in this zip, and ${listed(names.map(quoted))} ${is}. ` +
        `Give ${names.length === 1 ? "it" : "the right one"} the name ${file}, put all the workbooks in one zip, and open it again.${more}`,
    );
    this.name = "RenamedFilesError";
    this.details =
      others === 0 ? [] : shortList(renamed.map((one) => `${listed(one.names.map(quoted), "or")} must have the name ${one.file}`));
  }
}

/** A workbook of the package that does not open. */
export class UnreadableWorkbookError extends Error {
  constructor(name) {
    super(
      `${quoted(name)} does not open. It has a password, or it is damaged. ` +
        "Open it in your spreadsheet program, take the password off, save it, and open the zip again.",
    );
    this.name = "UnreadableWorkbookError";
  }
}

/** Every refusal that this module makes. */
export const COPY_ERRORS = [SecondCopyError, CopyNotUsableError, RenamedFilesError, UnreadableWorkbookError];

// ── Which file of the package a workbook is ─────────────────────────────────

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

const isNamed = (file, name) => file.toLowerCase() === name.toLowerCase();
const fileByName = (files, name) => files.find((file) => isNamed(file, name)) ?? files.find((file) => plainName(file) === plainName(name));

/**
 * Whether the names of a zip's workbooks are those of a package of several,
 * each under its own name or with a copy's mark on it.
 * @param {string[]} names
 * @returns {boolean}
 */
export function areNamesOfAPackage(names) {
  const files = new Set(names.map((name) => fileByName(filesOf("ltd").concat(filesOf("se")), name)).filter(Boolean));
  return files.has(HUB) || files.size > 1;
}

/** Whether a package of several workbooks is a Company's, by the files that no other package has. */
export const isCompanyByNames = (names) => names.some((name) => fileByName(ONLY_A_COMPANY_HAS, name));

const MONTH_TAB = /^(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?:\d\d)?|Month ?\d\d)$/;
const HEADING_ROWS = 4;

// A workbook by its insides: its tabs, and the headings of its first month,
// which tell the bank workbooks from each other. Null where it does not open.
async function insidesOf(set, { path }) {
  try {
    const zip = await set.choosing([{ name: "workbook.xlsx", path }]).zip("workbook.xlsx");
    const sheets = await buildSheetMap(zip);
    const tabs = [...sheets.keys()];
    const first = zip.file(sheets.get(tabs.find((tab) => MONTH_TAB.test(tab)) ?? tabs[0]) ?? "");
    const headings = new Set();
    if (first) {
      const xml = await first.async("string");
      const strings = await loadSharedStrings(zip);
      for (const [, ref, row] of xml.matchAll(/<c r="([A-Z]+(\d+))"/g)) {
        if (Number(row) > HEADING_ROWS) break;
        const value = readCellValue(xml, ref, strings);
        if (typeof value === "string" && value.trim() !== "") headings.add(`${ref} ${value}`);
      }
    }
    return { tabs, headings };
  } catch {
    return null;
  }
}

// The file whose tabs a workbook has, and of those with the same tabs the one
// with the most of its headings. Every file with a tab a month has the tabs of a
// bank workbook, so one with tabs of its own beside them has to have the
// headings too: those of the file in this package, whatever its layout calls them.
function fileByInsides(known, insides) {
  if (!insides) return undefined;
  const shared = ({ headings }) => [...headings].filter((heading) => insides.headings.has(heading)).length;
  const fits = (file) => {
    if (!file.tabs.every((tab) => insides.tabs.includes(tab))) return false;
    return file.tabs.length === insides.tabs.length || shared(file) > file.headings.size / 2;
  };
  const fitting = known.filter(fits);
  const most = Math.max(...fitting.map(({ tabs }) => tabs.length));
  return fitting.filter(({ tabs }) => tabs.length === most).sort((one, other) => shared(other) - shared(one))[0]?.file;
}

// The entries of a set, each with the file of the package that it is or is a copy of.
async function placed(set, product, links) {
  const files = filesOf(product);
  const entries = set.entries().map((entry) => ({ ...entry, file: files.find((file) => isNamed(file, entry.name)) }));
  const others = entries.filter(({ file }) => !file);
  if (others.length === 0) return entries;

  const known = [];
  for (const entry of entries.filter(({ file }) => file)) {
    const insides = await insidesOf(set, entry);
    if (insides) known.push({ file: entry.file, ...insides });
  }
  const linkedFiles = new Set(links.map(({ name }) => files.find((file) => isNamed(file, name))));
  const unlinked = known.filter(({ file }) => LINKED_FILES[product].includes(file) && !linkedFiles.has(file));
  for (const entry of others) {
    entry.file = fileByName(files, entry.name) ?? fileByInsides(known, await insidesOf(set, entry));
    const isLinked = links.some(({ name }) => isNamed(name, entry.name));
    if (!entry.file && isLinked && unlinked.length === 1) entry.file = unlinked[0].file;
    entry.isStranger = !entry.file && isLinked;
  }
  return entries;
}

// The files that every accounts workbook of ours links to.
const LINKED_FILES = {
  se: ["Sales.xlsx", "Purchases.xlsx", "Bank.xlsx", "Cash.xlsx", "Fixedassets.xlsx", "Payslips.xlsx"],
  ltd: FILES_READ.ltd.filter((file) => file !== HUB),
};

// ── What the accounts read ──────────────────────────────────────────────────

const folderOf = (path) => path.slice(0, path.lastIndexOf("/") + 1);

// Each workbook that a formula of the accounts reads: its name, where the link
// points, and the tabs that are read.
async function linksOf(set) {
  if (!set.has(HUB)) return [];
  let hub;
  try {
    hub = await set.zip(HUB);
  } catch {
    return [];
  }
  const tabs = new Map();
  for (const key of (await collectExternalCellRefs(hub)).keys()) {
    const at = key.indexOf("|");
    const index = Number(key.slice(0, at));
    tabs.set(index, [...(tabs.get(index) ?? []), key.slice(at + 1)]);
  }
  const links = (await externalLinks(hub)).filter(({ index, targetFile }) => targetFile && tabs.has(index));
  return Promise.all(
    links.map(async ({ index, targetFile, relsPath, sheetNames }) => ({
      name: targetFile,
      path: targetPathOf(await hub.file(relsPath).async("string")),
      tabs: tabs.get(index),
      sheetNames,
    })),
  );
}

function targetPathOf(rels) {
  const target = /Target="([^"]+)"/.exec(rels)[1];
  try {
    return decodeURIComponent(target).replaceAll("\\", "/");
  } catch {
    return target.replaceAll("\\", "/"); // a name with a % sign of its own
  }
}

// The link that points at a copy. Copies with one file name are told apart by
// the folder that the link names, or else by the folder of the accounts.
function linkTo(copy, copies, links, hubFolder) {
  const byName = links.filter(({ name }) => isNamed(name, copy.name));
  const namesakes = copies.filter(({ name }) => isNamed(name, copy.name));
  if (namesakes.length < 2) return byName[0];
  return byName.find((link) => {
    const pointedAt = namesakes.filter(({ path }) => folderOf(path) && link.path.toLowerCase().endsWith(`/${path.toLowerCase()}`));
    return pointedAt.length === 1 ? pointedAt[0] === copy : folderOf(copy.path) === hubFolder;
  });
}

// The months among some tabs, or the tabs where none is a month, in the order
// of the workbook and as runs: "Mar to Jan", "Feb and Apr".
function tabsInWords(tabs, order) {
  const months = tabs.filter((tab) => MONTH_TAB.test(tab));
  const places = (months.length > 0 ? months : tabs).map((tab) => order.indexOf(tab)).sort((one, other) => one - other);
  const runs = [];
  for (const place of places) {
    const run = runs.at(-1);
    if (run && place === run.at(-1) + 1) run.push(place);
    else runs.push([place]);
  }
  const words = runs.flatMap((run) => (run.length > 2 ? [`${order[run[0]]} to ${order[run.at(-1)]}`] : run.map((place) => order[place])));
  return listed(words);
}

// ── One of each ─────────────────────────────────────────────────────────────

// The day that the spreadsheet program last saved a workbook, which it writes in the file.
async function lastSaved(zip) {
  const core = zip.file("docProps/core.xml");
  const stated = core && /<dcterms:modified[^>]*>(\d{4}-\d\d-\d\d)/.exec(await core.async("string"));
  return stated ? stated[1] : null;
}

// The name that tells a copy from the others: its path, where two share a file name.
const shownName = (copies, copy) => (copies.filter(({ name }) => isNamed(name, copy.name)).length > 1 ? copy.path : copy.name);

// The copies that the names in use pick. Capitals count only where two names differ in nothing else.
function pickedOf(copies, use, nameOf) {
  const exact = copies.filter((copy) => use.includes(nameOf(copy)));
  return exact.length > 0 ? exact : copies.filter((copy) => use.some((name) => isNamed(name, nameOf(copy))));
}

const sameBytes = (one, other) => one.length === other.length && one.every((byte, index) => byte === other[index]);

// The copies with each file there once: one with the bytes of another is no second copy of it.
async function differing(set, copies) {
  const kept = [];
  for (const copy of copies) {
    const bytes = await set.choosing([copy]).bytes(copy.name);
    if (!kept.some((one) => sameBytes(one.bytes, bytes))) kept.push({ copy, bytes });
  }
  return kept.map(({ copy }) => copy);
}

const NO_PACKAGE_OF_ITS = "is in another layout, which cannot be read with this package";
const DOES_NOT_OPEN = "does not open, because it has a password or is damaged";

// Why a copy cannot be read with the package, or null. The accounts hold the names of the tabs that they read.
function problemOf(insides, expected) {
  if (!insides) return DOES_NOT_OPEN;
  const there = expected.filter((tab) => insides.tabs.includes(tab));
  return expected.length > 0 && there.length < expected.length / 2 ? NO_PACKAGE_OF_ITS : null;
}

/**
 * A package's workbooks with each file there once. The copy that the person
 * named in use stands in for its file.
 * @param {Object} set - a workbook set
 * @param {"se"|"ltd"} product
 * @param {Object} options
 * @param {string[]} options.use - the names that the person gave
 * @param {string[]} [options.answered] - the names that settled an earlier question of the same zip
 * @param {Function} options.countEntries - what a file of a set holds: (set, file) => Promise<{count, total}|null>, null for a file with no entries of its own
 * @returns {Promise<{set: Object, notRead: string[], accountsReadOther: Array<{file: string, isShared: boolean}>}>} notRead names
 *   the workbooks that are no file of the package; accountsReadOther names each file that the accounts
 *   read from a copy that is not in the set, isShared where they read the one in it too
 * @throws {SecondCopyError} for a file with two copies and none of them named
 */
export async function withoutSecondCopies(set, product, { use, answered: before = [], countEntries }) {
  const firstHub = set.entries().find(({ name }) => isNamed(HUB, name));
  const links = await linksOf(firstHub ? set.choosing([firstHub]) : set);
  const entries = await placed(set, product, links);
  refuseRenamed(entries, product);

  const copiesOf = new Map(FILES_READ[product].map((file) => [file, entries.filter((entry) => entry.file === file)]));
  const chosen = new Map();
  for (const file of filesOf(product)) {
    const own = entries.find((entry) => entry.file === file && isNamed(file, entry.name));
    if (own) chosen.set(file, own);
  }
  const twice = [...copiesOf].filter(([, copies]) => copies.length > 1);
  const pickOf = ([, copies]) => pickedOf(copies, use, (copy) => shownName(copies, copy));
  const answered = [...before, ...twice.flatMap((one) => (pickOf(one).length === 1 ? [shownName(one[1], pickOf(one)[0])] : []))];
  const accountsReadOther = [];
  const choosing = (picks) => set.choosing([...picks].map(([file, { path }]) => ({ name: file, path })));
  const names = [];

  for (const [file, copies] of twice) {
    const nameOf = (copy) => shownName(copies, copy);
    names.push(...copies.map(nameOf));
    const different = await differing(set, copies);
    const picked = pickOf([file, copies]);
    if (different.length === 1) continue;

    const hub = chosen.get(HUB);
    const hubLinks = file === HUB || !hub ? [] : await linksOf(choosing([[HUB, hub]]));
    const linkOf = (copy) => linkTo(copy, copies, hubLinks, folderOf(hub.path));
    const linked = hubLinks.length === 0 ? [] : copies.filter(linkOf);
    const expected = linked.length > 0 ? linkOf(linked[0]).sheetNames.filter((tab) => MONTH_TAB.test(tab)) : [];
    const problems = new Map();
    for (const copy of copies) problems.set(copy, problemOf(await insidesOf(set, copy), expected));

    if (picked.length === 1) {
      const [pick] = picked;
      if (problems.get(pick)) {
        throw new CopyNotUsableError(`${quoted(nameOf(pick))} ${problems.get(pick)}. Open the zip again and choose another copy.`);
      }
      chosen.set(file, pick);
      const others = [];
      for (const copy of linked) if ((await differing(set, [pick, copy])).length > 1) others.push(copy);
      if (others.length > 0) accountsReadOther.push({ file, isShared: linked.length > others.length });
      continue;
    }

    const isShared = linked.length > 1;
    const readBy = (copy) => {
      if (!linked.includes(copy)) return null;
      const { tabs, sheetNames } = linkOf(copy);
      return isShared ? tabsInWords(tabs, sheetNames) : "every figure";
    };
    const asked = copies.filter((copy) => different.includes(copy) || linked.includes(copy));
    const holds = `This zip has ${numberInWords(asked.length)} copies of ${file}`;
    throw new SecondCopyError(
      isShared
        ? `${holds}, and the accounts read some ${expected.length > 0 ? "months" : "sheets"} from each. Put the entries of both in one file, or choose the one to read.`
        : `${holds}. Which one is right?`,
      await Promise.all(
        asked.map(async (copy) => {
          const problem = problems.get(copy);
          const withIt = choosing(new Map([...chosen, [file, copy]]));
          return {
            name: nameOf(copy),
            saved: problem === DOES_NOT_OPEN ? null : await lastSaved(await withIt.zip(file)),
            entries: problem ? null : await countEntries(withIt, file),
            problem,
            readBy: readBy(copy),
          };
        }),
      ),
      answered,
    );
  }

  const without = ({ path }) => `without ${path}`;
  const strangers = entries.filter(({ isStranger }) => isStranger);
  names.push(...strangers.map(without));
  const open = strangers.find((stranger) => pickedOf([stranger], use, without).length === 0);
  if (open) {
    throw new SecondCopyError(
      `The accounts read figures from ${quoted(open.path)}, which is no file of the package. ` +
        "Put its entries in a file of the package, or read the package without it.",
      [{ name: without(open) }],
      answered,
    );
  }

  refuseUnused(use, names);
  const one = choosing(chosen);
  await refuseUnreadable(one, chosen);
  return { set: one, notRead: entries.filter(({ file, isStranger }) => !file && !isStranger).map(({ path }) => path), accountsReadOther };
}

function refuseRenamed(entries, product) {
  const renamed = FILES_READ[product]
    .filter((file) => !entries.some(({ name }) => isNamed(file, name)))
    .map((file) => ({ file, names: entries.filter((entry) => entry.file === file).map(({ path }) => path) }))
    .filter(({ names }) => names.length > 0);
  if (renamed.length > 0) throw new RenamedFilesError(renamed);
}

async function refuseUnreadable(set, chosen) {
  for (const [file, { path }] of chosen) {
    await set.zip(file).catch(() => {
      throw new UnreadableWorkbookError(path);
    });
  }
}

/** Refuse a name in use that is no copy to choose. */
export function refuseUnused(use, names) {
  const spare = use.find((name) => !names.some((one) => isNamed(one, name)));
  if (spare === undefined) return;
  throw new CopyNotUsableError(
    `${quoted(spare)} is not one of two copies in this zip, so there is nothing to choose. Open it without that name.`,
  );
}

/**
 * The one package of a zip that holds two or more, each in a folder with
 * accounts of its own. The files of two folders never stand in for each other.
 * @param {Object} set - a workbook set
 * @param {Object} options
 * @param {string[]} options.use - the names that the person gave
 * @param {Function} options.countAll - what the package in a set holds: (set) => Promise<{count, total}|null>
 * @returns {Promise<{set: Object, use: string[], answered: string[]}>} use is what is left of the names for the questions after this one
 * @throws {SecondCopyError} for two folders and none of them named
 */
export async function onePackageOf(set, { use, countAll }) {
  const entries = set.entries();
  const folders = [...new Set(entries.filter(({ name }) => isNamed(HUB, name)).map(({ path }) => folderOf(path)))];
  if (folders.length < 2) return { set, use, answered: [] };

  const isIn = (path, folder) =>
    folders.filter((one) => path.startsWith(one)).sort((one, other) => other.length - one.length)[0] === folder;
  const packages = folders.map((folder) => ({ name: folder || "./", folder, entries: entries.filter(({ path }) => isIn(path, folder)) }));
  const picked = pickedOf(packages, use, ({ name }) => name);
  const rest = use.filter((name) => !picked.some((one) => isNamed(one.name, name)));
  const isSame = async (one, other) => {
    if (one.entries.length !== other.entries.length) return false;
    for (const entry of one.entries) {
      const twin = other.entries.find(({ path }) => path.slice(other.folder.length) === entry.path.slice(one.folder.length));
      if (!twin || (await differing(set, [entry, twin])).length > 1) return false;
    }
    return true;
  };
  const different = [];
  for (const one of packages) {
    const twins = await Promise.all(different.map((other) => isSame(one, other)));
    if (!twins.includes(true)) different.push(one);
  }
  const one = picked.length === 1 ? picked[0] : different.length === 1 ? different[0] : null;
  if (one) return { set: set.choosing(one.entries), use: rest, answered: picked.map(({ name }) => name) };

  throw new SecondCopyError(
    `This zip has ${numberInWords(different.length)} packages, each in a folder. Which one is right?`,
    await Promise.all(
      different.map(async ({ name, entries: own }) => {
        const alone = set.choosing(own);
        const saved = await alone
          .zip(HUB)
          .then(lastSaved)
          .catch(() => null);
        return { name, saved, entries: await countAll(alone) };
      }),
    ),
    [],
  );
}

/**
 * The one workbook of a package that is a single workbook, out of a zip of several.
 * @param {Object} set - a workbook set
 * @param {Array<{name: string, path: string}>} ours - its entries that are such a package
 * @param {Object} options - use and countEntries, as withoutSecondCopies
 * @returns {Promise<{set: Object, notRead: string[]}>}
 */
export async function oneWorkbookOf(set, ours, { use, countEntries }) {
  const nameOf = (copy) => shownName(ours, copy);
  refuseUnused(use, ours.length === 1 ? [] : ours.map(nameOf));
  const different = await differing(set, ours);
  const named = pickedOf(ours, use, nameOf);
  const picked = different.length === 1 && named.length === 0 ? different : named;
  if (picked.length !== 1) {
    const copies = different.map(async (copy) => {
      const alone = set.choosing([copy]);
      return { name: nameOf(copy), saved: await lastSaved(await alone.zip(copy.name)), entries: await countEntries(alone, copy.name) };
    });
    throw new SecondCopyError(
      `This zip has ${numberInWords(different.length)} of our workbooks. Which one is right?`,
      await Promise.all(copies),
      [],
    );
  }
  const isSpare = ({ path }) => path !== picked[0].path && !(different.length === 1 && ours.some((copy) => copy.path === path));
  return {
    set: set.choosing(picked),
    notRead: set
      .entries()
      .filter(isSpare)
      .map(({ path }) => path),
  };
}

/** What a zip holds that is no file of the package, in one sentence, or "" where there is nothing. */
export function notReadInWords(notRead) {
  if (notRead.length === 0) return "";
  const names = listed(notRead.map(quoted));
  return `Not read: ${names}, because ${notRead.length === 1 ? "it is no file" : "they are no files"} of the package.`;
}
