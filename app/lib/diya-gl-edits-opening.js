// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// diya-gl-edits-opening.js — The named edit that sets a book's opening
// balances. A balance can stand in three places: the book's openingBalances
// table, the opening journal that the opening balance sheet is written from,
// and the opening line of a bank account, which its first month starts from.
// The edit changes each place that the balance has, so it returns both a new
// book and a new lines array, and mutates neither input.

import { accountClasses } from "./account-classes.js";
import { describeFiling, isoDay, locksOf, LockedPeriodError } from "./diya-gl-filings.js";
import { validateBook, validateLines } from "./diya-gl-schema.js";
import { isOpeningBankLine } from "./opening-bank-line.js";
import { COMPANY_ACCOUNT_NAMES } from "./posting-rules.js";
import {
  isOpeningBalanceLine,
  OPENING_BALANCE_LINES,
  OPENING_FIXED_ASSET_CLASSES,
  OPENING_INTANGIBLE_ACCOUNT,
  SE_BANK_ACCOUNTS,
  toV2OpeningBalances,
} from "./scenario-extractor.js";
import { UnknownAccountError } from "./unknown-account.js";

const EDIT = "setOpeningBalances";
const OPPOSITE = { D: "C", C: "D" };
const GROUPS = ["bankAccounts", "fixedAssetCost", "fixedAssetDepreciation"];

const penceOf = (amount) => Math.round((Number(amount) || 0) * 100);
const inPounds = (pence) => `£${(pence / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// ── The balances each product takes ─────────────────────────────────────────

// The field of the openingBalances table that a figure of the opening journal
// becomes, as its path: ["shareCapital"], ["bankAccounts", "current-account"].
function pathInTable(figure) {
  const [[field, value]] = Object.entries(toV2OpeningBalances(figure));
  return typeof value === "object" ? [field, ...Object.keys(value)] : [field];
}

// The account and the side of the opening journal that each balance stands on.
// A balance with a side of its own shares its account with the opposite one,
// as the cost of an asset does with its depreciation.
const COMPANY_BALANCES = [
  ...Object.entries(OPENING_FIXED_ASSET_CLASSES).flatMap(([account, assetClass]) => [
    { path: pathInTable({ fixed_asset_cost: { [assetClass]: 0 } }), account, side: "D", sharesAccount: true },
    { path: pathInTable({ fixed_asset_depreciation: { [assetClass]: 0 } }), account, side: "C", sharesAccount: true },
  ]),
  { path: pathInTable({ intangible_cost: 0 }), account: OPENING_INTANGIBLE_ACCOUNT, side: "D", sharesAccount: true },
  { path: pathInTable({ intangible_amortisation: 0 }), account: OPENING_INTANGIBLE_ACCOUNT, side: "C", sharesAccount: true },
  ...Object.entries(OPENING_BALANCE_LINES).map(([account, { key, normalSide }]) => ({
    path: pathInTable({ [key]: 0 }),
    account,
    side: normalSide,
  })),
];

const BALANCES_OF = {
  Company: { chart: "ltd", hasJournal: true, balances: COMPANY_BALANCES },
  SelfEmployed: {
    chart: "se",
    hasJournal: false,
    balances: [...[...SE_BANK_ACCOUNTS].map((account) => ({ path: ["bankAccounts", account], account, side: "D" })), { path: ["stock"] }],
  },
  BasicSoleTrader: { chart: "bst", hasJournal: false, balances: [{ path: ["tradeDebtors"] }, { path: ["tradeCreditors"] }] },
};

const CAPITAL_FIELDS = ["shareCapital", "retainedEarnings", "capitalReserves"];
const CAPITAL_ACCOUNTS = new Set(COMPANY_BALANCES.filter(({ path }) => CAPITAL_FIELDS.includes(path[0])).map(({ account }) => account));

const isBank = ({ path }) => path[0] === "bankAccounts";
const valueAt = (table, path) => path.reduce((node, key) => node?.[key], table);

function productBalances(book) {
  const product = book?.entityInformation?.["diya-gl:product"];
  if (BALANCES_OF[product]) return BALANCES_OF[product];
  if (product === "TaxiDriver") throw new Error(`${EDIT} refuses a Taxi Driver book: it has no opening balances`);
  throw new Error(`${EDIT} needs a Company, Self Employed or Basic Sole Trader book, got ${product ?? "a book with no product"}`);
}

// ── What the person named ──────────────────────────────────────────────────

function namedAmounts(book, known, named) {
  if (!named || typeof named !== "object" || Array.isArray(named)) {
    throw new Error(`${EDIT} expects balances as an object, such as {"retainedEarnings": 1200}`);
  }
  const given = Object.entries(named).flatMap(([field, value]) => {
    if (!GROUPS.includes(field)) return [[[field], value]];
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${EDIT} expects ${field} as an object`);
    return Object.entries(value).map(([key, amount]) => [[field, key], amount]);
  });
  if (given.length === 0) throw new Error(`${EDIT} expects one balance or more`);

  return new Map(
    given.map(([path, amount]) => {
      const name = path.join(".");
      const balance = known.find((one) => one.path.join(".") === name);
      const takes = `This book takes ${known.map((one) => one.path.join(".")).join(", ")}.`;
      if (!balance && path[0] === "bankAccounts") {
        throw new UnknownAccountError(book, [path[1]], {
          lead: `${EDIT} has no opening balance for the bank account "${path[1]}". ${takes}`,
        });
      }
      if (!balance) throw new Error(`${EDIT} has no opening balance "${name}". ${takes}`);
      if (typeof amount !== "number" || !Number.isFinite(amount)) throw new Error(`${EDIT} expects ${name} as a number, got "${amount}"`);
      if (Math.abs(amount * 100 - penceOf(amount)) > 1e-4) throw new Error(`${EDIT} expects ${name} in pounds and pence, got ${amount}`);
      return [balance, penceOf(amount)];
    }),
  );
}

