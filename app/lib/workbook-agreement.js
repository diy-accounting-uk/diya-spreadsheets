// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// workbook-agreement.js — the few figures of a workbook's own accounts, as
// the workbook was saved with them, against the same figures worked out from
// its entries.
//
// The two part company for one of five causes: a figure typed over in the
// accounts, an entry the reader did not take, an amount that the workbook asks
// for and a book has no place for, tax that a Company workbook adds to its bank
// interest, or a workbook that no spreadsheet program worked out since the last
// change. The last one says nothing of the accounts. The last three are told apart from the others only when a
// figure differs, because evaluating the formulas and links of a package takes longer
// than the comparison.

import JSZip from "jszip";
import { Recalculation } from "./cached-values.js";
import { diyaGlToScenario } from "./diya-gl-loader.js";
import { calculateFromDiyaGl, calculateLinkCells } from "./diya-gl-calculator.js";
import { HUB_FILE, LINK_ORDER, classifyLinkCell, packageLinkCaches } from "./link-caches.js";
import { loadTaxDataForBook } from "./product-workbook.js";
import { applyCellWrites } from "./spreadsheet-runner.js";
import { buildSheetMap, loadSharedStrings, readCellValue } from "./xlsx-parts.js";

const PENNY = 0.01;
// Two amounts a penny apart are a little more or less than a penny apart as binary fractions.
const FLOAT_GUARD = 1e-6;

/** What a comparison can say. */
export const AGREEMENT_STATES = {
  agrees: "agrees",
  differs: "differs",
  notWorkedOut: "not-worked-out",
  notCompared: "not-compared",
};

const TRADER_TAX = "Income tax and National Insurance";

/** The figures compared, by product: the name, the sheet and the cell of the accounts workbook. */
export const AGREEMENT_FIGURES = {
  bst: [
    ["Turnover", "Profit & Loss Acc", "C4"],
    ["Cost of sales", "Profit & Loss Acc", "C6"],
    ["Other direct costs", "Profit & Loss Acc", "C7"],
    ["Expenses", "Profit & Loss Acc", "C22"],
    ["Profit before tax", "Profit & Loss Acc", "C24"],
    [TRADER_TAX, "Income Tax", "E18"],
  ],
  taxi: [
    ["Turnover", "Profit & Loss Acc", "B5"],
    ["Cost of sales", "Profit & Loss Acc", "B12"],
    ["Expenses", "Profit & Loss Acc", "B22"],
    ["Profit before tax", "Profit & Loss Acc", "B23"],
    [TRADER_TAX, "Draft Tax calculation", "E17"],
  ],
  se: [
    ["Turnover", "Profit & Loss Account", "B9"],
    ["Cost of sales", "Profit & Loss Account", "B17"],
    ["Expenses", "Profit & Loss Account", "B35"],
    ["Profit before tax", "Profit & Loss Account", "B39"],
    [TRADER_TAX, "Income Tax", "E18"],
  ],
  ltd: [
    ["Turnover", "PubP&L", "F9"],
    ["Cost of sales", "PubP&L", "F16"],
    ["Expenses", "PubP&L", "F44"],
    ["Profit before tax", "PubP&L", "F49"],
    ["Tax", "PubP&L", "F50"],
    ["Net assets", "PubBalSht", "F33"],
  ],
};

const numberOrNull = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);

// The cells of one workbook as it was saved. Each sheet is read once.
async function savedCells(zip) {
  const [sheets, sharedStrings] = [await buildSheetMap(zip), await loadSharedStrings(zip)];
  const xmlBySheet = new Map();
  return async (sheet, cell) => {
    if (!xmlBySheet.has(sheet)) {
      const file = sheets.has(sheet) ? zip.file(sheets.get(sheet)) : null;
      xmlBySheet.set(sheet, file ? await file.async("string") : "");
    }
    return readCellValue(xmlBySheet.get(sheet), cell, sharedStrings);
  };
}

const ERROR_VALUE = /^#(NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A)$/;

