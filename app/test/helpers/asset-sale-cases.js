// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// asset-sale-cases.js — what a sole trader workbook claims in the year an asset
// is sold, in the 2026-27 workbook: 14% for the main pool, 6% for the special
// rate pool. Each case names its assets by their value before the year or
// their cost in it, and gives the boxes 25, 24 and 26 that the return shows
// and the allowance (boxes 24 and 25 together) and charge that the law gives.
//
// CAA 2001: s.55 (allowance or charge by pool), s.56 (rates), s.56A (a pool of
// £1,000 or less), s.65 (the final period), s.104D (special rate), s.206 and
// s.207 (private use in a pool of its own), s.61(2) (market value at the end).

const ended = true;
const held = (value, more = {}) => ({ row: "held", value, ...more });
const heldCar = (value, more = {}) => ({ row: "heldCar", value, ...more });
const bought = (value, more = {}) => ({ row: "bought", value, ...more });
const boughtCar = (value, more = {}) => ({ row: "boughtCar", value, ...more });
const boxes = (box25, box24, box26) => ({ box25, box24, box26 });
const law = (allowance, charge) => ({ allowance, charge });

export const SALE_CASES = [
  // The first asset's row, where given: writing down allowance, value carried, allowance on sale, charge on sale.
  { name: "£900 sold for £500", assets: [held(900, { soldFor: 500 })], shows: boxes(56, 344, 0), law: law(400, 0), row: [56, 344, "", ""] },
  {
    name: "£900 sold for £500, 20% private",
    assets: [held(900, { soldFor: 500, share: 0.2 })],
    shows: boxes(320, 0, 0),
    law: law(320, 0),
    row: [0, 0, 320, ""],
  },
  {
    name: "£900 sold for £1,200",
    assets: [held(900, { soldFor: 1200 })],
    shows: boxes(0, 0, 300),
    law: law(0, 300),
    row: [-42, -258, "", ""],
  },
  {
    name: "£900 sold for £1,200, 20% private",
    assets: [held(900, { soldFor: 1200, share: 0.2 })],
    shows: boxes(0, 0, 240),
    law: law(0, 240),
    row: [0, 0, "", 240],
  },
  {
    name: "£900 sold for £1,200, and £3,000 kept",
    assets: [held(900, { soldFor: 1200 }), held(3000)],
    shows: boxes(378, 0, 0),
    law: law(378, 0),
    row: [-42, -258, "", ""],
  },
  {
    name: "£900 sold for £500, and £3,000 kept",
    assets: [held(900, { soldFor: 500 }), held(3000)],
    shows: boxes(476, 0, 0),
    law: law(476, 0),
    row: [56, 344, "", ""],
  },
  { name: "£900 and no sale", assets: [held(900)], shows: boxes(126, 774, 0), law: law(900, 0), row: [126, 774, "", ""] },
  {
    name: "£900 sold for £500, and the trade ended",
    ended,
    assets: [held(900, { soldFor: 500 })],
    shows: boxes(400, 0, 0),
    law: law(400, 0),
    row: [0, 0, 400, ""],
  },
  { name: "£5,000 sold for £500", assets: [held(5000, { soldFor: 500 })], shows: boxes(630, 0, 0), law: law(630, 0) },
  {
    name: "£900 sold for £800, 20% private",
    assets: [held(900, { soldFor: 800, share: 0.2 })],
    shows: boxes(80, 0, 0),
    law: law(80, 0),
  },
  { name: "£900 scrapped for nothing", assets: [held(900, { soldFor: 0 })], shows: boxes(126, 774, 0), law: law(900, 0) },
  { name: "a value of nil sold for £500", assets: [held(0, { soldFor: 500 })], shows: boxes(0, 0, 500), law: law(0, 500) },
  {
    name: "£4,000 bought and sold for £3,000, and £900 kept",
    assets: [bought(4000, { soldFor: 3000 }), held(900)],
    shows: boxes(0, 0, 2100),
    law: law(0, 2100),
    box23: 4000,
  },
  {
    name: "£4,000 bought and sold for £3,000, and £5,000 kept",
    assets: [bought(4000, { soldFor: 3000 }), held(5000)],
    shows: boxes(280, 0, 0),
    law: law(280, 0),
    box23: 4000,
  },
  {
    name: "two sold, and the trade ended",
    ended,
    assets: [held(900, { soldFor: 500 }), held(3000, { soldFor: 2000 })],
    shows: boxes(1400, 0, 0),
    law: law(1400, 0),
  },
  {
    name: "£900 sold for £1,200, and the trade ended",
    ended,
    assets: [held(900, { soldFor: 1200 })],
    shows: boxes(0, 0, 300),
    law: law(0, 300),
  },
  {
    name: "£900 sold for £500, 20% private, and the trade ended",
    ended,
    assets: [held(900, { soldFor: 500, share: 0.2 })],
    shows: boxes(320, 0, 0),
    law: law(320, 0),
  },
  {
    name: "a special rate car of £5,000 sold for £2,000, and £3,000 kept in the main pool",
    assets: [heldCar(5000, { soldFor: 2000, special: true }), held(3000)],
    shows: boxes(600, 0, 0),
    law: law(600, 0),
  },
  {
    name: "a special rate car of £900 sold for £1,500, and £3,000 kept in the main pool",
    assets: [heldCar(900, { soldFor: 1500, special: true }), held(3000)],
    shows: boxes(420, 0, 600),
    law: law(420, 600),
  },
  {
    name: "a car bought for £8,000 and sold for £6,000",
    assets: [boughtCar(8000, { soldFor: 6000 })],
    shows: boxes(280, 0, 0),
    law: law(280, 0),
  },
  {
    name: "two sold, one above its value and one below",
    assets: [held(900, { soldFor: 2500 }), held(3000, { soldFor: 2400 })],
    shows: boxes(0, 0, 1000),
    law: law(0, 1000),
  },
  {
    name: "a special rate car of £900 sold for £500, and £3,000 kept in the main pool",
    assets: [heldCar(900, { soldFor: 500, special: true }), held(3000)],
    shows: boxes(444, 376, 0),
    law: law(820, 0),
  },
  {
    name: "two sold, one above its value and one below, and the trade ended",
    ended,
    assets: [held(900, { soldFor: 1200 }), held(3000, { soldFor: 2000 })],
    shows: boxes(1000, 0, 300),
    law: law(700, 0),
    differs: "each asset has its own balance, so boxes 25 and 26 are both £300 over; the profit is right",
  },
  {
    name: "£900 sold for £500, £3,000 kept with no market value entered, and the trade ended",
    ended,
    assets: [held(900, { soldFor: 500 }), held(3000)],
    shows: boxes(820, 0, 0),
    law: law(3400, 0),
    differs: "an asset kept needs its market value as the price when the trade ends",
  },
  {
    name: "no sale: an asset of each kind",
    assets: [
      held(3000),
      held(1000, { share: 0.2 }),
      heldCar(4000),
      heldCar(5000, { special: true }),
      bought(4700),
      boughtCar(2000, { special: true }),
    ],
    shows: boxes(1512, 0, 0),
    law: law(1512, 0),
    box23: 4700,
  },
  {
    name: "no sale, £400 and £200 with 25% private use, and the trade ended",
    ended,
    assets: [held(400), held(200, { share: 0.25 })],
    shows: boxes(77, 344, 0),
    law: law(550, 0),
    differs: "an asset kept needs its market value as the price when the trade ends",
  },
  { name: "no asset", assets: [], shows: boxes(0, 0, 0), law: law(0, 0) },
];

