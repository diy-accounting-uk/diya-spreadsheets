// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// payroll-year.js — the payroll rules of one tax year, read from
// app/data/payroll-YYYY-YYYY.toml: the day a PAYE bill falls due, the share
// of statutory pay an employer recovers, the Statutory Sick Pay rule and the
// Employment Allowance. The writers and calculators that run synchronously
// read a year through payrollYear(). Under Node every year file is read when
// this module loads; in a browser the loader that fetches a book's tax data
// registers its payroll year beside it (loadPayrollYear).

import { parse as parseTOML } from "smol-toml";

const years = new Map();

/**
 * The data file a payroll year is kept in, without its extension.
 * @param {number} startYear - the calendar year the tax year opens in, on 6 April
 * @returns {string}
 */
export const payrollYearFileName = (startYear) => `payroll-${startYear}-${startYear + 1}`;

function startYearOf(payroll) {
  const start = payroll?.tax_year?.start;
  const day = start instanceof Date ? start : new Date(start);
  if (Number.isNaN(day.getTime())) throw new Error("A payroll year file names no tax_year.start");
  return day.getUTCFullYear();
}

/**
 * Hold a parsed payroll year so payrollYear() can give it back.
 * @param {Object} payroll - a parsed payroll-YYYY-YYYY.toml
 * @returns {Object} the same payroll year
 */
export function registerPayrollYear(payroll) {
  years.set(startYearOf(payroll), payroll);
  return payroll;
}

/**
 * Read one payroll year through a resource loader and hold it.
 * @param {number} startYear
 * @param {{readText: (path: string) => Promise<string>}} resources
 * @returns {Promise<Object>}
 */
export async function loadPayrollYear(startYear, resources) {
  if (years.has(startYear)) return years.get(startYear);
  return registerPayrollYear(parseTOML(await resources.readText(`data/${payrollYearFileName(startYear)}.toml`)));
}

/**
 * The payroll rules of the tax year that opens on 6 April of startYear.
 * @param {number} startYear
 * @returns {Object}
 */
export function payrollYear(startYear) {
  const payroll = years.get(startYear);
  if (!payroll) {
    throw new Error(
      `No payroll rules are held for ${startYear}-${startYear + 1}: app/data/${payrollYearFileName(startYear)}.toml was not loaded`,
    );
  }
  return payroll;
}

/**
 * The calendar year a package's payroll year opens in: the year its tax data
 * opens in, a Self Employed tax year on 6 April or a Company financial year on
 * 1 April, whose payroll runs on the tax year that opens five days later.
 * @param {Object} taxData - a parsed se-YYYY-YYYY.toml or ltd-YYYY.toml
 * @returns {number}
 */
export function payrollStartYearOf(taxData) {
  const start = (taxData?.tax_year || taxData?.financial_year)?.start;
  const day = start instanceof Date ? start : new Date(start);
  if (!start || Number.isNaN(day.getTime())) throw new Error("The tax data names no tax_year.start or financial_year.start");
  return day.getUTCFullYear();
}

/**
 * The share of the statutory pay paid in a month that the employer recovers
 * from HMRC: the Small Employers' Relief rate when the employer claims it,
 * otherwise the standard rate.
 * @param {number} startYear
 * @param {boolean} smallEmployersRelief
 * @returns {number}
 */
export function statutoryPayRecoveryRate(startYear, smallEmployersRelief) {
  const { statutory_pay: statutoryPay } = payrollYear(startYear);
  return smallEmployersRelief ? statutoryPay.recovery_small_employers : statutoryPay.recovery_standard;
}

// The percentage of statutory pay that an employer gets back, which HMRC gives
// for each tax year (https://www.gov.uk/recover-statutory-payments and
// https://www.gov.uk/guidance/rates-and-thresholds-for-employers-2025-to-2026).
// A page holds the payroll rules of a book's own year alone, and a book can
// run over two tax years with two rates.
const RECOVERED_PERCENT = 92;
export const SMALL_EMPLOYERS_RECOVERED_PERCENT = {
  "2020-21": 103,
  "2021-22": 103,
  "2022-23": 103,
  "2023-24": 103,
  "2024-25": 103,
  "2025-26": 108.5,
  "2026-27": 109,
  "2027-28": 109,
};

const toPence = (amount) => Math.round(amount * 100);

/**
 * What an employer gets back of the statutory pay paid, as an Employer Payment
 * Summary states it: the pay reclaimed, and under Small Employers' Relief the
 * compensation above the whole of it.
 * @param {number} paid - in pounds
 * @param {string} taxYear - such as 2025-26
 * @param {boolean} smallEmployersRelief
 * @returns {{reclaimed: number, compensation?: number}} in pounds
 */
export function statutoryPayReclaim(paid, taxYear, smallEmployersRelief) {
  if (!smallEmployersRelief) return { reclaimed: Math.round((toPence(paid) * RECOVERED_PERCENT) / 100) / 100 };
  const percent = SMALL_EMPLOYERS_RECOVERED_PERCENT[taxYear];
  if (percent === undefined) throw new Error(`No Small Employers' Relief rate is known for the tax year ${taxYear}`);
  return { reclaimed: toPence(paid) / 100, compensation: Math.round((toPence(paid) * (percent - 100)) / 100) / 100 };
}

/**
 * The calendar year the payroll year a day falls in opens in: a day before
 * 6 April belongs to the payroll year that opened the April before.
 * @param {Date} day
 * @returns {number}
 */
export function payrollStartYearOfDay(day) {
  const beforeSixthOfApril = day.getUTCMonth() < 3 || (day.getUTCMonth() === 3 && day.getUTCDate() < 6);
  return day.getUTCFullYear() - (beforeSixthOfApril ? 1 : 0);
}

// Under Node the year files sit beside the code, so every one is held from
// the start and nothing that runs synchronously has to load one first. The
// read is synchronous (process.getBuiltinModule) so this module stays free of
// top-level await, which the browser engine bundle cannot settle. The bundle
// defines DIYA_GL_BUNDLE and reads the files through its resource loader
// instead, wherever it runs.
if (typeof DIYA_GL_BUNDLE === "undefined" && typeof process !== "undefined" && typeof process.getBuiltinModule === "function") {
  const { readdirSync, readFileSync } = process.getBuiltinModule("node:fs");
  const { resolve, dirname } = process.getBuiltinModule("node:path");
  const { fileURLToPath } = process.getBuiltinModule("node:url");
  const dataDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "data");
  for (const name of readdirSync(dataDir)) {
    if (/^payroll-\d{4}-\d{4}\.toml$/.test(name)) registerPayrollYear(parseTOML(readFileSync(resolve(dataDir, name), "utf8")));
  }
}
