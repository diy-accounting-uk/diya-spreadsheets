// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// ended-trade-book.js — a 2026-27 Basic Sole Trader or Taxi Driver book that
// holds the assets of a sale case, with a final date of trading or without.

import { buildNewBook } from "../../lib/diya-gl-new-book.js";

const FIXED_ASSET_PURCHASES = "fixed-asset-purchases";

export function traderBook(product, assets, finalTradingDate) {
  const book = buildNewBook({ product, businessName: "Example Trader", yearEnd: "2027-04-05" });
  if (finalTradingDate) book.entityInformation["diya-gl:finalTradingDate"] = finalTradingDate;
  const lines = [
    {
      entryNumber: "S-1",
      sourceJournalID: "sales",
      postingDate: "2026-06-15",
      accountMainID: product === "bst" ? "sales-product-a" : "fares",
      amount: 20000,
      debitCreditCode: "C",
    },
  ];
  book.fixedAssets = assets.map(({ row, value, soldFor, share, special, van, land }, index) => {
    const assetID = `A-${index + 1}`;
    const bought = row.startsWith("bought");
    const vehicle = row.endsWith("Car") || van;
    // The Taxi Driver sheet has a commercial block and a cars block, and no row for tools.
    const commercial = product === "taxi" && !row.endsWith("Car") ? { class: "motorVehicles", van: true } : undefined;
    const kind = land ? { class: "landBuildings" } : van ? { van: true } : row.endsWith("Car") ? { car: true } : {};
    if (bought) {
      lines.push({
        "entryNumber": `P-${index + 1}`,
        "sourceJournalID": "purchases",
        "postingDate": "2026-06-01",
        "accountMainID": FIXED_ASSET_PURCHASES,
        "amount": value,
        "debitCreditCode": "D",
        "diya-gl:assetID": assetID,
      });
    }
    return {
      assetID,
      class: vehicle ? "motorVehicles" : "plantMachinery",
      description: `Asset ${index + 1}`,
      cost: bought ? value : 10000,
      acquiredDate: bought ? "2026-06-01" : "2024-06-01",
      ...(!bought && { taxWrittenDownValue: value }),
      ...kind,
      ...commercial,
      ...(special && { capitalAllowancePool: "special" }),
      ...(share && { privateUseProportion: share }),
      ...(soldFor !== undefined && { disposedDate: "2026-09-01", disposalProceeds: soldFor }),
    };
  });
  return { book, lines };
}
