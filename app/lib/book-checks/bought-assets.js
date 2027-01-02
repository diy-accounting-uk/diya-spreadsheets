// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// book-checks/bought-assets.js -- the warning on an asset bought in the year
// with no entry on the fixed asset register. The entry is what says that the
// asset is a car, which claims a writing down allowance a year (CAA 2001
// s.104AA and s.38B). A purchase with no entry goes on the equipment rows,
// which claim the annual investment allowance on the whole cost. The Self
// Employed, Company and Basic Sole Trader books run it; the Taxi Driver book
// has a warning of its own, because its purchases claim as cars.
//
// Pure functions only, so the page, the CLI and the MCP server run the same
// rules. A warning never blocks a save.

import { accountOfLongCode } from "../account-codes.js";
import { assetsNotSold, isSold, otherPairings, pairDisposalsWithAssets, pairsNotStated, pairsThatCanChange } from "../asset-disposals.js";
import { inEntryOrder } from "../calculators/entry-order.js";
import { ltdScheduleRows } from "../calculators/ltd.js";
import { seScheduleRegister } from "../calculators/se.js";
import { calculateFromDiyaGl } from "../diya-gl-calculator.js";
import { bookAssetOf, diyaGlToScenario } from "../diya-gl-loader.js";
import { entryOf } from "../entry-attribution.js";
import { takesOff } from "../line-direction.js";
import { assetPurchases } from "../register-in-step.js";
import { vatInSheetOf } from "../sheet-vat.js";

const PURCHASES_OF = {
  SelfEmployed: accountOfLongCode("se", "fixed-asset-purchases"),
  Company: accountOfLongCode("ltd", "fixed-asset-purchases"),
  BasicSoleTrader: accountOfLongCode("bst", "fixed-asset-purchases"),
};

const dayOf = (value) => (value instanceof Date ? value.toISOString() : String(value ?? "")).slice(0, 10);
const penceOf = (amount) => Math.round((Number(amount) || 0) * 100);

// Whether the register describes a purchase: an entry that its line names, or
// one with its date and cost. The kind of a car reaches the workbook through
// the name alone, so an entry for a car has to be named.
function describes(asset, line) {
  if (asset.assetID === line["diya-gl:assetID"]) return true;
  return !asset.car && dayOf(asset.acquiredDate) === line.postingDate && penceOf(asset.cost) === penceOf(line.amount);
}

function unregisteredPurchases({ book, lines }) {
  const account = PURCHASES_OF[book?.entityInformation?.["diya-gl:product"]];
  if (account === undefined) return [];
  const reversed = new Set(lines.map((line) => line["diya-gl:reversesEntry"]).filter(Boolean));
  return lines
    .filter(
      (line) =>
        line.sourceJournalID === "purchases" &&
        String(line.accountMainID) === account &&
        !takesOff(line) &&
        !line["diya-gl:reversesEntry"] &&
        !reversed.has(line.entryNumber) &&
        !(book.fixedAssets || []).some((asset) => describes(asset, line)),
    )
    .sort((a, b) => (a.entryNumber < b.entryNumber ? -1 : a.entryNumber > b.entryNumber ? 1 : 0));
}

function boughtAssetWarning(ctx) {
  const offenders = unregisteredPurchases(ctx);
  const warn = offenders.length > 0;
  return {
    id: "book-bought-asset-register",
    tier: "warning",
    label: "Your records say what each asset you bought is",
    result: warn ? "warn" : "pass",
    actual: offenders.length,
    consequence: warn
      ? "Each asset here claims its whole cost this year, as equipment does. A car claims only part of its cost a year, so if one of these is a car, your tax is too low."
      : null,
    offenders: offenders.map((line) => ({
      entryNumber: line.entryNumber,
      postingDate: line.postingDate,
      accountMainID: line.accountMainID,
      detail: line.lineItemComment || line.detailComment || "",
      amount: line.amount,
    })),
    ...(warn && { helper: { id: "book-bought-asset-register", label: "Say what you bought", kind: "asset" } }),
  };
}