// ── The lines ──────────────────────────────────────────────────────────────

const sumOn = (lines, side) => lines.reduce((sum, line) => sum + (line.debitCreditCode === side ? 1 : -1) * penceOf(line.amount), 0);

const isOnJournal = (balance) => (line) =>
  isOpeningBalanceLine(line) &&
  String(line.accountMainID) === balance.account &&
  (!balance.sharesAccount || line.debitCreditCode === balance.side);

const isOnBank = (book, balance) => (line) =>
  isOpeningBankLine(book, line) && String(line["diya-gl:bankAccountID"] ?? line.accountMainID) === balance.account;

const highest = (values) => values.reduce((most, value) => Math.max(most, value), 0);

function nextEntryNumber(lines) {
  const taken = lines.map((line) => Number(/^OB-(\d+)$/.exec(line.entryNumber)?.[1] ?? 0));
  return `OB-${String(highest(taken) + 1).padStart(4, "0")}`;
}

// The lines with one balance at another figure. The first line that holds it
// keeps its place and takes the whole figure, and a balance of nil has no line.
function withBalance(lines, isIts, side, pence, newLine) {
  const held = lines.filter(isIts);
  if (sumOn(held, side) === pence) return lines;
  const figure = { amount: Math.abs(pence) / 100, debitCreditCode: pence < 0 ? OPPOSITE[side] : side };
  if (pence !== 0 && held.length === 0) return [...lines, { ...newLine(), ...figure }];
  return lines.flatMap((line) => {
    if (!isIts(line)) return [line];
    return line === held[0] && pence !== 0 ? [{ ...line, ...figure }] : [];
  });
}

const nameOf = (book, account) =>
  Object.values(book.accounts || {}).find((table) => table?.[account])?.[account].accountMainDescription ?? COMPANY_ACCOUNT_NAMES[account];

function lineOf(book, lines, balance) {
  return {
    entryNumber: nextEntryNumber(lines),
    postingDate: isoDay(book.documentInfo.periodCoveredStart),
    accountMainID: balance.account,
    lineItemComment: `${nameOf(book, balance.account)} brought forward`,
    taxCode: "OS",
    taxRate: 0,
  };
}

