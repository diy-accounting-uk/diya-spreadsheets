// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// single-file-asset-pools.js — what the Basic Sole Trader and Taxi Driver
// Fixed Assets sheets do in a year with a sale. The two sheets give it the same
// formulas in different columns.

import { isLand } from "../scenario-loader.js";

// A pool under this is written off whole (CAA 2001 s.56A).
const SMALL_POOL_LIMIT = 1000;

/** Whether a scenario's asset carries a sale. */
export const isSold = (asset) => asset.disposed !== undefined || (asset.proceeds || 0) > 0;

/**
 * A sold asset's row. An asset with private use is a pool of its own, which
 * ends with the sale, and every pool ends with the trade (CAA 2001 s.65, s.206):
 * the value less the price is an allowance, and the price above the value a
 * charge. Any other sale takes its price off the pool that the asset shares
 * (s.55), so what the row leaves there can be below nil. Land is in no pool.
 * @param {Object} asset - a scenario's fixed asset
 * @param {number} value - the value brought forward, or the cost less the annual investment allowance
 * @param {number} rate - the writing down rate of the asset's pool
 * @param {boolean} tradeEnded
 * @returns {{writingDown: number, writtenDown: number, allowance: number, charge: number, shared: boolean}}
 */
export function soldAssetRow(asset, value, rate, tradeEnded) {
  const nothing = { writingDown: 0, writtenDown: 0, allowance: 0, charge: 0, shared: false };
  if (isLand(asset)) return nothing;
  const businessShare = 1 - (asset.private_use || 0);
  const left = value - (asset.proceeds || 0);
  if (businessShare === 1 && !tradeEnded) {
    return { ...nothing, writingDown: value > 0 ? left * rate : 0, writtenDown: left * (1 - rate), shared: true };
  }
  return { ...nothing, allowance: Math.max(0, left) * businessShare, charge: Math.max(0, -left) * businessShare };
}

/**
 * The two shared pools of a sheet whose proceeds column holds a price. A pool is
 * one sum (CAA 2001 s.55), so its allowance and its charge come from what all
 * its rows leave, which is the pool less its writing down allowance.
 * @param {{main: number, special: number}} writtenDown - what the rows of each pool leave
 * @param {{main: number, special: number}} rates
 * @returns {{writingDown: number, charge: number}}
 */
export function settlePools(writtenDown, rates) {
  const sum = (figure) => figure("main") + figure("special");
  return {
    writingDown: sum((pool) => (writtenDown[pool] > 0 ? (writtenDown[pool] * rates[pool]) / (1 - rates[pool]) : 0)),
    charge: sum((pool) => (writtenDown[pool] < 0 ? -writtenDown[pool] / (1 - rates[pool]) : 0)),
  };
}

/**
 * The small pools write-off, SE Short!D85, by rate pool. With no price in the
 * proceeds column the sheet tests the two pools together; with one, it tests
 * each pool alone, before the year's writing down allowance.
 * @param {Object} schedule
 * @param {number} schedule.proceeds - the proceeds column's total
 * @param {number} schedule.writtenDown - what the shared pools carry after the allowance
 * @param {number} schedule.allowance - what they claimed at the writing down rates
 * @param {number} schedule.specialWrittenDown - the special rate pool's part of writtenDown
 * @param {{main: number, special: number}} schedule.rates
 * @returns {{total: number, main: boolean, special: boolean}} the write-off, and whether it takes each pool
 */
export function smallPoolsWriteOff({ proceeds, writtenDown, allowance, specialWrittenDown, rates }) {
  if (proceeds === 0) {
    const small = writtenDown + allowance < SMALL_POOL_LIMIT;
    return { total: small ? writtenDown : 0, main: small, special: small };
  }
  const mainWrittenDown = writtenDown - specialWrittenDown;
  const main = mainWrittenDown < SMALL_POOL_LIMIT * (1 - rates.main);
  const special = specialWrittenDown < SMALL_POOL_LIMIT * (1 - rates.special);
  return { total: (main ? Math.max(0, mainWrittenDown) : 0) + (special ? Math.max(0, specialWrittenDown) : 0), main, special };
}