// The register's entries that are dated in the year with no purchase behind
// them: none names the entry, and none has its date and cost. An asset under
// a lease has no purchase.
function assetsWithoutPurchase(ctx) {
  const purchases = assetPurchases(ctx);
  const named = new Set(purchases.map((line) => line["diya-gl:assetID"]));
  const { periodCoveredStart, periodCoveredEnd } = ctx.book?.documentInfo ?? {};
  return (ctx.book?.fixedAssets || []).filter((asset) => {
    const day = dayOf(asset.acquiredDate);
    if (!day || day < dayOf(periodCoveredStart) || day > dayOf(periodCoveredEnd)) return false;
    if (asset.leaseID !== undefined || named.has(asset.assetID)) return false;
    return !purchases.some((line) => line.postingDate === day && penceOf(line.amount) === penceOf(asset.cost));
  });
}

function assetWithoutPurchaseWarning(ctx) {
  const offenders = assetsWithoutPurchase(ctx);
  const warn = offenders.length > 0;
  return {
    id: "book-asset-without-purchase",
    tier: "warning",
    label: "Your records have the purchase of each asset that is dated in the year",
    result: warn ? "warn" : "pass",
    actual: offenders.length,
    consequence: warn
      ? "Your records have no purchase for these assets, so they are in no figure: no depreciation and no capital allowance. Add the purchase of each one, or take it off the register."
      : null,
    offenders: offenders.map((asset) => ({
      entryNumber: asset.assetID,
      postingDate: dayOf(asset.acquiredDate),
      accountMainID: "",
      detail: asset.description || "",
      amount: asset.cost,
    })),
    ...(warn && { helper: { id: "book-asset-without-purchase", label: "Take these assets off", kind: "book" } }),
  };
}

const PRODUCTS_THAT_TAKE_VAT_BACK = { SelfEmployed: "se", Company: "ltd" };

// The purchases of a car, by its register entry, with VAT that the business
// takes back (VAT (Input Tax) Order 1992, article 7).
function carsWithVatTakenBack(ctx) {
  const product = PRODUCTS_THAT_TAKE_VAT_BACK[ctx.book?.entityInformation?.["diya-gl:product"]];
  const cars = new Set((ctx.book?.fixedAssets || []).filter((asset) => asset.car).map((asset) => asset.assetID));
  if (!product || cars.size === 0) return [];
  const vatIn = vatInSheetOf(ctx.book, product);
  return assetPurchases(ctx).filter((line) => cars.has(line["diya-gl:assetID"]) && penceOf(vatIn(line)) > 0);
}

function carVatWarning(ctx) {
  const offenders = carsWithVatTakenBack(ctx);
  const warn = offenders.length > 0;
  return {
    id: "book-car-vat-taken-back",
    tier: "warning",
    label: "Your records take back no VAT on a car",
    result: warn ? "warn" : "pass",
    actual: offenders.length,
    consequence: warn
      ? "You cannot usually take back the VAT on a car. You might be able to when you use the car only for the business and can show that nobody uses it privately, which includes travel between home and work. You might also be able to when it is mainly used as a taxi, for driving instruction or for self-drive hire. If none of these is so, change the line to a VAT code that takes no VAT back."
      : null,
    offenders: offenders.map((line) => ({
      entryNumber: line.entryNumber,
      postingDate: line.postingDate,
      accountMainID: line.accountMainID,
      detail: line.lineItemComment || line.detailComment || "",
      amount: line.amount,
    })),
    ...(warn && { helper: { id: "book-car-vat-taken-back", label: "Check the VAT code", kind: "focus", field: "vat-code" } }),
  };
}

const LAND = "land";

// The tax of each product's own accounts, and how much of a price a pool of it
// takes: a Company's takes no more than the asset cost (CAA 2001 s.62).
const TAX_OF_SALES = {
  SelfEmployed: {
    product: "se",
    taxIn: (results) => results["Income Tax"].E18,
    assetFacts: seAssetFacts,
    takenFrom: (price) => price,
  },
  Company: {
    product: "ltd",
    taxIn: (results) => results["PubP&L"].F50,
    assetFacts: ltdAssetFacts,
    takenFrom: (price, cost) => Math.min(price, cost),
  },
};