// A compared figure as the workbook was saved with it: an amount, an error, or neither.
async function savedFigure(saved, { sheet, cell }) {
  const value = await saved(sheet, cell);
  return { workbook: numberOrNull(value), ...(ERROR_VALUE.test(value) && { error: value }) };
}

const isApart = ({ workbook, ours }) => workbook !== null && ours !== null && Math.abs(workbook - ours) > PENNY + FLOAT_GUARD;

// A figure that shows an error does not agree, whatever the entries give.
const isAtOdds = (figure) => figure.error !== undefined || isApart(figure);

// The formula cells whose saved result is not what the workbook's own formulas
// give over its own cells, by sheet and cell.
async function resultsBehind(zip) {
  const { changed } = await new Recalculation(zip).run();
  const isBehind = ({ from, to }) => typeof from !== "number" || typeof to !== "number" || Math.abs(from - to) > PENNY + FLOAT_GUARD;
  return new Set(changed.filter(isBehind).map(({ sheet, cell }) => `${sheet}!${cell}`));
}

// Whether the saved figures are behind the workbook's own entries. In the
// accounts file, and in each file it reads, the formulas give another result
// than the one saved; or a file holds an older copy of a figure than the file
// that the figure comes from. A figure typed over is neither: it is no formula,
// and the formulas that read it were worked out with it.
async function isNotWorkedOut(set, product, accountsFile, linkCells) {
  const accountsBehind = await resultsBehind(await set.zip(accountsFile));
  if (AGREEMENT_FIGURES[product].some(([, sheet, cell]) => accountsBehind.has(`${sheet}!${cell}`))) return true;
  const order = LINK_ORDER[product];
  if (!order) return false;

  const files = order.slice(0, order.indexOf(HUB_FILE) + 1).filter((file) => set.has(file));
  const zips = new Map(await Promise.all(files.map(async (file) => [file, await set.zip(file)])));
  const sources = new Map([[HUB_FILE, { behind: accountsBehind, saved: await savedCells(zips.get(HUB_FILE)) }]]);
  for (const { targetFile, sheet, cell, readings } of (await packageLinkCaches(zips, files)).values()) {
    if (!set.has(targetFile)) continue;
    if (!sources.has(targetFile)) {
      const zip = await set.zip(targetFile);
      sources.set(targetFile, { behind: await resultsBehind(zip), saved: await savedCells(zip) });
    }
    const { behind, saved } = sources.get(targetFile);
    if (behind.has(`${sheet}!${cell}`)) return true;
    const engineValue = linkCells[targetFile === HUB_FILE ? sheet : `${targetFile}!${sheet}`]?.[cell];
    const leafValue = await saved(sheet, cell);
    if (typeof engineValue !== "number" || leafValue === null) continue;
    if (readings.some(({ value }) => classifyLinkCell({ hubCache: value, leafValue, engineValue }).stale)) return true;
  }
  return false;
}

// The figures worked out from the book, or why there are none. The comparison
// stands beside the read, so a book it cannot work out still opens.
async function workedOut(product, book, lines, resources) {
  let taxData;
  try {
    taxData = await loadTaxDataForBook(book, { resources });
  } catch {
    return { reason: "DIYA-GL could not load tax rates for its year" };
  }
  try {
    const scenario = diyaGlToScenario(book, lines, product);
    const expected = { ...scenario, ...scenario.expected };
    return {
      results: calculateFromDiyaGl(book, lines, product, taxData, expected),
      linkCells: () => calculateLinkCells(book, lines, product, taxData, expected),
    };
  } catch (cause) {
    return { reason: `DIYA-GL cannot work out its entries: ${cause.message}` };
  }
}

// Where a Company workbook asks how the bank paid its interest, and where it
// adds the tax that the answer says was taken off.
const INTEREST_SHEET = "OpenAccounts";
const INTEREST_QUESTION = "K8";
const INTEREST_ANSWER = "P8";
const INTEREST_TAX = ["TrialBalance", "EH58"];

