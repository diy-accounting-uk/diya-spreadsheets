// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// layout-books.js — the made-up books that the layout fixtures hold. Each
// product has two: a small one, whose workbook each layout is a fixture of, and
// one with a row in each list of the package, so that the importer reads
// every cell that it can read.

import { readFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { parse as parseTOML } from "smol-toml";
import { buildNewBook } from "../../lib/diya-gl-new-book.js";

const DATA = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "data");
const ratesOf = (name) => parseTOML(readFileSync(resolve(DATA, `${name}.toml`), "utf8"));

/** The year that every layout fixture is for, by product. */
export const FIXTURE_YEAR_ENDS = { bst: "2026-04-05", taxi: "2026-04-05", se: "2026-04-05", ltd: "2026-03-31" };
const FIXTURE_RATES = { bst: "se-2025-2026", taxi: "se-2025-2026", se: "se-2025-2026", ltd: "ltd-2025" };

const NAMES = { bst: "Example Trader", taxi: "Example Driver", se: "Example Builder", ltd: "Example Company Ltd" };
const VAT_REGISTERED = new Set(["se", "ltd"]);

function newBook(product) {
  return buildNewBook(
    { product, businessName: NAMES[product], yearEnd: FIXTURE_YEAR_ENDS[product], vatRegistered: VAT_REGISTERED.has(product) },
    ratesOf(FIXTURE_RATES[product]),
  );
}

// Lines numbered in the order they are made, so a book is the same every time.
function lineMaker(product) {
  let count = 0;
  const vat = VAT_REGISTERED.has(product) ? { taxCode: "S", taxRate: 0.2 } : { taxCode: "OS", taxRate: 0 };
  const line = (sourceJournalID, postingDate, accountMainID, amount, more = {}) => {
    const number = String(++count).padStart(4, "0");
    return {
      entryNumber: `E-${number}`,
      sourceJournalID,
      postingDate,
      accountMainID,
      amount,
      documentType: "invoice",
      documentReference: `R-${number}`,
      detailComment: "Example Customer",
      lineItemComment: "Example goods",
      ...(sourceJournalID === "sales" || sourceJournalID === "purchases" ? vat : { taxCode: "OS", taxRate: 0 }),
      ...more,
    };
  };
  return {
    sale: (day, account, amount, more) => line("sales", day, account, amount, more),
    purchase: (day, account, amount, more) => line("purchases", day, account, amount, { detailComment: "Example Supplier", ...more }),
    miles: (day, account, miles, amount) =>
      line("purchases", day, account, amount, {
        documentType: "mileage-log",
        detailComment: "Mileage claim",
        measurableQuantity: miles,
        measurableUnitOfMeasure: "miles",
        taxCode: "OS",
        taxRate: 0,
      }),
    bank: (day, account, side, code, amount) =>
      line("bank", day, account, amount, {
        "documentType": "bank-statement",
        "debitCreditCode": side,
        "diya-gl:bankCode": code,
        "diya-gl:bankAccountID": account,
      }),
    pay: (day, account, employee, [gross, tax, employeeNI, employerNI]) =>
      line("payroll", day, account, gross, {
        "documentType": "payslip",
        "detailComment": employee.name,
        "diya-gl:employeeID": employee.employeeID,
        "diya-gl:grossPay": gross,
        "diya-gl:incomeTax": tax,
        "diya-gl:employeeNI": employeeNI,
        "diya-gl:employerNI": employerNI,
        "diya-gl:netPay": gross - tax - employeeNI,
      }),
  };
}

const EMPLOYEE = {
  employeeID: "EMP001",
  name: "Robin Example",
  grossPay: 1500,
  payFrequency: "monthly",
  taxCode: "1257L",
  niCategory: "A",
  startDate: new Date("2024-06-01"),
  isDirector: false,
};
const DIRECTOR = { ...EMPLOYEE, employeeID: "EMP002", name: "Sam Example", grossPay: 1000, isDirector: true };
const MIXER = {
  assetID: "FA-1",
  class: "plantMachinery",
  description: "Example mixer",
  cost: 1000,
  accumulatedDepreciation: 200,
  taxWrittenDownValue: 800,
};
const CAB = {
  assetID: "FA-1",
  class: "motorVehicles",
  description: "Example cab",
  cost: 9000,
  accumulatedDepreciation: 2000,
  taxWrittenDownValue: 7000,
};
const STOCK = { openingValue: 500, closingValue: 400 };