// Sales with no box to hold them to, for a comparison of a book with its workbook.
export const VAN_CASES = [
  {
    name: "a van bought for £6,000 and sold for £2,000 with 25% private use",
    assets: [bought(6000, { van: true, soldFor: 2000, share: 0.25 })],
  },
  { name: "a van held at £3,000 and sold for £1,000", assets: [heldCar(3000, { van: true, soldFor: 1000 })] },
  { name: "a van held at £3,000 and sold for £4,500", assets: [heldCar(3000, { van: true, soldFor: 4500 })] },
];
export const LAND_CASE = { name: "land sold", assets: [held(5000, { land: true, soldFor: 7000 }), held(900)] };

// The cells of a workbook that hold a case. The layout names its columns and
// the rows an asset of each kind can go on, first row first.
export function saleCaseWrites({ assets, ended: tradeEnded }, layout, { heldSince, boughtOn, soldOn, tradeEndedOn }) {
  const { columns, rows } = layout;
  const free = structuredClone(rows);
  const cells = {};
  for (const { row: kind, value, soldFor, share, special } of assets) {
    const row = free[kind].shift();
    const inYear = kind.startsWith("bought");
    cells[`${columns.date}${row}`] = inYear ? boughtOn : heldSince;
    cells[`${columns.cost}${row}`] = inYear ? value : 10000;
    if (!inYear) cells[`${columns.valueBefore}${row}`] = value;
    if (share) cells[`${columns.share}${row}`] = share;
    if (special) cells[`${columns.pool}${row}`] = "S";
    if (soldFor !== undefined) {
      cells[`${columns.soldOn}${row}`] = soldOn;
      cells[`${columns.soldFor}${row}`] = soldFor;
    }
  }
  return { "Fixed Assets": cells, ...(tradeEnded ? { "Business Details": { N21: tradeEndedOn } } : {}) };
}

export const firstRowOf = ({ assets }, { rows }) => rows[assets[0].row][0];