// What a person types so that the workbook adds no tax. The question was put
// the other way round in older workbooks, so its text says what an X means.
function answerWithNoTax(question) {
  if (/received gross/i.test(question)) return "X";
  if (/received net of tax/i.test(question)) return "";
  return null;
}

// The amounts that a person types and that change the workbook's accounts, with
// no place for them in a book: the name, the sheet, the cell, and the cell and
// words of the label beside it. An older layout can have another cell there, so
// the label has to say the same.
const LOSSES = "losses brought forward";
const TRADER_ANSWERS = [
  [LOSSES, "Business Details", "D29", "C27", /losses brought forward/i],
  ["goods and services for your own use", "Business Details", "O29", "N27", /goods and services for your own use/i],
  ["other business income", "SE Short", "O38", "N35", /other business income/i],
];
const UNREAD_ANSWERS = {
  bst: TRADER_ANSWERS,
  taxi: TRADER_ANSWERS,
  se: [],
  ltd: [[LOSSES, "OpenAccounts", "Q5", "O5", /loss brought forward/i]],
};

// The tax that a Company workbook adds to the bank interest, with the answer
// that takes it away, or null when it adds none. A bank pays a company its
// interest with no tax taken off.
async function taxAddedToInterest(saved) {
  const [sheet, cell] = INTEREST_TAX;
  const added = numberOrNull(await saved(sheet, cell));
  const type = answerWithNoTax(String((await saved(INTEREST_SHEET, INTEREST_QUESTION)) ?? ""));
  if (!added || type === null) return null;
  const holdsX = String((await saved(INTEREST_SHEET, INTEREST_ANSWER)) ?? "").toUpperCase() === "X";
  if (holdsX === (type === "X")) return null;
  return { amount: Math.abs(added), file: HUB_FILE, sheet, cell, answer: { sheet: INTEREST_SHEET, cell: INTEREST_ANSWER, type } };
}

// The known causes of a difference that no typed-over formula and no row left
// out explains. explainsAll says whether the accounts agree once the workbook's
// own formulas run without them.
async function knownCauses(set, product, file, figures) {
  const bytes = await set.bytes(file);
  const saved = await savedCells(await set.zip(file));
  const figuresWith = async (writes) => {
    const then = await savedCells(await JSZip.loadAsync(await applyCellWrites(bytes, writes)));
    return Promise.all(figures.map(async ({ name, ours, sheet, cell }) => ({ name, ours, ...(await savedFigure(then, { sheet, cell })) })));
  };
  const moves = (after) => after.some(({ workbook }, index) => isApart({ workbook, ours: figures[index].workbook }));

  const without = {};
  const unread = [];
  for (const [name, sheet, cell, label, words] of UNREAD_ANSWERS[product]) {
    const amount = numberOrNull(await saved(sheet, cell));
    if (!amount || !words.test(String((await saved(sheet, label)) ?? ""))) continue;
    if (!moves(await figuresWith({ [sheet]: { [cell]: 0 } }))) continue;
    (without[sheet] ??= {})[cell] = 0;
    unread.push({ name, amount, file, sheet, cell });
  }
  const interestTax = product === "ltd" ? await taxAddedToInterest(saved) : null;
  if (interestTax) (without[INTEREST_SHEET] ??= {})[INTEREST_ANSWER] = interestTax.answer.type;
  if (!interestTax && unread.length === 0) return null;
  return { ...(interestTax && { interestTax }), unread, explainsAll: !(await figuresWith(without)).some(isAtOdds) };
}