// Each asset with a row, with its cost, its pool and the price of its sale. An
// asset with private use or a life of its own is a pool by itself, and so is
// each one when the trade has ended. One bought in the year has claimed its
// investment allowance, so it stands apart from the pool's others.
function seAssetFacts(book, scenario, taxData) {
  const { register } = seScheduleRegister(scenario, taxData);
  return register.map(({ openingAsset, purchase, sale, row }, index) => {
    const asset = openingAsset ?? purchase;
    const isLand = asset.category === "land" || asset.asset_class === "land";
    const isAlone = asset.single_asset_pool === true || asset.private_use > 0 || scenario.final_trading_date !== undefined;
    const pool = isLand ? LAND : isAlone ? `alone ${index}` : `${asset.pool ?? "main"}${purchase ? " bought" : ""}`;
    return { asset, sale, price: row.V, cost: row.E, pool };
  });
}

function ltdAssetFacts(book, scenario, taxData) {
  const rows = ltdScheduleRows(book, taxData, scenario).filter((row) => row.openingAsset || !row.leaseID);
  const inOrder = [...rows.filter((row) => !row.acquiredInYear), ...rows.filter((row) => row.acquiredInYear)];
  const sales = inEntryOrder(Object.values(scenario.sales ?? {}).flat()).filter(
    ({ code, intangible_disposal: isIntangible }) => code === "fs" && !isIntangible,
  );
  const { assetOf } = pairDisposalsWithAssets(
    sales,
    inOrder.map((row) => row.openingAsset ?? row),
  );
  const saleOf = new Map([...assetOf].map(([sale, asset]) => [asset, sale]));
  return inOrder.map((row) => {
    const asset = row.openingAsset ?? row;
    const pool = row.assetClass === "land" ? LAND : `${row.specialRate ? "special" : "main"}${row.acquiredInYear ? " bought" : ""}`;
    return { asset, sale: saleOf.get(asset), price: row.disposalProceeds, cost: row.cost, pool };
  });
}

// What the sales take from each pool, as a text to compare two ways to pair
// them by: no two ways of one text have another tax. Land is in no pool, and
// its whole price is in its gain.
function takenFromPools(pairs, priceOf, factsOf, takenFrom) {
  const taken = {};
  for (const { disposal, asset } of pairs.filter(isSold)) {
    const { cost, pool } = factsOf.get(asset);
    const price = priceOf.get(disposal);
    taken[pool] = (taken[pool] ?? 0) + (pool === LAND ? price : takenFrom(price, cost));
  }
  return JSON.stringify(
    Object.entries(taken)
      .sort()
      .map(([pool, amount]) => [pool, penceOf(amount)]),
  );
}

// The lines with the asset of each pair named on its sale, and on the purchase of one bought in the year.
function linesNaming(lines, pairs) {
  const assetIDOf = new Map();
  for (const { disposal, asset } of pairs.filter(isSold)) {
    const boughtBy = asset.entryNumber ?? entryOf(asset);
    const named = lines.find((line) => boughtBy !== undefined && line.entryNumber === boughtBy)?.["diya-gl:assetID"];
    const assetID = bookAssetOf(asset)?.assetID ?? named ?? `bought by ${boughtBy}`;
    assetIDOf.set(entryOf(disposal), assetID);
    if (boughtBy !== undefined) assetIDOf.set(boughtBy, assetID);
  }
  return lines.map((line) => (assetIDOf.has(line.entryNumber) ? { ...line, "diya-gl:assetID": assetIDOf.get(line.entryNumber) } : line));
}

/**
 * The sales that say nothing of their asset and could each be of another one,
 * when another asset gives another tax; none when every asset gives the same.
 */
function salesPairedByChance({ book, lines }, taxData) {
  const rules = TAX_OF_SALES[book?.entityInformation?.["diya-gl:product"]];
  if (!rules || !taxData) return [];
  const account = accountOfLongCode(rules.product, "fixed-asset-sales");
  const unnamed = lines.filter(
    (line) => line.sourceJournalID === "sales" && String(line.accountMainID) === account && !line["diya-gl:assetID"],
  );
  if (unnamed.length === 0) return [];

  const facts = rules.assetFacts(book, diyaGlToScenario(book, lines, rules.product), taxData);
  const assetOf = new Map(facts.filter(({ sale }) => sale).map(({ sale, asset }) => [sale, asset]));
  const notSold = assetsNotSold(
    facts.map(({ asset }) => asset),
    assetOf,
  );
  const pairs = [...pairsNotStated(assetOf), ...notSold];
  const lineOf = new Map(lines.map((line, index) => [line.entryNumber, index]));
  const uncertain = pairsThatCanChange(pairs).sort(
    (a, b) =>
      dayOf(a.disposal.date).localeCompare(dayOf(b.disposal.date)) || lineOf.get(entryOf(a.disposal)) - lineOf.get(entryOf(b.disposal)),
  );
  if (uncertain.length === 0) return [];

  const priceOf = new Map(facts.map(({ sale, price }) => [sale, price]));
  const factsOf = new Map(facts.map((fact) => [fact.asset, fact]));
  const taxOf = (pairing) => {
    const named = linesNaming(lines, pairing);
    return penceOf(rules.taxIn(calculateFromDiyaGl(book, named, rules.product, taxData, diyaGlToScenario(book, named, rules.product))));
  };
  const tax = taxOf(pairs);
  const keyOf = (pairing) => takenFromPools(pairing, priceOf, factsOf, rules.takenFrom);
  for (const pairing of otherPairings(pairs, keyOf)) if (taxOf(pairing) !== tax) return uncertain;
  return [];
}

