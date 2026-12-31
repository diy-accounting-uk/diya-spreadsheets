// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// any-year-package.js — today's Company package for one year end, and the same
// package as the one we gave out for any year end: tabs "Month 01" to
// "Month 12", four VAT tabs of each kind, and the year end typed once.

import { readFileSync, readdirSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import JSZip from "jszip";
import { applyCellWrites, toExcelSerial } from "../../lib/spreadsheet-runner.js";
import { monthTabOrder } from "../../lib/ltd-layout.js";

const PACKAGES = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "packages");
const VAT_TABS = {
  S02Y1: "Sales Q1-2",
  S03Y1: "Sales Q1-1",
  S04Y2: "Sales Q4+1",
  S05Y2: "Sales Q4+2",
  P02Y1: "Purc Q1-2",
  P03Y1: "Purc Q1-1",
  P04Y2: "Purc Q4+1",
  P05Y2: "Purc Q4+2",
};

export const serialOf = (iso) => toExcelSerial(...iso.split("-").map(Number));

const partsOf = (zip) => Object.keys(zip.files).filter((path) => /^xl\/(workbook|worksheets\/[^/]+|externalLinks\/[^/]+)\.xml$/.test(path));

/**
 * The files of today's Company package for a year end, with entries typed in.
 * @param {string} yearEnd - YYYY-MM-DD, a month end that has a package
 * @param {Object} writes - {file: {place of the month in the year, from 1: {cell: value}}}
 * @returns {Promise<Record<string, Buffer>>}
 */
export async function todaysPackage(yearEnd, writes = {}) {
  const directory = resolve(
    PACKAGES,
    readdirSync(PACKAGES).find((name) => name.startsWith(`GB Accounts Company ${yearEnd} `)),
  );
  const months = monthTabOrder(Number(yearEnd.slice(5, 7)));
  const files = {};
  for (const name of readdirSync(directory).filter((file) => file.endsWith(".xlsx"))) {
    const bytes = readFileSync(resolve(directory, name));
    const byTab = Object.entries(writes[name] ?? {}).map(([place, cells]) => [months[Number(place) - 1], cells]);
    files[name] =
      byTab.length === 0 ? bytes : Buffer.from(await applyCellWrites(bytes, Object.fromEntries(byTab), { refreshFormulaResults: false }));
  }
  return files;
}

/**
 * Today's files as the package for any year end holds them.
 * @param {Record<string, Buffer>} files
 * @param {string} yearEnd - the year end of files
 * @param {{typed?: string}} [options] - typed is the year end that stands on the sheet
 * @returns {Promise<Record<string, Buffer>>}
 */
export async function asAnyYearPackage(files, yearEnd, { typed = yearEnd } = {}) {
  const months = monthTabOrder(Number(yearEnd.slice(5, 7)));
  const numbered = (prefix) => Object.fromEntries(months.map((month, index) => [month, `${prefix}${String(index + 1).padStart(2, "0")}`]));
  const older = {};
  for (const [name, bytes] of Object.entries(files)) {
    if (name === "expensesform.xlsx") {
      older[name] = bytes;
      continue;
    }
    const zip = await JSZip.loadAsync(bytes);
    const tabs = { ...numbered(name === "Payslips.xlsx" ? "Month" : "Month "), ...VAT_TABS };
    const linked = { ...numbered("Month "), ...VAT_TABS };
    const quoted = (book, tab) => (/^Month\d/.test(tab) && !book ? `${tab}!` : `'${book ?? ""}${tab}'!`);
    for (const path of partsOf(zip)) {
      const xml = await zip.file(path).async("string");
      const namesHere = path.startsWith("xl/externalLinks/") ? linked : tabs;
      zip.file(
        path,
        xml
          .replace(/<sheet [^>]*\bname="[SP]06Y2"[^>]*\/>/g, "")
          .replace(/(<sheet\b[^>]*?\bname=|<sheetName val=)"([^"]*)"/g, (all, before, tab) => `${before}"${namesHere[tab] ?? tab}"`)
          .replace(/(\[\d+\])?\b([A-Za-z]\w+)!/g, (all, book, tab) => {
            const renamed = (book ? linked : tabs)[tab];
            return renamed ? quoted(book, renamed) : all;
          }),
      );
    }
    older[name] = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  }
  const hub = await JSZip.loadAsync(older["Financialaccounts.xlsx"]);
  const pathOf = async (sheet) => {
    const id = new RegExp(`name="${sheet}"[^>]*r:id="(\\w+)"`).exec(await hub.file("xl/workbook.xml").async("string"))[1];
    return `xl/${new RegExp(`Id="${id}"[^>]*Target="([^"]+)"`).exec(await hub.file("xl/_rels/workbook.xml.rels").async("string"))?.[1]}`;
  };
  const setCell = async (sheet, cellRef, content) => {
    const path = await pathOf(sheet);
    const xml = await hub.file(path).async("string");
    const cell = new RegExp(`<c r="${cellRef}"([^>]*?)(?:/>|>(?:(?!</c>)[\\s\\S])*</c>)`);
    if (!cell.test(xml)) throw new Error(`no cell ${cellRef} on ${sheet}`);
    hub.file(
      path,
      xml.replace(cell, (all, attributes) => `<c r="${cellRef}"${attributes.replace(/ t="\w+"/, "")}>${content}</c>`),
    );
  };
  const serial = typed === null ? "" : `<v>${serialOf(typed)}</v>`;
  await setCell("OpenAccounts", "M30", serial);
  await setCell("Admin", "F21", `<f>OpenAccounts!M30</f>${serial}`);
  older["Financialaccounts.xlsx"] = await hub.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  return older;
}

/** The files of a package in one zip, less the ones named. */
export async function zipOfPackage(files, { without = [] } = {}) {
  const zip = new JSZip();
  for (const [name, bytes] of Object.entries(files)) if (!without.includes(name)) zip.file(name, bytes);
  return zip.generateAsync({ type: "uint8array", compression: "STORE" });
}

/** Entries in the first, the sixth and the last month of a year, on the tabs of the month they are dated in. */
export function entriesOfYear(yearEnd) {
  const [year, month] = yearEnd.split("-").map(Number);
  const dayOf = (place, day) => serialOf(new Date(Date.UTC(year - 1, month + place - 1, day)).toISOString().slice(0, 10));
  const sale = (place, amount) => ({ A5: dayOf(place, 3), B5: "Example Buyer", C5: `S${place}`, E5: "a", F5: amount });
  const purchase = (place, amount) => ({ A5: dayOf(place, 4), B5: "Example Seller", C5: `P${place}`, E5: "o", F5: amount });
  return {
    "Sales.xlsx": { 1: sale(1, 1200), 6: sale(6, 600), 12: sale(12, 240) },
    "Purchases.xlsx": { 1: purchase(1, 120), 6: purchase(6, 60), 12: purchase(12, 24) },
    "Currentaccount.xlsx": {
      1: { A6: dayOf(1, 5), B6: "Example Buyer", E6: "DR", F6: 1200, S6: dayOf(1, 6), T6: "Example Seller", W6: "CR", X6: 120 },
      12: { A6: dayOf(12, 5), B6: "Example Buyer", E6: "DR", F6: 240 },
    },
  };
}