/**
 * The accounts a workbook was saved with against the accounts worked out from
 * its entries.
 * @param {Object} set - the workbook set the book was read from
 * @param {"bst"|"taxi"|"se"|"ltd"} product
 * @param {Object} book
 * @param {Array} lines
 * @param {Object} [options]
 * @param {Object} [options.resources] - the loader of the tax year's data; a browser has to pass its own
 * @returns {Promise<{state: string, figures: Array<{name: string, workbook: number|null, error?: string, ours: number|null, file: string, sheet: string, cell: string}>, reason?: string, causes?: {interestTax?: Object, unread: Array<{name: string, amount: number, file: string, sheet: string, cell: string}>, explainsAll: boolean}}>}
 *   state is one of AGREEMENT_STATES. error is the error that the workbook shows in place of
 *   a figure, such as #VALUE!. workbook is null there, and where the workbook holds no saved
 *   figure, and ours is null for a book that DIYA-GL cannot work out. reason says why
 *   a workbook is not compared. causes holds the known causes of a difference:
 *   interestTax, the tax that a Company workbook adds to its bank interest, where
 *   answer.type is what a person types for the two to agree, empty for a cell to clear;
 *   and unread, the amounts typed in the workbook that a book has no place for.
 */
export async function workbookAgreement(set, product, book, lines, { resources } = {}) {
  const file = LINK_ORDER[product] ? HUB_FILE : set.names()[0];
  const saved = await savedCells(await set.zip(file));
  const { results, linkCells, reason } = await workedOut(product, book, lines, resources);

  const figures = [];
  for (const [name, sheet, cell] of AGREEMENT_FIGURES[product]) {
    const ours = numberOrNull(results?.[sheet]?.[cell]);
    figures.push({ name, ...(await savedFigure(saved, { sheet, cell })), ours, file, sheet, cell });
  }

  if (reason) return { state: AGREEMENT_STATES.notCompared, figures, reason };
  if (set.accountsReadOther) return { state: AGREEMENT_STATES.notCompared, figures, reason: otherCopyInWords(set.accountsReadOther[0]) };
  if (!figures.some(({ workbook, error, ours }) => (workbook !== null || error !== undefined) && ours !== null)) {
    return { state: AGREEMENT_STATES.notCompared, figures, reason: "the workbook holds no saved figures" };
  }
  if (!figures.some(isAtOdds)) return { state: AGREEMENT_STATES.agrees, figures };
  const behind = await isNotWorkedOut(set, product, file, LINK_ORDER[product] ? linkCells() : {});
  if (behind) return { state: AGREEMENT_STATES.notWorkedOut, figures };
  const causes = await knownCauses(set, product, file, figures);
  return { state: AGREEMENT_STATES.differs, figures, ...(causes && { causes }) };
}

// Accounts that were worked out with a copy that is not the one read, whole or for some months.
function otherCopyInWords({ file, isShared }) {
  const then = `open all the files together in your spreadsheet program, point each link of ${HUB_FILE} at ${file}, and save them`;
  return isShared
    ? `they read part of ${file} from another copy of it. Put the entries of both copies in ${file}, ${then}`
    : `they were worked out with another copy of ${file}. Keep one copy with the name ${file}, ${then}`;
}

/** The figures that differ by more than a penny, or show an error, in a workbook that was worked out. */
export function differingFigures(agreement) {
  return agreement.state === AGREEMENT_STATES.differs ? agreement.figures.filter(isAtOdds) : [];
}

const LOOK_FOR = "Look for an amount typed over a formula in the accounts, or a row that was left out.";

// Why the figures differ and what to do about it.
function causesInWords(causes) {
  if (!causes) return LOOK_FOR;
  const { interestTax, unread, explainsAll } = causes;
  const said = unread.map(
    ({ name, amount, sheet, cell }) =>
      `The workbook counts ${inPounds(amount)} of ${name}, in ${sheet}!${cell}, and this book has no place for it.`,
  );
  if (interestTax) said.push(interestInWords(interestTax));
  if (!explainsAll) said.push(`That is not the whole difference. ${LOOK_FOR}`);
  else if (interestTax && unread.length === 0) said.push("Then the two agree.");
  return said.join(" ");
}

