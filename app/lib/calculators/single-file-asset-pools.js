// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// single-file-asset-pools.js — what the Basic Sole Trader and Taxi Driver
// Fixed Assets sheets do with an asset sold in the year the trade ends. The two
// sheets give it the same formulas in different columns.

import { isLand } from "../scenario-loader.js";

// A pool under this is written off whole (CAA 2001 s.56A).
const SMALL_POOL_LIMIT = 1000;

/** Whether a scenario's asset carries a sale. The loader gives it one only in the year the trade ends. */
export const isSold = (asset) => asset.disposed !== undefined || (asset.proceeds || 0) > 0;

/**
 * A sold asset's balance in the year the trade ends (CAA 2001 s.55, s.65): the
 * value less the price is an allowance, the price above the value a charge, and
 * the row claims no writing down allowance and carries nothing forward. Land
 * has no allowance, so its sale gives none.
 * @param {Object} asset - a scenario's fixed asset
 * @param {number} value - the value brought forward, or the cost less the annual investment allowance
 * @returns {{allowance: number, charge: number}}
 */
export function saleBalance(asset, value) {
  if (isLand(asset)) return { allowance: 0, charge: 0 };
  const businessShare = 1 - (asset.private_use || 0);
  const proceeds = asset.proceeds || 0;
  return {
    allowance: Math.max(0, value - proceeds) * businessShare,
    charge: Math.max(0, proceeds - value) * businessShare,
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
  return { total: (main ? mainWrittenDown : 0) + (special ? specialWrittenDown : 0), main, special };
}