function journalLineOf(book, lines, balance) {
  const journal = lines.filter(isOpeningBalanceLine);
  return {
    ...lineOf(book, lines, balance),
    sourceJournalID: "journal",
    documentType: "journal",
    documentReference: journal[0]?.documentReference ?? "OB-001",
    detailComment: "Opening balances",
    lineNumber: highest(journal.map((line) => line.lineNumber ?? 0)) + 1,
  };
}

function bankLineOf(book, lines, balance) {
  return {
    ...lineOf(book, lines, balance),
    "sourceJournalID": "bank",
    "documentType": "bank-statement",
    "documentReference": "OPENING",
    "detailComment": "Balance brought forward",
    "diya-gl:bankCode": "BC",
    "diya-gl:bankAccountID": balance.account,
  };
}

// A book that was out already takes one correction at a time, and stays out by what is left.
function refuseUnbalanced(book, before, lines) {
  if (openingBalanceDifference(book, before)) return;
  const journal = lines.filter(isOpeningBalanceLine);
  const totalOf = (side) =>
    sumOn(
      journal.filter((line) => line.debitCreditCode === side),
      side,
    );
  const [debits, credits] = [totalOf("D"), totalOf("C")];
  if (debits === credits) return;
  throw new Error(
    `${EDIT} refuses balances that are ${inPounds(Math.abs(debits - credits))} out: the debits come to ${inPounds(debits)} and the credits to ${inPounds(credits)}. Name the other balance that changes too`,
  );
}

/**
 * How far a Company's opening balances are out, by its opening journal. Every
 * other book has no opening balance sheet, so nothing in it can be out.
 * @param {Object} book
 * @param {Array} lines
 * @returns {{difference: number, assetsLessDebts: number, capitalAndReserves: number}|null} in pounds, the
 *   difference above nil where the capital and reserves are too small; null where the two sides agree
 */
export function openingBalanceDifference(book, lines) {
  if (book?.entityInformation?.["diya-gl:product"] !== "Company") return null;
  const journal = lines.filter(isOpeningBalanceLine);
  const isCapital = (line) => CAPITAL_ACCOUNTS.has(String(line.accountMainID));
  const capital = sumOn(journal.filter(isCapital), "C");
  const assets = sumOn(
    journal.filter((line) => !isCapital(line)),
    "D",
  );
  if (assets === capital) return null;
  return { difference: (assets - capital) / 100, assetsLessDebts: assets / 100, capitalAndReserves: capital / 100 };
}

const asShown = (pounds) => `${pounds < 0 ? "-" : ""}${inPounds(Math.abs(penceOf(pounds)))}`;

/** A difference as a person says it: 30p, or £12.50. */
export function differenceAmount({ difference }) {
  const pence = Math.abs(penceOf(difference));
  return pence < 100 ? `${pence}p` : inPounds(pence);
}

/** What the opening balances that do not balance come to, and which side is the larger, in one sentence. */
export function openingDifferenceInWords(out) {
  const larger = out.difference > 0 ? "Assets less debts are" : "Share capital and reserves are";
  return (
    `Your opening balances are ${differenceAmount(out)} out: assets less debts come to ${asShown(out.assetsLessDebts)}, ` +
    `share capital and reserves to ${asShown(out.capitalAndReserves)}. ${larger} the larger side.`
  );
}

/**
 * Where to look first for a difference that divides by 9p: two digits turned
 * round put a figure out by nine times a penny, a pound or a hundred pounds.
 * @param {{difference: number}} out - from openingBalanceDifference
 * @returns {string} "" where the difference does not divide
 */
export function digitsTurnedRoundInWords({ difference }) {
  if (penceOf(difference) % 9 !== 0) return "";
  return "A difference that divides by 9p often comes from two digits turned round, such as 54 typed for 45. Look for that first.";
}

/**
 * All that a command says of a difference: the amount, the two sides, and where to look first.
 * @param {Object} out - from openingBalanceDifference
 * @param {string} [source] - a sentence on where the difference comes from
 * @returns {string}
 */