function interestInWords({ amount, file, sheet, cell, answer }) {
  const place = `${answer.sheet}!${answer.cell}`;
  const [because, change] = answer.type ? [`is not marked ${answer.type}`, `type ${answer.type} in`] : ["is marked X", "clear"];
  return (
    `The workbook added ${inPounds(amount)} of tax to the bank interest, in ${sheet}!${cell} of ${file}, because ${place} ${because}. ` +
    `A bank pays a company its interest with no tax taken off, so ${change} ${place} and save the workbook.`
  );
}

const PROFIT = "Profit before tax";
const profitOrLoss = (amount) => `${amount < 0 ? "loss" : "profit"} of ${inPounds(Math.abs(amount))}`;

// What the figures that differ and the figures that show an error say.
function differenceInWords(agreement) {
  const errors = agreement.figures.filter(({ error }) => error !== undefined);
  const apart = agreement.figures.filter(isApart);
  const count = apart.length;
  const profit = apart.find(({ name }) => name === PROFIT);
  const said = [];
  if (profit) {
    said.push(`Your workbook shows a ${profitOrLoss(profit.workbook)}. We work it out as a ${profitOrLoss(profit.ours)}.`);
    if (count > 1) said.push(`${count - 1} other ${count === 2 ? "figure differs" : "figures differ"} too.`);
  } else if (count > 0) {
    said.push(
      `${count === 1 ? "1 figure differs" : `${count} figures differ`} between the accounts in the workbook and the figures that DIYA-GL works out from its entries.`,
    );
  }
  if (errors.length > 0) {
    const cells = errors.map(({ error, sheet, cell }) => `${sheet}!${cell} (${error})`);
    const listed = cells.length === 1 ? cells[0] : `${cells.slice(0, -1).join(", ")} and ${cells.at(-1)}`;
    said.push(`The workbook shows an error in ${listed}.`);
  }
  said.push("This book uses the figures worked out from the entries.");
  if (count > 0 || agreement.causes) said.push(causesInWords(agreement.causes));
  if (errors.length > 0) {
    said.push("For the error, look for words typed where an amount goes, or a row, a sheet or a file that was deleted.");
  }
  said.push("The workbook is unchanged.");
  return said.join(" ");
}

/**
 * What an agreement says, in a few sentences for the owner of the workbook.
 * @param {Object} agreement - from workbookAgreement
 * @returns {string}
 */
export function agreementInWords(agreement) {
  switch (agreement.state) {
    case AGREEMENT_STATES.agrees:
      return "The accounts in the workbook agree with the figures that DIYA-GL works out from its entries.";
    case AGREEMENT_STATES.differs:
      return differenceInWords(agreement);
    case AGREEMENT_STATES.notWorkedOut: {
      const isPackage = agreement.figures[0].file === HUB_FILE;
      return (
        "The accounts in the workbook were not compared, because the workbook was not worked out since the last change. " +
        `${isPackage ? "Open all the files together in your spreadsheet program, let it update the links, and save them" : "Open it in your spreadsheet program and save it"}, then read it again.`
      );
    }
    default:
      return `The accounts in the workbook were not compared, because ${agreement.reason}.`;
  }
}

const inPounds = (value) =>
  value === null
    ? "no figure"
    : `${value < 0 ? "-" : ""}£${Math.abs(value).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * An agreement as the lines a command prints: what it says, then each figure
 * with the workbook's value, the one worked out, and the cell. The saved
 * figures of a workbook that was not worked out are left out.
 * @param {Object} agreement - from workbookAgreement
 * @returns {string[]}
 */
export function agreementReport(agreement) {
  if (agreement.state === AGREEMENT_STATES.notWorkedOut) return [agreementInWords(agreement)];
  const apart = new Set(differingFigures(agreement));
  return [
    agreementInWords(agreement),
    ...agreement.figures.map(
      (figure) =>
        `  ${figure.name}: workbook ${figure.error ?? inPounds(figure.workbook)}, worked out ${inPounds(figure.ours)}` +
        `${figure.error ? " (error)" : apart.has(figure) ? " (differs)" : ""}, ${figure.file} ${figure.sheet}!${figure.cell}`,
    ),
  ];
}