const small = {
  bst() {
    const { sale, purchase } = lineMaker("bst");
    const book = { ...newBook("bst"), stock: STOCK, fixedAssets: [MIXER] };
    return {
      book,
      lines: [
        sale("2025-04-10", "sales-product-a", 24000),
        purchase("2025-05-12", "general-admin", 300),
        purchase("2025-06-12", "stock-and-materials", 2000),
      ],
    };
  },
  taxi() {
    const { sale, purchase } = lineMaker("taxi");
    return {
      book: { ...newBook("taxi"), fixedAssets: [CAB] },
      lines: [sale("2025-04-10", "fares", 24000), purchase("2025-05-12", "general-admin", 300)],
    };
  },
  se() {
    const { sale, purchase, bank, pay } = lineMaker("se");
    return {
      book: { ...newBook("se"), stock: STOCK, employees: [EMPLOYEE], fixedAssets: [MIXER] },
      lines: [
        bank("2025-04-06", "current-account", "D", "BC", 2000),
        sale("2025-04-10", "sales-product-a", 36000),
        purchase("2025-05-12", "general-admin", 360),
        bank("2025-05-20", "current-account", "D", "DR", 36000),
        bank("2025-05-21", "current-account", "C", "CR", 360),
        pay("2025-06-28", "wages-and-salaries", EMPLOYEE, [1500, 90, 36, 20]),
      ],
    };
  },
  ltd() {
    const { sale, purchase, bank, pay } = lineMaker("ltd");
    const openingBalances = {
      stock: 500,
      shareCapital: 100,
      retainedEarnings: 3200,
      fixedAssetCost: { plantMachinery: 1000 },
      fixedAssetDepreciation: { plantMachinery: 200 },
      bankAccounts: { "current-account": 2000 },
    };
    return {
      book: { ...newBook("ltd"), stock: STOCK, employees: [EMPLOYEE], fixedAssets: [MIXER], openingBalances },
      lines: [
        bank("2025-04-01", "current-account", "D", "BC", 2000),
        sale("2025-04-10", "sales-product-a", 36000),
        purchase("2025-05-12", "telephone-postage-and-stationery", 360),
        bank("2025-05-20", "current-account", "D", "DR", 36000),
        bank("2025-05-21", "current-account", "C", "CR", 360),
        pay("2025-06-28", "casual-wages", EMPLOYEE, [1500, 90, 36, 20]),
      ],
    };
  },
};

/** The wages of July that a person typed over the formulas of the accounts workbook, by product. */
export const TYPED_WAGES = {
  se: { sheet: "Wagesinterface", cells: { C7: 1600, D7: 100, E7: 40, F7: 10, H7: 25 } },
  ltd: { sheet: "WagesInterface", cells: { C7: 1600, D7: 100, E7: 40, F7: 10, H7: 25 } },
};

const MONTH_STARTS = ["2025-04", "2025-05", "2025-06", "2025-07", "2025-08", "2025-09", "2025-10", "2025-11", "2025-12"].concat([
  "2026-01",
  "2026-02",
  "2026-03",
]);

const AGREEMENT = {
  agreementID: "HP-1",
  financeCompany: "Example Finance",
  supplier: "Example Supplier",
  amountFinanced: 1000,
  adminCharges: 50,
  totalInterest: 100,
  termMonths: 20,
  startDate: new Date("2025-06-01"),
};
const SOLD = { disposedDate: new Date("2025-11-15"), disposalProceeds: 600 };
const BOUGHT = { assetID: "FA-2", class: "plantMachinery", description: "Example saw", cost: 600, acquiredDate: new Date("2025-08-01") };
// The Schedule has an asset bought in the year on the row of its purchase, so a second row of its first block takes one
// that the business held before.
const HELD = { ...MIXER, assetID: "FA-2", description: "Example saw" };
const INVOICES = [
  { counterparty: "Example Customer", invoice: "OB-1", amount: 120, timing: "opening" },
  { counterparty: "Example Customer", invoice: "CB-1", amount: 240, timing: "closing" },
];

const COMPANY_REGISTERS = {
  directors: [
    { name: "Sam Example", role: "Director", shares: 100, appointed: new Date("2020-01-01") },
    { name: "Lee Example", role: "Secretary", shares: 0, appointed: new Date("2021-01-01"), resigned: new Date("2025-09-30") },
  ],
  members: [{ memberID: "MEM-1", name: "Sam Example", shares: 100, nominalValue: 1, acquiredDate: new Date("2020-01-01") }],
  charges: [
    {
      chargeDate: new Date("2023-09-01"),
      description: "Example charge",
      valuation: 1000,
      holder: "Example Bank",
      terms: "Example terms",
      boardMeetingDate: new Date("2023-08-25"),
    },
  ],
  dividends: [{ boardMeetingDate: new Date("2026-03-31"), amount: 500 }],
  hpAgreements: [AGREEMENT],
  intangibleAssets: [
    {
      assetID: "IA-1",
      description: "Example trademark",
      kind: "other",
      cost: 2400,
      accumulatedAmortisation: 300,
      acquiredDate: new Date("2024-04-01"),
      usefulLifeYears: 8,
    },
  ],
  leases: [
    {
      leaseID: "LS-1",
      description: "Example printer",
      assetClass: "computerTechnology",
      commencementDate: new Date("2025-04-10"),
      termMonths: 36,
      payment: 150,
      paymentFrequency: "quarterly",
      paymentTiming: "advance",
      discountRate: 0.08,
      classification: "finance",
    },
  ],
  loans: [
    {
      loanID: "LN-1",
      lender: "Example Bank",
      principal: 10000,
      arrangementFees: 300,
      startDate: new Date("2025-04-01"),
      termMonths: 24,
      annualRate: 0.06,
      repayment: "amortising",
      paymentFrequency: "monthly",
    },
  ],
};