export function openingDifferenceReport(out, source = "") {
  return [openingDifferenceInWords(out), source, digitsTurnedRoundInWords(out)].filter(Boolean).join(" ");
}

/**
 * What settling a difference in the retained earnings does to them, in the words of a button.
 * @param {{difference: number}} out - from openingBalanceDifference
 * @returns {string}
 */
export function differenceInReservesInWords(out) {
  return out.difference > 0 ? `Put ${differenceAmount(out)} in retained earnings` : `Take ${differenceAmount(out)} off retained earnings`;
}

/**
 * The balances that put a difference in the retained earnings, as setOpeningBalances takes them.
 * @param {Array} lines
 * @param {{difference: number}} out - from openingBalanceDifference
 * @returns {{retainedEarnings: number}}
 */
export function differenceInReserves(lines, { difference }) {
  const reserves = COMPANY_BALANCES.find(({ path }) => path[0] === "retainedEarnings");
  return { retainedEarnings: (sumOn(lines.filter(isOnJournal(reserves)), reserves.side) + penceOf(difference)) / 100 };
}

// ── The book ───────────────────────────────────────────────────────────────

// The table with each figure at its path, a nil one left out.
function withFigures(table, figures) {
  const next = structuredClone(table ?? {});
  for (const [{ path }, pence] of figures) {
    const field = path[path.length - 1];
    const holder = path.length === 1 ? next : (next[path[0]] ??= {});
    if (pence === 0) delete holder[field];
    else holder[field] = pence / 100;
    if (path.length > 1 && Object.keys(holder).length === 0) delete next[path[0]];
  }
  return next;
}

// A new book declares only the accounts it starts with, so a balance on
// another account declares it.
function withDeclared(book, chart, accounts) {
  const missing = accounts.filter((account) => !Object.values(book.accounts || {}).some((table) => Object.hasOwn(table ?? {}, account)));
  if (missing.length === 0) return book;
  const classes = accountClasses(chart);
  const tables = { ...book.accounts };
  for (const account of missing) {
    const { chartTable } = classes.get(account);
    const declared = { accountMainDescription: COMPANY_ACCOUNT_NAMES[account] };
    if (chartTable === "bank") declared.accountType = "bank";
    tables[chartTable] = { ...tables[chartTable], [account]: declared };
  }
  return { ...book, accounts: tables };
}

/**
 * The period close or the filed accounts that lock a book's opening balances.
 * They are the accounts of the book's first day, so what locks a journal line
 * of that day locks them.
 * @param {Object} book
 * @returns {{kind: "close"|"accounts", periodStart: string, periodEnd: string}|undefined}
 */
export function openingBalancesLock(book) {
  const firstDay = isoDay(book.documentInfo.periodCoveredStart);
  return locksOf(book).find(
    (filing) => (filing.kind === "close" || filing.kind === "accounts") && filing.periodStart <= firstDay && firstDay <= filing.periodEnd,
  );
}

function refuseLockedBalances(book) {
  const lock = openingBalancesLock(book);
  if (!lock) return;
  const correction =
    lock.kind === "close"
      ? "reopen it with reopenPeriod first"
      : "the accounts are filed, so the correction belongs in the next year's book";
  throw new LockedPeriodError(`${EDIT} refuses the opening balances: they are locked by ${describeFiling(lock)}; ${correction}`, {
    entryNumber: null,
    filing: lock,
    openDay: null,
  });
}

// The figures to write in a Company's opening journal: the ones named, and in
// a book that has no opening journal yet the ones its table states beside them.
function journalFigures(book, lines, balances, named) {
  if (lines.some(isOpeningBalanceLine)) return named;
  const stated = balances.map((balance) => [balance, penceOf(valueAt(book.openingBalances, balance.path))]);
  return new Map([...stated.filter(([, pence]) => pence !== 0), ...named]);
}

