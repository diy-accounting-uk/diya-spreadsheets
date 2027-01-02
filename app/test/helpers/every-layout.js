// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// every-layout.js — an unchanged package of each layout in the list of
// supported versions, made from today's packages: what later templates added
// is taken out, and the names of the tabs and files are those of its year.

import JSZip from "jszip";
import { SUPPORTED_WORKBOOK_LAYOUTS } from "../../lib/workbook-layouts.js";
import { asAnyYearPackage, todaysPackage } from "./any-year-package.js";
import { OLDER_COMPANY, OLDER_SELF_EMPLOYED, OLDER_TAXI, rewrittenWorkbook, withCell } from "./older-packages.js";
import { linkedToCopy, readFromBoth } from "./second-copies.js";
import { exampleFiles } from "./typed-over-accounts.js";

const HUB = "Financialaccounts.xlsx";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const twoDigits = (year) => String(year % 100).padStart(2, "0");

const everyFile = async (files, change) =>
  Object.fromEntries(await Promise.all(Object.entries(files).map(([name, bytes]) => change(name, bytes))));
const changed = (files, changes) =>
  everyFile(files, async (name, bytes) => [name, changes[name] ? await rewrittenWorkbook(bytes, changes[name]) : bytes]);

async function withTabs(bytes, rename) {
  const zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file("xl/workbook.xml").async("string");
  zip.file(
    "xl/workbook.xml",
    xml.replace(/(<sheet\b[^>]*?\bname=)"([^"]*)"/g, (all, before, tab) => `${before}"${rename(tab)}"`),
  );
  return zip.generateAsync({ type: "uint8array" });
}

// A tab that ends on a month, with the year of that month in a year to yearEnd after it.
function tabInYear(yearEnd) {
  const [lastYear, lastMonth] = yearEnd.split("-").map(Number);
  return (tab) => {
    const month = MONTHS.findIndex((name) => tab.endsWith(name));
    return month === -1 ? tab : `${tab}${twoDigits(month < lastMonth ? lastYear : lastYear - 1)}`;
  };
}

const withYears = (files, yearEnd) => everyFile(files, async (name, bytes) => [name, await withTabs(bytes, tabInYear(yearEnd))]);

/**
 * A Company package with the year in each tab name. Its payroll is in a file
 * for each tax year that the company's year has months of.
 * @param {string} yearEnd - YYYY-MM-DD, a month end
 * @returns {Promise<Record<string, Uint8Array>>}
 */
export async function companyWithYears(yearEnd) {
  const [year, month] = yearEnd.split("-").map(Number);
  const today = await todaysPackage(new Date(Date.UTC(2026, month, 0)).toISOString().slice(0, 10));
  const { "Payslips.xlsx": payslips, ...files } = await withYears(today, yearEnd);
  const payrollTo = (taxYear) => `Payrollyearto0504${twoDigits(taxYear)}.xlsx`;
  const taxYear = month > 3 ? year + 1 : year;
  const inTaxYear = (endYear) => withTabs(today["Payslips.xlsx"], tabInYear(`${endYear}-03-31`));
  files[payrollTo(taxYear)] = month === 3 ? payslips : await inTaxYear(taxYear);
  files[HUB] = await linkedToCopy(files[HUB], "Payslips.xlsx", payrollTo(taxYear));
  if (month === 3) return files;
  files[payrollTo(taxYear - 1)] = await inTaxYear(taxYear - 1);
  files[HUB] = await readFromBoth(files[HUB], payrollTo(taxYear), payrollTo(taxYear - 1), ["Mar"]);
  return files;
}

const selfEmployedTo = async (date) => everyFile(exampleFiles("se"), async (name, bytes) => [name.replace(".xlsx", `${date}.xlsx`), bytes]);
const single = async (product, change) =>
  everyFile(exampleFiles(product), async (name, bytes) => [name, await rewrittenWorkbook(bytes, change)]);
const without = (changes, ...names) => Object.fromEntries(Object.entries(changes).filter(([name]) => !names.includes(name)));

const PACKAGES = {
  "company-2026-12": () => todaysPackage("2026-04-30"),
  "company-2026-09": async () => changed(await todaysPackage("2026-04-30"), { [HUB]: OLDER_COMPANY[HUB] }),
  "company-2026-08": async () => changed(await todaysPackage("2026-04-30"), without(OLDER_COMPANY, "Vatreturns.xlsx")),
  "company-2025": async () => changed(await todaysPackage("2026-04-30"), OLDER_COMPANY),
  "company-any": async () => asAnyYearPackage(await todaysPackage("2026-04-30"), "2026-04-30"),
  "company-years": () => companyWithYears("2024-03-31"),
  "company-2009": () => companyWithYears("2009-03-31"),
  "se-2026-09": async () => exampleFiles("se"),
  "se-2024": async () => changed(exampleFiles("se"), OLDER_SELF_EMPLOYED),
  "se-2026-08": async () => changed(exampleFiles("se"), without(OLDER_SELF_EMPLOYED, HUB)),
  "se-years": () => selfEmployedTo("050423"),
  "se-2008": () => selfEmployedTo("050411"),
  "bst-2024": async () => exampleFiles("bst"),
  "bst-years": () => everyFile(exampleFiles("bst"), async (name, bytes) => [name, await withTabs(bytes, tabInYear("2023-03-31"))]),
  "taxi-2026-12": async () => exampleFiles("taxi"),
  "taxi-2024": () => single("taxi", OLDER_TAXI["*"]),
  "taxi-2026-03": () => single("taxi", { sheets: { "Fixed Assets": withCell("A46", { text: "Vehicles under £12,000 bought after" }) } }),
  "taxi-years": () => everyFile(exampleFiles("taxi"), async (name, bytes) => [name, await withTabs(bytes, tabInYear("2023-03-31"))]),
};

/**
 * An unchanged package of a layout.
 * @param {string} layoutId - an id of the list
 * @returns {Promise<Record<string, Uint8Array>>} its workbooks by file name
 */
export function packageOfLayout(layoutId) {
  const make = PACKAGES[layoutId];
  if (!make)
    throw new Error(`no package is made here for the layout ${layoutId}: ${SUPPORTED_WORKBOOK_LAYOUTS.map(({ id }) => id).join(", ")}`);
  return make();
}