const everyList = {
  bst() {
    const { sale, purchase, miles } = lineMaker("bst");
    const { book, lines } = small.bst();
    return {
      book: { ...book, fixedAssets: [{ ...MIXER, ...SOLD }, BOUGHT], debtors: INVOICES, creditors: INVOICES },
      lines: [
        ...lines,
        ...MONTH_STARTS.flatMap((month) => [
          sale(`${month}-14`, "sales-product-a", 100, { "paymentMethod": "cash", "diya-gl:cisDeduction": 10 }),
          purchase(`${month}-15`, "telephone-postage-and-stationery", 10, { paymentMethod: "cash" }),
          miles(`${month}-16`, "motor-expenses", 10, 4.5),
        ]),
      ].map((line, index) => ({ ...line, entryNumber: `E-${index + 1}` })),
    };
  },
  taxi() {
    const { sale, purchase, miles } = lineMaker("taxi");
    const { book, lines } = small.taxi();
    return {
      book: {
        ...book,
        fixedAssets: [
          { ...CAB, ...SOLD },
          { ...BOUGHT, class: "motorVehicles" },
        ],
      },
      lines: [
        ...lines,
        ...MONTH_STARTS.flatMap((month) => [
          sale(`${month}-14`, "fares", 100),
          purchase(`${month}-15`, "telephone-postage-and-stationery", 10),
          miles(`${month}-16`, "fuel", 10, 4.5),
        ]),
      ].map((line, index) => ({ ...line, entryNumber: `E-${index + 1}` })),
    };
  },
  se() {
    const { sale, purchase, miles, bank, pay } = lineMaker("se");
    const { book, lines } = small.se();
    return {
      book: {
        ...book,
        employees: [EMPLOYEE, { ...EMPLOYEE, employeeID: "EMP002", name: "Sam Example", leavingDate: new Date("2025-10-31") }],
        fixedAssets: [{ ...MIXER, ...SOLD }, HELD],
        debtors: INVOICES,
        creditors: INVOICES,
        hpAgreements: [AGREEMENT],
      },
      lines: [
        ...lines,
        bank("2025-04-06", "cash-account", "D", "BC", 50),
        ...MONTH_STARTS.flatMap((month) => [
          sale(`${month}-14`, "sales-product-a", 120, { "diya-gl:cisDeduction": 10 }),
          purchase(`${month}-15`, "telephone-postage-and-stationery", 12, { "diya-gl:cisDeduction": 1 }),
          miles(`${month}-16`, "motor-expenses", 10, 4.5),
          ...["current-account", "cash-account"].flatMap((account) => [
            bank(`${month}-17`, account, "D", "DR", 20),
            bank(`${month}-18`, account, "C", "CR", 10),
          ]),
          pay(`${month}-28`, "wages-and-salaries", EMPLOYEE, [1500, 90, 36, 20]),
        ]),
      ].map((line, index) => ({ ...line, entryNumber: `E-${index + 1}` })),
    };
  },
  ltd() {
    const { sale, purchase, bank, pay } = lineMaker("ltd");
    const { book, lines } = small.ltd();
    const accounts = ["current-account", "savings-account", "credit-card-account", "cash-account"];
    return {
      book: {
        ...book,
        ...COMPANY_REGISTERS,
        stock: { ...STOCK, closingSellingPrice: 350, materialsPercent: 0.03 },
        employees: [EMPLOYEE, DIRECTOR, { ...EMPLOYEE, employeeID: "EMP003", name: "Lee Example", leavingDate: new Date("2025-10-31") }],
        fixedAssets: [{ ...MIXER, ...SOLD }, BOUGHT],
        debtors: INVOICES,
        creditors: INVOICES,
      },
      lines: [
        ...lines,
        ...MONTH_STARTS.flatMap((month) => [
          sale(`${month}-14`, "sales-product-a", 120, { "diya-gl:cisDeduction": 10 }),
          purchase(`${month}-15`, "telephone-postage-and-stationery", 12, { "diya-gl:cisDeduction": 1 }),
          ...accounts.flatMap((account) => [bank(`${month}-17`, account, "D", "DR", 20), bank(`${month}-18`, account, "C", "CR", 10)]),
          pay(`${month}-28`, "casual-wages", EMPLOYEE, [1500, 90, 36, 20]),
          pay(`${month}-28`, "directors-wages", DIRECTOR, [1000, 0, 0, 5]),
        ]),
      ].map((line, index) => ({ ...line, entryNumber: `E-${index + 1}` })),
    };
  },
};

/** The small book of a product: a sale, a purchase, a bank line, a payslip, an asset and opening balances, as the product has them. */
export const smallBook = (product) => small[product]();

/** The book of a product with a row in each list that its package has. */
export const fullBook = (product) => everyList[product]();

/** A book of a product with no entries: its workbook has the words and the formulas of the template alone. */
export const blankBook = (product) => ({ book: newBook(product), lines: [] });
