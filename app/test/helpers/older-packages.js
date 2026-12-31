// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// older-packages.js — today's packages with what later templates added taken
// out again, and what they replaced put back, so a test holds a package of an
// older layout without an archived one in the repository.

import JSZip from "jszip";
import { buildSheetMap } from "../../lib/xlsx-parts.js";
import { MONTH_SHEETS } from "../../lib/scenario-loader.js";

const MONTH_TABS = Object.values(MONTH_SHEETS);

const cellPattern = (cellRef) => new RegExp(`<c r="${cellRef}"((?:\\s[^>]*?)?)(?:/>|>([\\s\\S]*?)</c>)`);

/** A sheet without one cell. */
export const withoutCell = (cellRef) => (xml) => xml.replace(cellPattern(cellRef), "");

/** A sheet without any cell of a column. */
export const withoutColumn = (column) => (xml) => xml.replace(new RegExp(cellPattern(`${column}\\d+`), "g"), "");

/** A sheet without any cell from a row down. */
export const withoutRowsFrom = (firstRow) => (xml) =>
  xml.replace(/<row r="(\d+)"[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g, (row, number) => (Number(number) >= firstRow ? "" : row));

/** A sheet with a cell's words, figure or formula replaced. */
export const withCell = (cellRef, content) => (xml) => {
  if (!cellPattern(cellRef).test(xml)) throw new Error(`no cell ${cellRef} to replace`);
  return xml.replace(cellPattern(cellRef), (cell, attributes) => {
    const kept = attributes.replace(/\st="[^"]*"/, "");
    if (content.text !== undefined) return `<c r="${cellRef}"${kept} t="inlineStr"><is><t>${content.text}</t></is></c>`;
    const formula = content.formula === undefined ? "" : `<f>${content.formula}</f>`;
    return `<c r="${cellRef}"${kept}>${formula}<v>${content.value ?? 0}</v></c>`;
  });
};

const inTurn =
  (...rewrites) =>
  (xml) =>
    rewrites.reduce((current, rewrite) => rewrite(current), xml);

/**
 * A workbook with some of its sheets rewritten, left out or renamed.
 * @param {Uint8Array} bytes
 * @param {{ sheets?: Object<string, Function>, without?: string[], renamed?: Object<string, string> }} change
 */
export async function rewrittenWorkbook(bytes, { sheets = {}, without = [], renamed = {} }) {
  const zip = await JSZip.loadAsync(bytes);
  const sheetMap = await buildSheetMap(zip);
  for (const [sheet, rewrite] of Object.entries(sheets)) {
    const path = sheetMap.get(sheet);
    if (!path) throw new Error(`no sheet ${sheet} to rewrite`);
    zip.file(path, rewrite(await zip.file(path).async("string")));
  }
  let workbookXml = await zip.file("xl/workbook.xml").async("string");
  const replaceSheet = (sheet, replacement) => {
    const element = new RegExp(`<sheet [^>]*name="${sheet}"[^>]*/>`);
    if (!element.test(workbookXml)) throw new Error(`no sheet ${sheet} in the workbook`);
    workbookXml = workbookXml.replace(element, replacement);
  };
  for (const sheet of without) replaceSheet(sheet, "");
  for (const [sheet, name] of Object.entries(renamed)) {
    replaceSheet(sheet, (element) => element.replace(`name="${sheet}"`, `name="${name}"`));
  }
  zip.file("xl/workbook.xml", workbookXml);
  return zip.generateAsync({ type: "uint8array" });
}

/**
 * A package zip with some of its workbooks changed.
 * @param {Uint8Array} zipBytes
 * @param {Object<string, Object>} changes - by workbook name, each as rewrittenWorkbook takes it; "*" names the one
 *   workbook of a single-file package
 */
export async function rewrittenPackage(zipBytes, changes) {
  const outer = await JSZip.loadAsync(zipBytes);
  const entries = Object.keys(outer.files).filter((path) => path.endsWith(".xlsx"));
  for (const [name, change] of Object.entries(changes)) {
    const entry = name === "*" ? entries[0] : entries.find((path) => path.split("/").pop() === name);
    if (!entry) throw new Error(`no workbook ${name} in the package`);
    outer.file(entry, await rewrittenWorkbook(await outer.file(entry).async("uint8array"), change));
  }
  return outer.generateAsync({ type: "uint8array" });
}

const onEveryMonthTab = (rewrite) => Object.fromEntries(MONTH_TABS.map((tab) => [tab, rewrite]));

/** What a Company package lacked, before each addition to its template. */
export const OLDER_COMPANY = {
  "Purchases.xlsx": { sheets: onEveryMonthTab(withoutColumn("AJ")) },
  "Vatreturns.xlsx": { without: ["S06Y2", "P06Y2"] },
  "Financialaccounts.xlsx": { without: ["Journals"] },
  "Fixedassets.xlsx": { without: ["Intangibles", "Leases", "Loans"] },
};

// The two allowance boxes as the older sheet worked them out from the Schedule.
export const OLDER_ALLOWANCE_FORMULAS = {
  D152: "SUM([1]Schedule!$R$38:$R$42)+SUM([1]Schedule!$R$91:$R$95)",
  O139: "IF(([1]Schedule!$R$1+[1]Schedule!$S$1)&lt;1000,[1]Schedule!$S$1,0)",
};

/** What a Self Employed package lacked, and the two boxes it worked out. */
export const OLDER_SELF_EMPLOYED = {
  "Purchases.xlsx": { sheets: onEveryMonthTab(withoutColumn("AC")) },
  "Vat.xlsx": { without: ["S06Y2", "P06Y2"] },
  "Fixedassets.xlsx": { sheets: { Schedule: withoutRowsFrom(113) } },
  "Financialaccounts.xlsx": {
    sheets: {
      "Income Tax": withoutCell("B12"),
      "SE Full": inTurn(
        withCell("D152", { formula: OLDER_ALLOWANCE_FORMULAS.D152, value: 1620 }),
        withCell("O139", { formula: OLDER_ALLOWANCE_FORMULAS.O139, value: 400 }),
      ),
    },
  },
};

// Each date of a sales tab as a formula over the one before it, its result
// kept: A counts on from the row above and B repeats A.
const withDatesAsFormulas = (xml) => {
  let dateAbove;
  return xml.replace(/<c r="([AB])(\d+)"((?:\s[^>]*?)?)><v>([^<]*)<\/v><\/c>/g, (cell, column, row, attributes, value) => {
    if (/t="s"/.test(attributes) || Number(row) < 5) return cell;
    const formula = column === "B" ? `A${row}` : dateAbove === undefined ? "Admin!$B$4" : `${dateAbove}+1`;
    if (column === "A") dateAbove = `A${row}`;
    return `<c r="${column}${row}"${attributes}><f>${formula}</f><v>${value}</v></c>`;
  });
};

/** The heading and the formula dates of a hand-made Taxi Driver workbook. */
export const OLDER_TAXI = {
  "*": {
    sheets: {
      "Fixed Assets": withCell("A46", { text: "Vehicles under £12,000 bought after" }),
      ...Object.fromEntries(MONTH_TABS.map((tab) => [`Sales${tab}`, withDatesAsFormulas])),
    },
  },
};