const nameOfAsset = (asset) => asset.description || asset.supplier || bookAssetOf(asset)?.assetID || entryOf(asset);

function assetSalePairsWarning(ctx, taxData) {
  const offenders = salesPairedByChance(ctx, taxData);
  const warn = offenders.length > 0;
  return {
    id: "book-asset-sale-pairs",
    tier: "warning",
    label: "Your records say which asset each sale sells, where it changes your tax",
    result: warn ? "warn" : "pass",
    actual: offenders.length,
    consequence: warn
      ? `These sales do not say which asset they sell, so each one, in order of date, is taken with the next asset that it can be: ${offenders
          .map(({ disposal, asset }) => `${entryOf(disposal)} with ${nameOfAsset(asset)}`)
          .join(", ")}. Another asset gives another tax. Name the asset on each sale, and that settles it.`
      : null,
    offenders: offenders.map(({ disposal, asset }) => {
      const line = ctx.lines.find(({ entryNumber }) => entryNumber === entryOf(disposal));
      return {
        entryNumber: line.entryNumber,
        postingDate: line.postingDate,
        accountMainID: line.accountMainID,
        detail: `Taken as the sale of ${nameOfAsset(asset)}`,
        amount: line.amount,
      };
    }),
  };
}

/**
 * What the person does when the vans bought in the year outnumber the
 * Schedule's van rows. A plant row cannot take the van instead: the Self
 * Employed row depreciates at the plant rate, and the Company row counts the
 * van as plant in the notes to the accounts.
 * @param {Object} book
 * @param {Array} offenders - the records with no row on the Schedule
 * @param {number} rowCount - the rows the Schedule has for vans bought in the year
 * @returns {string} the sentences to add, or "" when no offender is the purchase of a van
 */
export function vansPastTheirRowsAdvice(book, offenders, rowCount) {
  const vans = new Set((book?.fixedAssets || []).filter((asset) => asset.van).map((asset) => asset.assetID));
  if (!offenders.some((offender) => vans.has(offender["diya-gl:assetID"]))) return "";
  return (
    ` There are ${rowCount} rows for vans bought in the year. To fit more, put vans that you bought together on one purchase line, at their total cost. ` +
    "Then replace their entries on the fixed asset register with one entry at the same total. The depreciation and the capital allowances stay the same."
  );
}

export const BOUGHT_ASSET_WARNINGS = [boughtAssetWarning];
export const CAR_VAT_WARNINGS = [carVatWarning];
export const ASSET_SALE_WARNINGS = [assetSalePairsWarning];
export const REGISTER_WARNINGS = [assetWithoutPurchaseWarning];

export const REGISTER_BOOK_HELPERS = {
  "book-asset-without-purchase": {
    offenders: assetsWithoutPurchase,
    buildHelper: (_ctx, offenders) => ({
      title: "Take these assets off",
      summary: "This will take these assets off the fixed asset register. Nothing else moves.",
      changes: offenders.map((asset) => ({
        entryNumber: asset.assetID,
        what: "asset",
        was: `${asset.description || "Asset"} £${asset.cost.toFixed(2)}`,
        becomes: "",
      })),
    }),
    apply: (ctx, offenders) => ({ ...ctx.book, fixedAssets: ctx.book.fixedAssets.filter((asset) => !offenders.includes(asset)) }),
  },
};