/**
 * Each opening balance that a book takes, and what it is now: on the opening
 * journal of a Company that has one, else on the bank account's opening line or
 * in the book's own table. The opening stock of any other book is in its stock.
 * @param {Object} book
 * @param {Array} lines
 * @returns {Array<{path: string[], side: ("D"|"C"|undefined), isCapital: boolean, amount: number}>}
 *   path is the balance's name as setOpeningBalances takes it, and amount is in pounds, positive on its normal side
 */
export function openingBalancesOf(book, lines) {
  const { hasJournal, balances } = productBalances(book);
  const isOnSheet = hasJournal && lines.some(isOpeningBalanceLine);
  const penceNow = (balance) => {
    if (isOnSheet) return sumOn(lines.filter(isOnJournal(balance)), balance.side);
    const onBank = isBank(balance) ? lines.filter(isOnBank(book, balance)) : [];
    if (onBank.length > 0) return sumOn(onBank, "D");
    const ofStock = !hasJournal && balance.path[0] === "stock" ? book.stock?.openingValue : undefined;
    return penceOf(ofStock ?? valueAt(book.openingBalances, balance.path));
  };
  return balances.map((balance) => ({
    path: balance.path,
    side: balance.side,
    isCapital: CAPITAL_FIELDS.includes(balance.path[0]),
    amount: penceNow(balance) / 100,
  }));
}

/**
 * Set the opening balances that the person names, and leave the others as
 * they are. A balance of nil takes it off. A Company's balances are refused
 * when the debits and the credits of the whole set then differ, and the
 * refusal names the difference; a book whose set differed before takes the
 * change, and openingBalanceDifference() says what is still out. A Self Employed book takes its bank accounts
 * and its stock, a Basic Sole Trader book what customers owed and what was
 * owed to suppliers; neither has a balance sheet to hold them to. A Taxi
 * Driver book has no opening balances.
 * @param {Object} book - parsed book.toml
 * @param {Array} lines - the book's current lines.jsonl entries
 * @param {{balances: Object, reason: string}} params - balances by their
 *   names in the book's openingBalances table, in pounds, each positive on
 *   the side it normally stands: {"longTermDebtors": 500, "bankAccounts":
 *   {"savings-account": 2000}, "retainedEarnings": 2500}
 * @returns {{book: Object, lines: Array}} the book and the lines with the balances set
 */
export function setOpeningBalances(book, lines, params) {
  const { balances: asked, reason } = params;
  if (typeof reason !== "string" || reason.trim() === "") throw new Error(`${EDIT} needs a reason for changing the opening balances`);
  const { chart, hasJournal, balances } = productBalances(book);
  const named = namedAmounts(book, balances, asked);
  refuseLockedBalances(book);

  const figures = hasJournal ? journalFigures(book, lines, balances, named) : named;
  const onAccounts = [...figures].filter(([balance, pence]) => balance.account && pence !== 0).map(([balance]) => balance.account);
  const changed = withDeclared({ ...book, openingBalances: withFigures(book.openingBalances, named) }, chart, onAccounts);
  if (Object.keys(changed.openingBalances).length === 0) delete changed.openingBalances;
  for (const [{ path }, pence] of named) {
    if (path[0] === "stock" && (book.stock || !hasJournal)) changed.stock = { ...book.stock, openingValue: pence / 100 };
  }

  let next = lines;
  for (const [balance, pence] of figures) {
    if (hasJournal) next = withBalance(next, isOnJournal(balance), balance.side, pence, () => journalLineOf(changed, next, balance));
    if (isBank(balance)) next = withBalance(next, isOnBank(changed, balance), "D", pence, () => bankLineOf(changed, next, balance));
  }
  if (hasJournal) refuseUnbalanced(book, lines, next);

  const bookCheck = validateBook(changed);
  if (!bookCheck.valid) throw new Error(`${EDIT} would leave the book invalid: ${bookCheck.errors.join("; ")}`);
  const lineCheck = validateLines(next, changed);
  if (!lineCheck.valid) throw new Error(`${EDIT} would leave the lines invalid: ${lineCheck.errors.join("; ")}`);
  return { book: changed, lines: next };
}

export const OPENING_BALANCE_EDITS = { setOpeningBalances };
