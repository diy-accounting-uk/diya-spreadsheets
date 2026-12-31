// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// workbook-agreement.js — the few figures of a workbook's own accounts, as
// the workbook was saved with them, against the same figures worked out from
// its entries.
//
// The two part company for one of four causes: a figure typed over in the
// accounts, an entry the reader did not take, tax that a Company workbook adds
// to its bank interest, or a workbook that no spreadsheet program worked out
// since the last change. The last one says nothing of the accounts. It and the
// tax on the interest are told apart from the others only when a figure
// differs, because evaluating the formulas and links of a package takes longer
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

const isApart = ({ workbook, ours }) => workbook !== null && ours !== null && Math.abs(workbook - ours) > PENNY + FLOAT_GUARD;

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

// The tax that a Company workbook adds to the bank interest, with the answer
// that takes it away, or null when it adds none. A bank pays a company its
// interest with no tax taken off. explainsAll says whether the accounts agree
// once the workbook's own formulas run with that answer.
async function taxAddedToInterest(set, figures) {
  const saved = await savedCells(await set.zip(HUB_FILE));
  const [sheet, cell] = INTEREST_TAX;
  const added = numberOrNull(await saved(sheet, cell));
  const type = answerWithNoTax(String((await saved(INTEREST_SHEET, INTEREST_QUESTION)) ?? ""));
  if (!added || type === null) return null;
  const holdsX = String((await saved(INTEREST_SHEET, INTEREST_ANSWER)) ?? "").toUpperCase() === "X";
  if (holdsX === (type === "X")) return null;

  const answered = await applyCellWrites(await set.bytes(HUB_FILE), { [INTEREST_SHEET]: { [INTEREST_ANSWER]: type } });
  const then = await savedCells(await JSZip.loadAsync(answered));
  const left = await Promise.all(
    figures.map(async (figure) => ({ ...figure, workbook: numberOrNull(await then(figure.sheet, figure.cell)) })),
  );
  return {
    amount: Math.abs(added),
    file: HUB_FILE,
    sheet,
    cell,
    answer: { sheet: INTEREST_SHEET, cell: INTEREST_ANSWER, type },
    explainsAll: !left.some(isApart),
  };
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
 * @returns {Promise<{state: string, figures: Array<{name: string, workbook: number|null, ours: number|null, file: string, sheet: string, cell: string}>, reason?: string, interestTax?: {amount: number, file: string, sheet: string, cell: string, answer: {sheet: string, cell: string, type: string}, explainsAll: boolean}}>}
 *   state is one of AGREEMENT_STATES. workbook is null where the workbook holds no saved
 *   figure, and ours is null for a book that DIYA-GL cannot work out. reason says why
 *   a workbook is not compared. interestTax is the tax that a Company workbook adds to
 *   its bank interest, when that is a cause of the difference: answer.type is what a person
 *   types for the two to agree, empty for a cell to clear.
 */
export async function workbookAgreement(set, product, book, lines, { resources } = {}) {
  const file = LINK_ORDER[product] ? HUB_FILE : set.names()[0];
  const saved = await savedCells(await set.zip(file));
  const { results, linkCells, reason } = await workedOut(product, book, lines, resources);

  const figures = [];
  for (const [name, sheet, cell] of AGREEMENT_FIGURES[product]) {
    const workbook = numberOrNull(await saved(sheet, cell));
    figures.push({ name, workbook, ours: numberOrNull(results?.[sheet]?.[cell]), file, sheet, cell });
  }

  if (reason) return { state: AGREEMENT_STATES.notCompared, figures, reason };
  if (!figures.some(({ workbook, ours }) => workbook !== null && ours !== null)) {
    return { state: AGREEMENT_STATES.notCompared, figures, reason: "the workbook holds no saved figures" };
  }
  if (!figures.some(isApart)) return { state: AGREEMENT_STATES.agrees, figures };
  const behind = await isNotWorkedOut(set, product, file, LINK_ORDER[product] ? linkCells() : {});
  if (behind) return { state: AGREEMENT_STATES.notWorkedOut, figures };
  const interestTax = product === "ltd" ? await taxAddedToInterest(set, figures) : null;
  return { state: AGREEMENT_STATES.differs, figures, ...(interestTax && { interestTax }) };
}

/** The figures that differ by more than a penny, in a workbook that was worked out. */
export function differingFigures(agreement) {
  return agreement.state === AGREEMENT_STATES.differs ? agreement.figures.filter(isApart) : [];
}

const LOOK_FOR = "Look for an amount typed over a formula in the accounts, or a row that was left out.";

// Why the figures differ and what to do about it.
function causeInWords(interestTax) {
  if (!interestTax) return LOOK_FOR;
  const { amount, file, sheet, cell, answer, explainsAll } = interestTax;
  const place = `${answer.sheet}!${answer.cell}`;
  const [because, change] = answer.type ? [`is not marked ${answer.type}`, `type ${answer.type} in`] : ["is marked X", "clear"];
  return (
    `The workbook added ${inPounds(amount)} of tax to the bank interest, in ${sheet}!${cell} of ${file}, because ${place} ${because}. ` +
    `A bank pays a company its interest with no tax taken off, so ${change} ${place} and save the workbook. ` +
    (explainsAll ? "Then the two agree." : `That is not the whole difference. ${LOOK_FOR}`)
  );
}

/**
 * What an agreement says, in a few sentences for the owner of the workbook.
 * @param {Object} agreement - from workbookAgreement
 * @returns {string}
 */
export function agreementInWords(agreement) {
  const count = differingFigures(agreement).length;
  const apart = count === 1 ? "1 figure differs" : `${count} figures differ`;
  switch (agreement.state) {
    case AGREEMENT_STATES.agrees:
      return "The accounts in the workbook agree with the figures that DIYA-GL works out from its entries.";
    case AGREEMENT_STATES.differs:
      return (
        `${apart} between the accounts in the workbook and the figures that DIYA-GL works out from its entries. ` +
        `This book uses the figures worked out from the entries. ${causeInWords(agreement.interestTax)} The workbook is unchanged.`
      );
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
        `  ${figure.name}: workbook ${inPounds(figure.workbook)}, worked out ${inPounds(figure.ours)}` +
        `${apart.has(figure) ? " (differs)" : ""}, ${figure.file} ${figure.sheet}!${figure.cell}`,
    ),
  ];
}
