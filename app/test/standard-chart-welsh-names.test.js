// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// standard-chart-welsh-names.test.js — every account of the starting charts
// has a Welsh name, and no other account has one.

import { describe, it, expect } from "vitest";
import { accountClasses, STANDARD_CHART_WELSH_NAMES, standardChartWelshName } from "../lib/account-classes.js";
import { NEW_BOOK_CHARTS } from "../lib/diya-gl-new-book.js";

function chartAccountsWithoutWelshNames(charts, welshNames) {
  const missing = [];
  for (const [product, chart] of Object.entries(charts)) {
    for (const table of Object.values(chart)) {
      for (const account of Object.keys(table)) if (!welshNames[product]?.[account]) missing.push(`${product} ${account}`);
    }
  }
  return missing;
}

function welshNamesOutsideTheCharts(charts, welshNames) {
  const stray = [];
  for (const [product, names] of Object.entries(welshNames)) {
    const declared = new Set(Object.values(charts[product] || {}).flatMap((table) => Object.keys(table)));
    for (const account of Object.keys(names)) if (!declared.has(account)) stray.push(`${product} ${account}`);
  }
  return stray;
}

describe("the Welsh names of the starting charts", () => {
  it("name every account of every product's starting chart, and no other", () => {
    expect(chartAccountsWithoutWelshNames(NEW_BOOK_CHARTS, STANDARD_CHART_WELSH_NAMES)).toEqual([]);
    expect(welshNamesOutsideTheCharts(NEW_BOOK_CHARTS, STANDARD_CHART_WELSH_NAMES)).toEqual([]);
  });

  it("name exactly the account that loses its Welsh name, or the one added outside the chart", () => {
    const broken = structuredClone(STANDARD_CHART_WELSH_NAMES);
    delete broken.taxi["bank-charges"];
    broken.ltd["9999"] = "Cyfrif dieithr";
    expect(chartAccountsWithoutWelshNames(NEW_BOOK_CHARTS, broken)).toEqual(["taxi bank-charges"]);
    expect(welshNamesOutsideTheCharts(NEW_BOOK_CHARTS, broken)).toEqual(["ltd 9999"]);
  });

  it("are names of accounts the account classes know", () => {
    const unknown = Object.entries(STANDARD_CHART_WELSH_NAMES).flatMap(([product, names]) =>
      Object.keys(names)
        .filter((account) => !accountClasses(product).has(account))
        .map((account) => `${product} ${account}`),
    );
    expect(unknown).toEqual([]);
  });

  it("are read by product and account", () => {
    expect(standardChartWelshName("ltd", "insurance")).toBe("Yswiriant");
    expect(standardChartWelshName("ltd", "9999")).toBeUndefined();
    expect(() => standardChartWelshName("nope", "sales-product-a")).toThrow(/Unknown product/);
  });
});
