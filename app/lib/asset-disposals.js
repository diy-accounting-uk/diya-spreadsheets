// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// Which asset an in-year disposal sells, for the Self Employed and Company
// Schedules, where a disposal's date and proceeds sit on the row of
// the asset it disposes of. The writer and the engine both pair through here,
// so the cells the writer fills and the figures the engine computes describe
// the same sale of the same asset.

import { bookAssetOf } from "./diya-gl-loader.js";
import { entryOf } from "./entry-attribution.js";

const day = (date) => (date instanceof Date ? date.toISOString().slice(0, 10) : String(date ?? "").slice(0, 10));

// The identifier an asset goes by: its own asset_id, which a purchase of the
// year that is sold in it carries, otherwise the book's fixedAssets entry an
// asset brought forward was read from.
function assetIdOf(opening) {
  return opening.asset_id ?? bookAssetOf(opening)?.assetID;
}

// The day the book's fixedAssets entry says the asset was sold, if it says.
function declaredDisposalDayOf(opening) {
  const disposed = opening.disposedDate ?? bookAssetOf(opening)?.disposedDate;
  return disposed ? day(disposed) : undefined;
}

/**
 * Pair each in-year disposal with the asset it sells.
 *
 * A disposal whose sale line names an asset (tx.asset_id) takes that asset.
 * One that names none takes an asset whose book entry declares a disposal on
 * the sale's own date. Any other takes an asset only when one alone can be it:
 * free, the business's own and not under a lease, and not bought after the
 * sale. It never takes one of no cost, which is what a pool still holds of
 * assets sold before: there is nothing there to sell.
 * Where as many sales as free assets are left, and each can be paired, every
 * asset is sold, so they pair in order: the sales by their dates, and the assets
 * by the day they were bought, those brought forward first and as seated.
 * A disposal naming an asset that has no row is left unpaired: putting it on
 * another asset's row would work that asset's balancing allowance out on the
 * wrong cost.
 *
 * @param {Object[]} disposals - the "fs" sale transactions, in book order
 * @param {Object[]} seated - the assets that have a Schedule row, each bought in the year with its date
 * @returns {{ assetOf: Map<Object, Object>, unpaired: Array<{ disposal: Object, reason: "unknownAsset"|"severalAssets"|"noRow" }> }}
 */
export function pairDisposalsWithAssets(disposals, seated) {
  const assetOf = new Map();
  const claimed = new Set();
  const unpaired = [];
  const claim = (disposal, asset) => {
    assetOf.set(disposal, asset);
    claimed.add(asset);
  };

  const unnamed = [];
  for (const disposal of disposals) {
    if (disposal.asset_id === undefined) {
      unnamed.push(disposal);
      continue;
    }
    const asset = seated.find((candidate) => !claimed.has(candidate) && assetIdOf(candidate) === disposal.asset_id);
    if (asset) claim(disposal, asset);
    else unpaired.push({ disposal, reason: "unknownAsset" });
  }

  const isFree = (candidate) => !claimed.has(candidate) && candidate.cost !== 0;
  const undated = [];
  for (const disposal of unnamed) {
    const asset = seated.find((candidate) => isFree(candidate) && declaredDisposalDayOf(candidate) === day(disposal.date));
    if (asset) claim(disposal, asset);
    else undated.push(disposal);
  }

  const isBoughtBy = (candidate, disposal) => !(candidate.date && day(candidate.date) > day(disposal.date));
  const isForSale = (candidate) => isFree(candidate) && candidate.lease_id === undefined;
  const canBe = (disposal) => seated.filter((candidate) => isForSale(candidate) && isBoughtBy(candidate, disposal));
  const left = () => undated.filter((disposal) => !assetOf.has(disposal));

  // An asset that one sale takes is no longer in doubt for the next.
  for (let isSettling = true; isSettling;) {
    isSettling = false;
    for (const disposal of left()) {
      const candidates = canBe(disposal);
      if (candidates.length !== 1) continue;
      claim(disposal, candidates[0]);
      isSettling = true;
    }
  }

  const sales = left().sort((a, b) => day(a.date).localeCompare(day(b.date)));
  const assets = seated.filter(isForSale).sort((a, b) => day(a.date).localeCompare(day(b.date)));
  if (sales.length === assets.length && sales.every((disposal, index) => isBoughtBy(assets[index], disposal))) {
    sales.forEach((disposal, index) => claim(disposal, assets[index]));
  }
  for (const disposal of left()) unpaired.push({ disposal, reason: canBe(disposal).length > 1 ? "severalAssets" : "noRow" });

  // Unpaired disposals keep the order the book gave them.
  unpaired.sort((a, b) => disposals.indexOf(a.disposal) - disposals.indexOf(b.disposal));
  return { assetOf, unpaired };
}

/**
 * The sale lines that are on no asset's row of a Self Employed or Company Schedule, for a check of the book to name.
 * @param {Object[]} saleLines
 * @param {Object[]} held - the register's assets brought forward that have a row
 * @param {Object[]} bought - the purchase lines that have a row
 * @returns {Object[]}
 */
export function saleLinesOfNoAsset(saleLines, held, bought) {
  const sales = saleLines.map((line) => ({ line, asset_id: line["diya-gl:assetID"], date: line.postingDate }));
  const seated = [
    ...held.map(({ assetID, cost, disposedDate, leaseID }) => ({ asset_id: assetID, cost, disposedDate, lease_id: leaseID })),
    ...bought.map((line) => ({ asset_id: line["diya-gl:assetID"], cost: line.amount, date: line.postingDate })),
  ];
  return pairDisposalsWithAssets(sales, seated).unpaired.map(({ disposal }) => disposal.line);
}

const WHY_ON_NO_ROW = {
  unknownAsset: ({ asset_id: assetID }) => `the sale names asset ${assetID}, which has no row on the Schedule`,
  severalAssets: () => "the sale names no asset, and more than one asset on the Schedule can be the one it sells",
  noRow: () => "the Schedule has no asset left for the sale",
};

/**
 * A sale that pairDisposalsWithAssets leaves unpaired, as a writer names what it leaves out.
 * @param {Object} disposal
 * @param {"unknownAsset"|"severalAssets"|"noRow"} reason
 */
export function skippedDisposal(disposal, reason) {
  const { date, code, amount } = disposal;
  return { kind: "assetDisposal", entryNumber: entryOf(disposal), date, code, amount, why: WHY_ON_NO_ROW[reason](disposal) };
}