/**
 * What each shared pool takes into the next year, what it held before the
 * year's allowance, and how far below nil the sheet carries it.
 * @param {Object} schedule - smallPoolsWriteOff()'s argument
 * @param {{main: number, special: number}} balances - the values in each pool less the prices of the assets sold from it
 * @returns {{main: {leftIn: number, carriedForward: number, overdrawn: number}, special: {leftIn: number, carriedForward: number, overdrawn: number}}}
 */
export function poolsCarriedForward(schedule, balances) {
  const writeOff = smallPoolsWriteOff(schedule);
  const writtenDown = { main: schedule.writtenDown - schedule.specialWrittenDown, special: schedule.specialWrittenDown };
  const carried = (pool) => ({
    leftIn: balances[pool],
    carriedForward: writeOff[pool] ? 0 : Math.max(0, writtenDown[pool]),
    overdrawn: Math.max(0, -writtenDown[pool]),
  });
  return { main: carried("main"), special: carried("special") };
}

/**
 * The year's allowances worked pool by pool from the assets themselves, for the
 * checks of a sheet that holds a sale.
 * @param {Array<{asset: Object, value: number, rate: number, special: boolean, writesDown: boolean}>} holdings - every
 *   asset but land; writesDown is false on a row that claims the annual investment allowance alone
 * @param {{main: number, special: number}} rates
 * @param {boolean} tradeEnded
 * @returns {{writingDown: number, writtenDown: number, allowance: number, charge: number, smallPools: number}}
 */
export function poolsOfTheYear(holdings, rates, tradeEnded) {
  const totals = { writingDown: 0, writtenDown: 0, allowance: 0, charge: 0, smallPools: 0 };
  const balances = { main: 0, special: 0 };
  for (const { asset, value, rate, special, writesDown } of holdings) {
    const share = asset.private_use || 0;
    const price = asset.proceeds || 0;
    if (isSold(asset) && (share > 0 || tradeEnded)) {
      if (price < value) totals.allowance += (value - price) * (1 - share);
      else totals.charge += (price - value) * (1 - share);
    } else if (share > 0) {
      totals.writingDown += writesDown ? value * rate * (1 - share) : 0;
      totals.writtenDown += writesDown ? value * (1 - rate) : value;
    } else {
      balances[special ? "special" : "main"] += value - price;
    }
  }
  const priced = holdings.some(({ asset }) => asset.proceeds > 0);
  const together = balances.main + balances.special;
  for (const pool of ["main", "special"]) {
    const balance = balances[pool];
    const left = balance * (1 - rates[pool]);
    totals.writtenDown += left;
    if (balance < 0) totals.charge -= balance;
    else totals.writingDown += balance * rates[pool];
    if (balance > 0 && (priced ? balance : together) < SMALL_POOL_LIMIT) totals.smallPools += left;
  }
  return totals;
}

/**
 * Each asset's part of the writing down allowance and of the value carried
 * forward, in the order given, so that the rows of a list add up to the sheet's
 * totals. A pool that the sales overdrew claims nothing, on any of its rows.
 * @param {Array<{value: number, rate: number, special: boolean, writesDown: boolean, privateUse: number, sold: boolean, price: number}>} rows -
 *   every asset but land; value is after any annual investment allowance
 * @param {boolean} tradeEnded
 * @returns {Array<{wda: number, writtenDown: number}>}
 */
export function assetListRows(rows, tradeEnded) {
  const settles = ({ sold, privateUse }) => sold && (tradeEnded || privateUse > 0);
  const poolOf = ({ special }) => (special ? "special" : "main");
  const balances = { main: 0, special: 0 };
  for (const row of rows) if (!settles(row) && !(row.privateUse > 0)) balances[poolOf(row)] += row.value - row.price;
  return rows.map((row) => {
    if (settles(row)) return { wda: 0, writtenDown: 0 };
    if (!row.writesDown && !row.sold) return { wda: 0, writtenDown: row.value };
    const left = row.value - row.price;
    const allowance = left * row.rate;
    const overdrawn = !(row.privateUse > 0) && balances[poolOf(row)] < 0;
    return { wda: overdrawn ? 0 : allowance * (1 - row.privateUse), writtenDown: left - allowance };
  });
}
