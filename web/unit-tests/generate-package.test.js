// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/unit-tests/generate-package.test.js
//
// What the download page's Generate option takes from the register answer and how it words the cases.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createContext, runInContext } from "node:vm";
import { REGISTER_DIFFERENCE_CODES, REGISTER_ERROR_CODES } from "../../app/lib/diya-gl-register-book.js";
import { IXBRL_ERROR_CODES } from "../../app/lib/ixbrl-reader.js";
import { ACCOUNTS_DIFFERENCE_CODES } from "../../app/lib/ixbrl-summary-book.js";
import { OFFICER_ROLE_WORDS, registerDifferenceWords } from "../../app/lib/register-difference-words.js";
import { descendants, fakeDocument, siteTextFrom } from "./fake-document.js";
import { GENERATE_PACKAGE_WELSH } from "./generate-package-welsh.js";

const context = createContext({});
for (const file of ["company-register.js", "company-lookup.js", "generate-package.js"]) {
  runInContext(readFileSync(resolve(process.cwd(), "web/spreadsheets.diyaccounting.co.uk/public/lib", file), "utf8"), context);
}
const run = (expression) => JSON.parse(runInContext(`JSON.stringify(${expression})`, context));

describe("profileForBook", () => {
  it("copies the fields the book is built from and nothing else", () => {
    const profile = {
      companyNumber: "06846849",
      companyName: "EXAMPLE LIMITED",
      dateOfCreation: "2009-03-13",
      registeredOffice: { addressLine1: "1 Test Street", cityOrTown: "Testtown", postalCode: "TT1 2AB", country: "England", secret: "x" },
      accountsNextPeriodStart: "2025-04-01",
      accountsNextPeriodEnd: "2026-03-31",
      accountsLastPeriodEnd: "2025-03-31",
      dateOfBirth: "1970-01-01",
      nationality: "British",
    };
    const copied = run(`profileForBook(${JSON.stringify(profile)})`);
    expect(Object.keys(copied).sort()).toEqual([
      "accountsLastPeriodEnd",
      "accountsNextPeriodEnd",
      "accountsNextPeriodStart",
      "companyName",
      "companyNumber",
      "dateOfCreation",
      "registeredOffice",
    ]);
    expect(copied.registeredOffice).toEqual({ addressLine1: "1 Test Street", cityOrTown: "Testtown", postalCode: "TT1 2AB" });
    expect(JSON.stringify(copied)).not.toContain("1970");
    expect(JSON.stringify(copied)).not.toContain("British");
  });
});

describe("officersForBook", () => {
  it("copies each officer's name, role and appointment date and nothing else", () => {
    const officers = [
      {
        name: "CARTWRIGHT, Antony",
        officerRole: "director",
        appointedOn: "2009-03-13",
        dateOfBirth: { year: 1970, month: 1 },
        nationality: "British",
      },
    ];
    expect(run(`officersForBook(${JSON.stringify(officers)})`)).toEqual([
      { name: "CARTWRIGHT, Antony", officerRole: "director", appointedOn: "2009-03-13" },
    ]);
  });

  it("gives an empty list for an answer with no officers", () => {
    expect(run("officersForBook(undefined)")).toEqual([]);
  });
});

describe("isFirstAccounts", () => {
  it("is true when the last set starts on the date of creation", () => {
    expect(run('isFirstAccounts({ dateOfCreation: "2025-04-01", accountsLastPeriodStart: "2025-04-01" })')).toBe(true);
    expect(run('isFirstAccounts({ dateOfCreation: "2009-03-13", accountsLastPeriodStart: "2024-04-01" })')).toBe(false);
    expect(run('isFirstAccounts({ dateOfCreation: "2025-04-01" })')).toBe(false);
  });
});

describe("registerFailureMessage", () => {
  it("words each status the route answers", () => {
    expect(run("registerFailureMessage(404)")).toBe("Companies House has no company with that number.");
    expect(run("registerFailureMessage(413)")).toContain("too large for this page to read");
    expect(run("registerFailureMessage(429)")).toContain("Companies House is busy");
    expect(run("registerFailureMessage(502)")).toContain("not available now");
    expect(run("registerFailureMessage(0)")).toContain("not available now");
  });
});

describe("notTwelveMonthsMessage", () => {
  it("names the period and why it has no package", () => {
    const message = run('notTwelveMonthsMessage("2025-06-02", "2026-03-31")');
    expect(message).toContain("2 June 2025 to 31 March 2026");
    expect(message).toContain("twelve whole months");
  });
});

describe("downloadedMarkerUrl", () => {
  it("names the year end and the donation amount", () => {
    expect(run('downloadedMarkerUrl("2026-03-31", 0)')).toBe("/generate/downloaded.txt?ye=2026-03-31&d=0");
    expect(run('downloadedMarkerUrl("2026-03-31", "45")')).toBe("/generate/downloaded.txt?ye=2026-03-31&d=45");
    expect(run('downloadedMarkerUrl("2026-03-31", "custom")')).toBe("/generate/downloaded.txt?ye=2026-03-31&d=custom");
  });
});

describe("generatedDownloadEvent", () => {
  const item = { item_id: "Company", item_name: "Company filled in from Companies House", currency: "GBP" };

  it("carries the product as the item", () => {
    expect(run("generatedDownloadEvent(0)")).toEqual({ currency: "GBP", value: 0, items: [{ ...item, price: 0 }] });
  });

  it("carries the amount and the payment method of a Stripe donation", () => {
    const event = run('generatedDownloadEvent(20, "stripe")');
    expect(event.value).toBe(20);
    expect(event.payment_method).toBe("stripe");
    expect(event.items[0]).toEqual({ ...item, price: 20 });
  });
});

describe("GENERATE_SKIP_DONATION", () => {
  it("is false unless a page sets it, so the donation choice shows by default", () => {
    expect(run("GENERATE_SKIP_DONATION")).toBe(false);
  });
});

describe("the entry an amount saves for the return from Stripe or PayPal", () => {
  const company = { number: "06846849", name: "DIY ACCOUNTING LIMITED", yearEnd: "2027-03-31" };

  it("reads back the company, the year end and the amount it was saved with", () => {
    const saved = run(`pendingGenerateEntry(${JSON.stringify(company)}, "45")`);
    expect(run(`readPendingGenerate(${JSON.stringify(saved)})`)).toEqual({ ...company, donation: "45" });
    expect(run(`readPendingGenerate(pendingGenerateEntry(${JSON.stringify(company)}, "custom"))`).donation).toBe("custom");
  });

  it("reads as none when it is missing, not JSON or without a company and a year end", () => {
    expect(run("readPendingGenerate(null)")).toBeNull();
    expect(run('readPendingGenerate("{not json")')).toBeNull();
    expect(run(`readPendingGenerate(${JSON.stringify(JSON.stringify({ number: "06846849", name: "X" }))})`)).toBeNull();
    expect(run(`readPendingGenerate(${JSON.stringify(JSON.stringify({ name: "X", yearEnd: "2027-03-31" }))})`)).toBeNull();
  });

  it("names the package by the company and the year end as the page shows it", () => {
    expect(run(`generatedPackageWords(${JSON.stringify(company)})`)).toBe("DIY ACCOUNTING LIMITED 31 March 2027");
  });
});

describe("the download button of a built package", () => {
  async function downloadButtonText(skipDonation, siteText) {
    const document = fakeDocument();
    const page = createContext({
      document,
      siteText,
      Blob,
      URL: { createObjectURL: () => "blob:package", revokeObjectURL: () => {} },
      fetch: async () => ({ ok: true }),
    });
    for (const file of ["company-register.js", "company-lookup.js", "generate-package.js"]) {
      runInContext(readFileSync(resolve(process.cwd(), "web/spreadsheets.diyaccounting.co.uk/public/lib", file), "utf8"), page);
    }
    page.GENERATE_SKIP_DONATION = skipDonation;
    page.generatePackageFromRegister = async () => ({
      kind: "package",
      zip: new Uint8Array(),
      filename: "package.zip",
      yearEnd: "2027-03-31",
      book: {},
      filed: { status: "none" },
      differences: [],
    });
    const generate = runInContext("initGeneratePackage()", page);
    generate.choose({ companyNumber: "06846849", companyName: "EXAMPLE LIMITED" }, "2027-03-31");
    document.getElementById("company-generate-btn").click();
    const result = document.getElementById("company-generate-result");
    if (!skipDonation) {
      descendants(result)
        .find((element) => element.id === "company-generate-skip")
        .click();
    }
    await new Promise((done) => setImmediate(done));
    return descendants(result).find((element) => element.id === "company-generate-download").textContent;
  }

  it("is in English on a page with no siteText", async () => {
    expect(await downloadButtonText(true)).toBe("Download again");
    expect(await downloadButtonText(false)).toBe("Download EXAMPLE LIMITED 31 March 2027");
  });

  it("is in the reader's language", async () => {
    const welsh = siteTextFrom({
      "spreadsheets.generate.download-again": "Lawrlwytho eto",
      "spreadsheets.generate.download": "Lawrlwytho {package}",
      "spreadsheets.register.month-march": "Mawrth",
    });
    expect(await downloadButtonText(true, welsh)).toBe("Lawrlwytho eto");
    expect(await downloadButtonText(false, welsh)).toBe("Lawrlwytho EXAMPLE LIMITED 31 Mawrth 2027");
  });
});

describe("the Generate button of a chosen company", () => {
  function buttonText(skipDonation, siteText) {
    const document = fakeDocument();
    const page = createContext({ document, siteText, fetch: async () => ({ status: 200 }) });
    for (const file of ["company-register.js", "company-lookup.js", "generate-package.js"]) {
      runInContext(readFileSync(resolve(process.cwd(), "web/spreadsheets.diyaccounting.co.uk/public/lib", file), "utf8"), page);
    }
    page.GENERATE_SKIP_DONATION = skipDonation;
    runInContext("initGeneratePackage()", page).choose({ companyNumber: "06846849", companyName: "EXAMPLE LIMITED" }, "2027-03-31");
    return document.getElementById("company-generate-btn").textContent;
  }

  it("names the donation on a page with the donation step alone", () => {
    expect(buttonText(false)).toBe("Generate EXAMPLE LIMITED 31 March 2027 spreadsheets with optional donation");
    expect(buttonText(true)).toBe("Generate EXAMPLE LIMITED 31 March 2027 spreadsheets");
  });

  it("is in the reader's language on a page with no donation step", () => {
    const welsh = siteTextFrom({ "spreadsheets.generate.generate-company-no-donation": "Cynhyrchu {package}" });
    expect(buttonText(true, welsh)).toBe("Cynhyrchu EXAMPLE LIMITED 31 March 2027");
  });
});

describe("the prompt above the Generate button after a build that gives no package", () => {
  const REFUSED = [
    ["a refusal", () => Promise.reject({ message: "The reason." })],
    ["a period with no package", () => Promise.resolve({ kind: "no-package", message: "The reason.", companyNumber: "06846849" })],
  ];
  async function promptsAround(build, siteText) {
    const document = fakeDocument();
    const page = createContext({ document, siteText, fetch: async () => ({ status: 200 }) });
    for (const file of ["company-register.js", "company-lookup.js", "generate-package.js"]) {
      runInContext(readFileSync(resolve(process.cwd(), "web/spreadsheets.diyaccounting.co.uk/public/lib", file), "utf8"), page);
    }
    page.GENERATE_SKIP_DONATION = true;
    page.generatePackageFromRegister = build;
    const generate = runInContext("initGeneratePackage()", page);
    const prompt = document.getElementById("company-generate-prompt");
    const button = document.getElementById("company-generate-btn");
    generate.choose({ companyNumber: "06846849", companyName: "EXAMPLE LIMITED" }, "2027-03-31");
    const before = prompt.textContent;
    button.click();
    const during = prompt.textContent;
    await new Promise((done) => setImmediate(done));
    expect(document.getElementById("company-generate-status").textContent).toBe("The reason.");
    expect(button.classList.contains("hidden")).toBe(false);
    return { before, during, after: prompt.textContent };
  }

  it.each(REFUSED)("is the one from before the press for %s", async (_name, build) => {
    const { before, during, after } = await promptsAround(build);
    expect(before).toMatch(/^Generate a package for EXAMPLE LIMITED, year ended 31 March 2027,/);
    expect(during).toBe("Generating EXAMPLE LIMITED 31 March 2027 spreadsheets");
    expect(after).toBe(before);
  });

  it.each(REFUSED)("is in the reader's language for %s", async (_name, build) => {
    const siteText = siteTextFrom({
      "spreadsheets.generate.prompt": "Cynhyrchu pecyn ar gyfer {company}, blwyddyn hyd at {date}",
      "spreadsheets.generate.generating": "Yn cynhyrchu {package}",
      "spreadsheets.register.month-march": "Mawrth",
    });
    const { before, during, after } = await promptsAround(build, siteText);
    expect(before).toBe("Cynhyrchu pecyn ar gyfer EXAMPLE LIMITED, blwyddyn hyd at 31 Mawrth 2027");
    expect(during).toBe("Yn cynhyrchu EXAMPLE LIMITED 31 Mawrth 2027");
    expect(after).toBe(before);
  });

  it.each(REFUSED)("stays the next company's when %s comes after the reader chose it", async (_name, build) => {
    let finish;
    const late = () => new Promise((done) => (finish = done)).then(build);
    const document = fakeDocument();
    const page = createContext({ document, fetch: async () => ({ status: 200 }) });
    for (const file of ["company-register.js", "company-lookup.js", "generate-package.js"]) {
      runInContext(readFileSync(resolve(process.cwd(), "web/spreadsheets.diyaccounting.co.uk/public/lib", file), "utf8"), page);
    }
    page.GENERATE_SKIP_DONATION = true;
    page.generatePackageFromRegister = late;
    const generate = runInContext("initGeneratePackage()", page);
    generate.choose({ companyNumber: "06846849", companyName: "EXAMPLE LIMITED" }, "2027-03-31");
    document.getElementById("company-generate-btn").click();
    generate.choose({ companyNumber: "06846850", companyName: "EXAMPLE TWO LIMITED" }, "2027-06-30");
    finish();
    await new Promise((done) => setImmediate(done));
    expect(document.getElementById("company-generate-prompt").textContent).toContain("EXAMPLE TWO LIMITED, year ended 30 June 2027");
  });
});

// What the page says with the given siteText, or in English without one.
function inLanguage(siteText, say) {
  context.siteText = siteText;
  try {
    return say();
  } finally {
    delete context.siteText;
  }
}
const welsh = siteTextFrom(GENERATE_PACKAGE_WELSH);

// Each code with values, and both sentences. A code whose sentence turns on a value has an entry for each.
const DIFFERENCE_CASES = [
  [
    "capital",
    { filed: 100, stated: 1500.5 },
    "The filed accounts show £100 called up share capital and the statement of capital £1,500.50. The opening balance takes the filed figure; shares issued or bought back after the year end are a line in the new period.",
    /£100 o .* £1,500\.50\./,
  ],
  [
    "capital-currency",
    { currency: "EUR" },
    "The statement of capital is in EUR, not GBP, so the book carries no members.",
    /mewn EUR, nid GBP/,
  ],
  ["first-period", { issued: null }, "The company has filed no accounts, so the book starts empty.", /yn dechrau'n wag\.$/],
  [
    "first-period",
    { issued: 1000 },
    "The company has filed no accounts, so the book starts empty. The statement of capital gives £1,000 share capital issued; post it on the incorporation date.",
    /£1,000 o gyfalaf/,
  ],
  [
    "holding-left-out",
    { shareClass: "PREFERENCE", holder: "Sam Other", shares: "10", reason: "class", places: 17 },
    "The book leaves out a holding: PREFERENCE, Sam Other, 10 shares, in a class the book does not carry.",
    /PREFERENCE, Sam Other, 10 o gyfranddaliadau, mewn dosbarth/,
  ],
  [
    "holding-left-out",
    { shareClass: "ORDINARY", holder: "Jo Member", shares: "99.5", reason: "not-whole", places: 17 },
    "The book leaves out a holding: ORDINARY, Jo Member, 99.5 shares, not a whole number of shares.",
    /99\.5 o gyfranddaliadau, nad yw'n nifer cyfan/,
  ],
  [
    "holding-left-out",
    { shareClass: null, holder: null, shares: null, reason: "no-holder", places: 17 },
    "The book leaves out a holding: unnamed class, no holder named, no number of shares, with no holder.",
    /dosbarth heb enw, dim deiliad wedi'i enwi, dim nifer o gyfranddaliadau, heb ddeiliad/,
  ],
  [
    "holding-left-out",
    { shareClass: "ORDINARY", holder: "Jo Member", shares: "1", reason: "places", places: 17 },
    "The book leaves out a holding: ORDINARY, Jo Member, 1 share, past the 17 places of the register of members.",
    /y tu hwnt i 17 lle/,
  ],
  [
    "no-figures",
    { date: "2025-03-31" },
    "The register holds accounts to 31 March 2025, but no figures could be read from them. Type the opening balances from the filed accounts.",
    /hyd at 31 Mawrth 2025,/,
  ],
  [
    "no-members",
    { reason: "no-capital", hasPackage: true },
    "There is no statement of capital to give the value of each share, so the book lists no members. Add them to the register of members in the spreadsheet package.",
    /^Nid oes datganiad cyfalaf .* Ychwanegwch/,
  ],
  [
    "no-members",
    { reason: "no-capital", hasPackage: false },
    "There is no statement of capital to give the value of each share, so the book lists no members.",
    /^Nid oes datganiad cyfalaf .* aelodau\.$/,
  ],
  [
    "no-members",
    { reason: "not-looked-up", hasPackage: true },
    "The shareholders were not looked up, so the book lists no members. Add them to the register of members in the spreadsheet package.",
    /^Ni chwiliwyd .* Ychwanegwch/,
  ],
  [
    "no-members",
    { reason: "not-looked-up", hasPackage: false },
    "The shareholders were not looked up, so the book lists no members.",
    /^Ni chwiliwyd .* aelodau\.$/,
  ],
  [
    "officers-left-out",
    { officers: [{ name: "EXAMPLE PARTNERS LLP", role: "llp-member", reason: "role" }], places: 7 },
    "The book leaves out 1 officer: EXAMPLE PARTNERS LLP (member of a limited liability partnership) holds a role the book does not carry.",
    /yn gadael 1 swyddog allan: mae gan EXAMPLE PARTNERS LLP/,
  ],
  [
    "officers-left-out",
    {
      officers: [
        { name: "Ann (Nan) EXAMPLE", role: "", reason: "role" },
        { name: "EXAMPLE PARTNERS LLP", role: "llp-member", reason: "role" },
        { name: "Bob EXAMPLE", role: "director", reason: "places" },
      ],
      places: 7,
    },
    "The book leaves out 3 officers: Ann (Nan) EXAMPLE (no role) holds a role the book does not carry; EXAMPLE PARTNERS LLP (member of a limited liability partnership) holds a role the book does not carry; Bob EXAMPLE (director) is past the 7 places of the officers sheet.",
    /gadael 3 o swyddogion allan: mae gan Ann \(Nan\) EXAMPLE \(dim rôl\) .* \(aelod o bartneriaeth atebolrwydd cyfyngedig\) .* Bob EXAMPLE \(cyfarwyddwr\) y tu hwnt i 7 lle/,
  ],
  [
    "period",
    { start: "2026-03-10", end: "2027-03-31" },
    "The period runs 10 March 2026 to 31 March 2027, which is not twelve whole months. The book file is available; the spreadsheet package is not.",
    /o 10 Mawrth 2026 i 31 Mawrth 2027,/,
  ],
  [
    "periods-between",
    { end: "2027-03-31", nextEnd: "2026-03-31", from: "2025-04-01", to: "2026-03-31", accountsEnd: "2025-03-31" },
    "The book ends 31 March 2027, after the register's next period end 31 March 2026. The opening balances are those of the accounts to 31 March 2025, the last on the register, so what the company did from 1 April 2025 to 31 March 2026 is not in them. Correct them from the accounts of that time.",
    /hyd at 31 Mawrth 2025, .* o 1 Ebrill 2025 i 31 Mawrth 2026 ynddynt\./,
  ],
  [
    "periods-between",
    { end: "2027-03-31", nextEnd: "2026-03-31", from: "2025-04-01", to: "2026-03-31", accountsEnd: null },
    "The book ends 31 March 2027, after the register's next period end 31 March 2026. The register has no accounts from 1 April 2025 to 31 March 2026, so type the opening balances at 31 March 2026.",
    /gyfrifon o 1 Ebrill 2025 i 31 Mawrth 2026, .* ar 31 Mawrth 2026\./,
  ],
  [
    "share-classes",
    { count: 2, carried: "every-class" },
    "The company has 2 share classes and the book states one nominal value, so it holds the members of every class.",
    /yw 2 .* pob dosbarth\.$/,
  ],
  [
    "share-classes",
    { count: 3, carried: "largest-class" },
    "The company has 3 share classes and the book states one nominal value, so it holds the members of the class with the largest nominal value.",
    /yw 3 .* gwerth enwol mwyaf\.$/,
  ],
  [
    "shareholders-date",
    { date: "2026-01-20" },
    "The members are stated as at 20 January 2026; shares issued, bought back or transferred since are not in the book.",
    /ar 20 Ionawr 2026;/,
  ],
  [
    "shareholders-date",
    { date: null },
    "The members are stated as at a date the register does not give; shares issued, bought back or transferred since are not in the book.",
    /ar ddyddiad nad yw'r gofrestr yn ei roi;/,
  ],
  [
    "shareholdings-total",
    { shareClass: "ORDINARY", held: 90, stated: 100 },
    "The holdings of the ORDINARY shares add up to 90 and the statement of capital gives 100.",
    /ORDINARY yw 90 .* 100\.$/,
  ],
];

const REFUSAL_CASES = [
  [
    "accounts-of-other-company",
    { filedNumber: "01234567", companyNumber: "07654321" },
    "The filed accounts are for company 01234567, not 07654321.",
    /cwmni 01234567, nid 07654321\./,
  ],
  [
    "accounts-period-end",
    { filedEnd: "2025-03-31", start: "2025-05-01", expectedEnd: "2025-04-30" },
    "The filed accounts end 31 March 2025; the next period starts 1 May 2025, so they must end 30 April 2025.",
    /31 Mawrth 2025; .* 1 Mai 2025, .* 30 Ebrill 2025\./,
  ],
  ["company-name-missing", {}, "Companies House gives no name for this company.", /enw/],
  [
    "company-number-format",
    { companyNumber: "12345" },
    "The company number 12345 is not eight digits or two letters and six digits.",
    /rhif y cwmni 12345 /,
  ],
  ["company-number-missing", {}, "Companies House gives no number for this company.", /rhif/],
  [
    "period-end-before-register",
    { periodEnd: "2025-12-31", nextEnd: "2026-03-31" },
    "The period end 31 December 2025 is before the register's next period end 31 March 2026.",
    /31 Rhagfyr 2025, .* 31 Mawrth 2026\./,
  ],
  ["period-end-format", { periodEnd: "31/03/26" }, "The period end 31/03/26 is not a date.", /31\/03\/26, yn ddyddiad/],
  ["period-end-missing", {}, "The register gives no end for the next accounting period.", /diwedd/],
  [
    "period-reversed",
    { start: "2026-04-01", end: "2026-03-31" },
    "The period starts 1 April 2026, after its end 31 March 2026.",
    /1 Ebrill 2026, .* 31 Mawrth 2026\./,
  ],
  ["period-start-missing", {}, "The register gives no start for the next accounting period.", /dechrau/],
  ["profile-missing", {}, "Companies House gives no details of this company.", /manylion|fanylion/],
  [
    "tax-rates-not-loaded",
    { end: "2027-03-31" },
    "The tax rates for the year ended 31 March 2027 did not load. Check your connection, then try again.",
    /31 Mawrth 2027\./,
  ],
  ["tax-year-missing", { end: "2091-03-31" }, "The package builder has no tax rates for the year ended 31 March 2091.", /31 Mawrth 2091\./],
];

const ACCOUNTS_CASES = [
  [
    "corporation-tax-owed",
    { year: "current-year", bookAmount: 874, fileAmount: 969 },
    "Current year: the book owes £874 Corporation Tax and the file £969.",
    /^Y flwyddyn gyfredol: .*£874 o Dreth Gorfforaeth yn ddyledus .* £969/,
  ],
  [
    "corporation-tax-worked",
    { year: "current-year", bookAmount: 874, fileAmount: 1000 },
    "Current year: the book works £874 Corporation Tax; the file states £1,000. The accounts filed keep the file's figure.",
    /^Y flwyddyn gyfredol: .*£874 o Dreth Gorfforaeth; .* £1,000/,
  ],
  [
    "depreciation",
    { year: "current-year", amount: 250.5 },
    "Current year: a depreciation charge of £250.50 falls on no asset held at the start of the year.",
    /^Y flwyddyn gyfredol: .*tâl dibrisiant o £250\.50 /,
  ],
  [
    "disposal",
    { year: "current-year", amount: 6000 },
    "Current year: a disposal of £6,000 net book value at no proceeds is not posted.",
    /^Y flwyddyn gyfredol: .*gwarediad o £6,000 /,
  ],
  [
    "fixed-assets-fall",
    { year: "current-year", amount: 300 },
    "Current year: fixed assets fall by £300 more than the charge and the disposals in the fixed asset note.",
    /^Y flwyddyn gyfredol: .*gostwng £300 /,
  ],
  [
    "fixed-assets-opening",
    { year: "current-year", noteValue: 1300, balanceSheetValue: 1000, gap: 300 },
    "Current year: the fixed asset note opens at a net book value of £1,300 and the prior-year balance sheet states fixed assets of £1,000; the opening journal posts the gap of £300 to the profit and loss account.",
    /^Y flwyddyn gyfredol: .*o £1,300 .* o £1,000; .* o £300 /,
  ],
  [
    "net-assets",
    { year: "current-year", bookAmount: -10.5, fileAmount: 12 },
    "Current year: the book's net assets are -£10.50 and the file's £12.",
    /^Y flwyddyn gyfredol: .*-£10\.50 .* £12\./,
  ],
  [
    "profit-and-loss",
    { year: "current-year", bookAmount: 19126, fileAmount: 19900 },
    "Current year: the book's profit and loss account is £19,126 and the file's £19,900.",
    /^Y flwyddyn gyfredol: .*£19,126 .* £19,900\./,
  ],
  [
    "profit-before-tax",
    { year: "current-year", bookAmount: 5100, fileAmount: 5200 },
    "Current year: the book's profit before tax is £5,100 and the file's £5,200.",
    /^Y flwyddyn gyfredol: .*cyn treth y llyfr yw £5,100 .* £5,200\./,
  ],
  [
    "stocks",
    { year: "current-year", change: 10, movement: 30 },
    "Current year: the file states a change in stocks of £10 and its balance sheets a stock movement of £30.",
    /^Y flwyddyn gyfredol: .*o £10 .* o £30\./,
  ],
  [
    "net-assets",
    { year: "prior-year", bookAmount: 1, fileAmount: 3 },
    "Prior year: the book's net assets are £1 and the file's £3.",
    /^Y flwyddyn flaenorol: /,
  ],
];

const UNREADABLE_CASES = [
  ["accounts-alone", {}, "Open the accounts files on their own.", /pen eu hunain/],
  [
    "balance-capital-and-reserves",
    { year: "current-year", worked: 900, stated: 950 },
    "The current-year balance sheet does not balance: fixed assets plus current assets less creditors is £900, the file states capital and reserves of £950.",
    /y flwyddyn gyfredol .* £900, .* £950/,
  ],
  [
    "balance-net-assets",
    { year: "current-year", worked: 900, stated: 950 },
    "The current-year balance sheet does not balance: fixed assets plus current assets less creditors is £900, the file states net assets of £950.",
    /900, .* asedau net o £950/,
  ],
  [
    "capital-and-reserves-lines",
    { year: "current-year", stated: 1000, lines: 1300 },
    "The current-year capital and reserves of £1,000 differ from the lines under it, which add up to £1,300.",
    /£1,000 .* £1,300/,
  ],
  [
    "companies-differ",
    { numbers: ["01234567", "07654321"] },
    "The files are for different companies (01234567, 07654321).",
    /01234567, 07654321/,
  ],
  ["context-incomplete", { id: "CY" }, "The file has a context (‘CY’) with no entity or period.", /‘CY’/],
  ["contexts-differ", { id: "CY" }, "The files define the context ‘CY’ differently.", /‘CY’/],
  [
    "creditors-lines",
    { year: "current-year", stated: 150, lines: 130 },
    "The current-year creditors within one year of £150 differ from the lines under it, which add up to £130.",
    /£150 .* £130/,
  ],
  [
    "creditors-no-maturity",
    { year: "prior-year", amount: 400 },
    "Prior year: the creditors of £400 state no maturity, and the file's net current assets and total assets less current liabilities do not place them within one year.",
    /^Y flwyddyn flaenorol: .* £400/,
  ],
  [
    "current-assets-lines",
    { year: "current-year", stated: 300, lines: 200 },
    "The current-year current assets of £300 differ from the lines under it, which add up to £200.",
    /£300 .* £200/,
  ],
  [
    "date-format",
    { text: "sometime", format: "ixt2:datedaymonthyear" },
    "The date ‘sometime’ does not fit the format ‘ixt2:datedaymonthyear’.",
    /‘sometime’ .* ‘ixt2:datedaymonthyear’/,
  ],
  ["dormant", {}, "This file is for a dormant company; use the dormant accounts page.", /segur/],
  [
    "fact-context-missing",
    { fact: "Equity", context: "NOPE" },
    "The fact Equity refers to the context ‘NOPE’, which the file does not define.",
    /Equity .* ‘NOPE’/,
  ],
  [
    "fact-currency",
    { fact: "Equity", unit: "USD" },
    "The fact Equity is stated in USD; DIYA-GL reads pounds sterling (GBP), shares and pure numbers.",
    /Equity mewn USD/,
  ],
  [
    "fact-stated-twice",
    { fact: "TurnoverRevenue", first: 100, second: 101 },
    "TurnoverRevenue is stated twice for the same period with different values (100 and 101).",
    /100 a 101/,
  ],
  [
    "fact-unit-missing",
    { fact: "Equity", unit: "EUR" },
    "The fact Equity refers to the unit ‘EUR’, which the file does not define.",
    /Equity .* ‘EUR’/,
  ],
  ["format-unknown", { format: "ixt2:numfoo" }, "The file uses the format ‘ixt2:numfoo’, which DIYA-GL does not read.", /‘ixt2:numfoo’/],
  [
    "format-unregistered",
    { format: "x:num" },
    "The file uses the format ‘x:num’, which is not in a transformation registry DIYA-GL reads.",
    /‘x:num’/,
  ],
  ["instance-in-set", { name: "i.xbml" }, "‘i.xbml’ is an XBRL instance; an instance is one file.", /‘i\.xbml’/],
  ["instance-in-set", { name: null }, "One of the files is an XBRL instance; an instance is one file.", /un o'r ffeiliau/],
  ["languages-companies-differ", {}, "The English and Welsh accounts are for different companies.", /cwmnïau gwahanol/],
  ["languages-figures-differ", { fact: "Equity" }, "The English and Welsh accounts differ at Equity.", /Equity/],
  ["languages-periods-differ", {}, "The English and Welsh accounts are for different periods.", /cyfnodau gwahanol/],
  [
    "net-assets-and-capital-differ",
    { year: "current-year", netAssets: 5, capitalAndReserves: 9 },
    "The current-year net assets (£5) differ from capital and reserves (£9).",
    /\(£5\) .* \(£9\)/,
  ],
  [
    "net-current-assets",
    { year: "current-year", stated: 4232, worked: 4000 },
    "The current-year net current assets are stated as £4,232; current assets less creditors within one year give £4,000.",
    /£4,232; .* £4,000/,
  ],
  ["no-balance-sheet", {}, "This file has no balance sheet for its own year.", /fantolen/],
  [
    "no-default-target",
    { targets: ["a", "b"] },
    "The set has no facts for the default target; its facts are for the targets a, b.",
    /a, b\./,
  ],
  ["no-file", {}, "There is no file to read.", /ffeil/],
  ["no-period", {}, "This file states no accounting period.", /cyfnod cyfrifyddu/],
  [
    "no-prior-year-balance-sheet",
    {},
    "This file has no prior-year balance sheet; both years are needed unless the company is new.",
    /flwyddyn flaenorol/,
  ],
  ["not-dormant", {}, "This file is not for a dormant company; the dormant accounts page takes a dormant company's file.", /segur/],
  ["not-ixbrl", { name: "notes.txt" }, "‘notes.txt’ is not an Inline XBRL document or an XBRL instance.", /‘notes\.txt’/],
  ["not-ixbrl", { name: null }, "This file is not an Inline XBRL document or an XBRL instance.", /Nid yw'r ffeil hon/],
  [
    "number-format",
    { text: "twelve", format: "ixt2:numdotdecimal" },
    "The number ‘twelve’ does not fit the format ‘ixt2:numdotdecimal’.",
    /‘twelve’ .* ‘ixt2:numdotdecimal’/,
  ],
  [
    "other-company",
    { companyNumber: "01234567", expectedNumber: "07654321" },
    "This file is for company 01234567; the company looked up is 07654321.",
    /01234567; .* 07654321/,
  ],
  [
    "other-period-end",
    { end: "2025-03-31", expectedEnd: "2026-03-31" },
    "This file's accounts end on 31 March 2025; they were expected to end on 31 March 2026.",
    /31 Mawrth 2025; .* 31 Mawrth 2026/,
  ],
  [
    "other-period-end",
    { end: "31.3.25", expectedEnd: "2026-03-31" },
    "This file's accounts end on 31.3.25; they were expected to end on 31 March 2026.",
    /31\.3\.25; .* 31 Mawrth 2026/,
  ],
  [
    "other-period-start",
    { start: "2024-04-01", expectedStart: "2024-05-01" },
    "This file's accounts start on 1 April 2024; they were expected to start on 1 May 2024.",
    /1 Ebrill 2024; .* 1 Mai 2024/,
  ],
  [
    "other-regime",
    { regime: "micro", expectedRegime: "small" },
    "This file is a micro-entity's accounts; this page takes a small company's accounts.",
    /^Cyfrifon micro-endid/,
  ],
  [
    "other-regime",
    { regime: "small", expectedRegime: "micro" },
    "This file is a small company's accounts; this page takes a micro-entity's accounts.",
    /^Cyfrifon cwmni bach/,
  ],
  [
    "prefix-undeclared",
    { kind: "format", text: "nope:Thing" },
    "The file has a format ‘nope:Thing’ whose prefix is not declared.",
    /fformat ‘nope:Thing’/,
  ],
  [
    "prefix-undeclared",
    { kind: "member", text: "nope:Thing" },
    "The file has a dimension member ‘nope:Thing’ whose prefix is not declared.",
    /aelod dimensiwn ‘nope:Thing’/,
  ],
  [
    "prefix-undeclared",
    { kind: "measure", text: "nope:Thing" },
    "The file has a measure ‘nope:Thing’ whose prefix is not declared.",
    /fesur ‘nope:Thing’/,
  ],
  [
    "prefix-undeclared",
    { kind: "concept", text: "nope:Thing" },
    "The file has a concept name ‘nope:Thing’ whose prefix is not declared.",
    /enw cysyniad ‘nope:Thing’/,
  ],
  [
    "profit-and-loss-one-year",
    {},
    "This file has a profit and loss account for one year but not the other; both years are needed unless the company is new.",
    /elw a cholled/,
  ],
  [
    "profit-lines",
    { year: "current-year", line: "gross-profit", stated: 700, worked: 600 },
    "The current-year gross profit of £700 differs from the lines that make it, which give £600.",
    /elw gros o £700 .* £600/,
  ],
  [
    "profit-lines",
    { year: "current-year", line: "operating-profit", stated: 700, worked: 600 },
    "The current-year operating profit of £700 differs from the lines that make it, which give £600.",
    /elw gweithredu o £700 .* £600/,
  ],
  [
    "profit-lines",
    { year: "current-year", line: "profit-before-tax", stated: 700, worked: 600 },
    "The current-year profit before tax of £700 differs from the lines that make it, which give £600.",
    /elw cyn treth o £700 .* £600/,
  ],
  [
    "profit-lines",
    { year: "current-year", line: "profit-for-year", stated: 700, worked: 600 },
    "The current-year profit for the year of £700 differs from the lines that make it, which give £600.",
    /elw am y flwyddyn o £700 .* £600/,
  ],
  [
    "set-contexts-elsewhere",
    {},
    "This file is one part of a document set: its contexts are in another file. Open all the files of the set together, or the zip.",
    /chyd-destunau/,
  ],
  [
    "set-fact-continues",
    {},
    "This file is one part of a document set: a fact continues in another file. Open all the files of the set together, or the zip.",
    /ffaith/,
  ],
  [
    "suite-date",
    { date: "2012-01-01", readDate: "2009-09-01" },
    "This file uses the UK GAAP taxonomy of 1 January 2012; the suite that can be read is the one of 1 September 2009.",
    /1 Ionawr 2012; .* 1 Medi 2009/,
  ],
  [
    "suite-date",
    { date: null, readDate: "2009-09-01" },
    "This file uses the UK GAAP taxonomy and gives no date for it; the suite that can be read is the one of 1 September 2009.",
    /1 Medi 2009/,
  ],
  [
    "suite-not-read",
    { suite: "Charities SORP" },
    "This file uses the Charities SORP taxonomy; only FRS 102 and FRS 105 accounts can be read.",
    /Charities SORP/,
  ],
  ["suites-differ", { suites: ["FRS-102", "FRS-105"] }, "The files name different taxonomy suites (FRS-102, FRS-105).", /FRS-102, FRS-105/],
  ["tax-tables-missing", { end: "2041-03-31" }, "DIYA-GL has no tax tables for the year ended 31 March 2041.", /31 Mawrth 2041/],
  [
    "total-assets-less-current-liabilities",
    { year: "current-year", stated: 800, worked: 700 },
    "The current-year total assets less current liabilities are stated as £800; the lines give £700.",
    /£800; .* £700/,
  ],
  ["units-differ", { id: "GBP" }, "The files define the unit ‘GBP’ differently.", /‘GBP’/],
  ["xml-malformed", {}, "The file is not well-formed XML.", /XML/],
  [
    "zip-folder-of-several",
    { directory: "accounts" },
    "The zip holds more than one accounts file in ‘accounts/’; a package folder holds one.",
    /‘accounts\/’/,
  ],
  [
    "zip-folder-unknown",
    {},
    "The zip holds accounts in a folder DIYA-GL does not recognise; open the accounts file on its own.",
    /ffolder/,
  ],
  [
    "zip-no-own-accounts",
    {},
    "The zip holds several folders and none is the company's own accounts; open the accounts file on its own.",
    /sawl ffolder/,
  ],
];

describe.each([
  [
    "a difference",
    "differenceWords",
    "DIFFERENCES",
    [...DIFFERENCE_CASES, ...ACCOUNTS_CASES],
    [...REGISTER_DIFFERENCE_CODES, ...ACCOUNTS_DIFFERENCE_CODES],
  ],
  ["a refusal of the builder", "refusalWords", "REGISTER_REFUSALS", REFUSAL_CASES, REGISTER_ERROR_CODES],
  ["a filed set that cannot be read", "unreadableWords", "UNREADABLE_REASONS", UNREADABLE_CASES, IXBRL_ERROR_CODES],
])("the sentence of %s", (_name, say, table, cases, codes) => {
  const wordsOf = (code, values) => run(`${say}(${JSON.stringify({ code, values })})`);

  it("is there for each code that the builder has, and a case here covers each", () => {
    expect(run(`Object.keys(${table})`).sort()).toEqual([...codes].sort());
    expect([...new Set(cases.map(([code]) => code))].sort()).toEqual([...codes].sort());
  });

  it.each(cases)("is made in English from %s and its values %j", (code, values, english) => {
    expect(wordsOf(code, values)).toBe(english);
  });

  it.each(cases)("is made in Welsh from %s and its values %j", (code, values, english, pattern) => {
    const asked = [];
    const sentence = inLanguage(
      (id, ...rest) => {
        asked.push(id);
        return welsh(id, ...rest);
      },
      () => wordsOf(code, values),
    );
    expect(sentence).toMatch(pattern);
    expect(sentence).not.toMatch(/[{}]|undefined/);
    for (const id of asked) expect(Object.keys(GENERATE_PACKAGE_WELSH)).toContain(id);
  });

  it("is refused for a code that has none", () => {
    expect(() => wordsOf("not-a-code", {})).toThrow("There are no words for the code not-a-code");
  });
});

describe("the sentence that the assistant gives beside a code", () => {
  const onPage = (difference) => run(`differenceWords(${JSON.stringify(difference)})`);
  const cases = [...DIFFERENCE_CASES, ...ACCOUNTS_CASES].map(([code, values]) => [code, values]);

  it("has a case here for each code that the builder has", () => {
    expect([...new Set(cases.map(([code]) => code))].sort()).toEqual([...REGISTER_DIFFERENCE_CODES, ...ACCOUNTS_DIFFERENCE_CODES].sort());
  });

  it.each(cases)("is the page's English for %s and its values %j", (code, values) => {
    expect(registerDifferenceWords({ code, values })).toBe(onPage({ code, values }));
  });

  it.each(ACCOUNTS_DIFFERENCE_CODES)("is the page's English for %s of the prior year", (code) => {
    const [, values] = ACCOUNTS_CASES.find(([of]) => of === code);
    const prior = { code, values: { ...values, year: "prior-year" } };
    expect(registerDifferenceWords(prior)).toMatch(/^Prior year: /);
    expect(registerDifferenceWords(prior)).toBe(onPage(prior));
  });

  it("names each role as the page does, and a role with no words by its code", () => {
    const roles = run("Object.keys(OFFICER_ROLES)");
    expect(Object.keys(OFFICER_ROLE_WORDS).sort()).toEqual([...roles].sort());
    for (const role of [...roles, "", "not-a-role"]) {
      const difference = { code: "officers-left-out", values: { officers: [{ name: "Ann EXAMPLE", role, reason: "role" }], places: 7 } };
      expect(registerDifferenceWords(difference), role).toBe(onPage(difference));
    }
  });

  it("is refused for a code that has none", () => {
    expect(() => registerDifferenceWords({ code: "not-a-code", values: {} })).toThrow("There are no words for the code not-a-code");
  });
});

describe("the list of what the package holds", () => {
  it("gives the reason that the filed accounts could not be read, in the reader's language", () => {
    const result = { book: {}, filed: { status: "ixbrl" }, unreadable: { code: "no-balance-sheet", values: {} } };
    const say = () => run(`packageContents(${JSON.stringify(result)})`)[2];
    expect(say()).toBe(
      "No opening balance sheet. The last filed accounts could not be read: This file has no balance sheet for its own year.",
    );
    expect(inLanguage(welsh, say)).toContain("Nid oes gan y ffeil hon fantolen");
  });
});

describe("the values of each code of a filed set that cannot be read", () => {
  const sources = ["ixbrl-reader.js", "ixbrl-accounts.js", "ixbrl-summary-book.js", "diya-gl-interchange.js"].map((file) =>
    readFileSync(resolve(process.cwd(), "app/lib", file), "utf8"),
  );
  // Every refusal in the reader's source, as its code and the names of its values.
  const refusals = sources.flatMap((source) =>
    [...source.matchAll(/(?:new IxbrlError|problem)\(\s*"([a-z-]+)",\s*\{([^}]*)\}/g)].map(([, code, values]) => ({
      code,
      names: [...values.replace(/"[^"]*"/g, '""').matchAll(/(?:^|,)\s*([A-Za-z]+)/g)].map(([, name]) => name).sort(),
    })),
  );

  it("has every refusal with a code of the list", () => {
    const written = sources.flatMap((source) => source.match(/new IxbrlError\(|throw problem\(/g) ?? []).length;
    // problem() itself passes its arguments on to the error.
    expect(refusals).toHaveLength(written - 1);
    expect([...new Set(refusals.map(({ code }) => code))].sort()).toEqual(IXBRL_ERROR_CODES);
  });

  it.each(refusals)("has the names that the sentence of $code reads", ({ code, names }) => {
    for (const [, values] of UNREADABLE_CASES.filter(([of]) => of === code)) expect(Object.keys(values).sort()).toEqual(names);
  });
});

describe("a code with no words", () => {
  it("shows as the code in the list of differences", () => {
    const officers = [{ name: "Ann EXAMPLE", role: "not-a-role", reason: "role" }];
    const differences = [
      { code: "not-a-code", values: {} },
      { code: "officers-left-out", values: { officers, places: 7 } },
    ];
    expect(run(`packageDifferences({ differences: ${JSON.stringify(differences)} })`)).toEqual([
      "not-a-code",
      "The book leaves out 1 officer: Ann EXAMPLE (not-a-role) holds a role the book does not carry.",
    ]);
  });

  it("shows as the code for a refusal", () => {
    expect(run('wordsOrCode(refusalWords, { code: "not-a-code", values: {} })')).toBe("not-a-code");
  });
});

describe("the Welsh of the sentences made from a code", () => {
  const source = readFileSync(resolve(process.cwd(), "web/spreadsheets.diyaccounting.co.uk/public/lib/company-register.js"), "utf8");
  const english = Object.fromEntries([...source.matchAll(/textForReader\(\s*"([^"]+)",\s*"([^"]+)"/g)].map(([, id, text]) => [id, text]));
  const placesOf = (text) => [...text.matchAll(/\{[A-Za-z]+\}/g)].map(([place]) => place).sort();
  const ids = Object.keys(GENERATE_PACKAGE_WELSH).filter((id) => id.startsWith("spreadsheets.generate."));

  it.each(ids)("%s holds the same values as the English", (id) => {
    expect(placesOf(GENERATE_PACKAGE_WELSH[id])).toEqual(placesOf(english[id]));
  });

  it("is there for each of them", () => {
    const needed = Object.keys(english).filter((id) => /^spreadsheets\.generate\.(difference|refusal|role|unreadable)-/.test(id));
    expect(needed.length).toBeGreaterThan(0);
    expect(needed.filter((id) => !ids.includes(id))).toEqual([]);
  });
});

describe("the analytics item", () => {
  it("stays in English in every language", () => {
    context.siteText = () => "Cymraeg";
    try {
      expect(run("generatedDownloadEvent(0)").items[0].item_name).toBe("Company filled in from Companies House");
    } finally {
      delete context.siteText;
    }
  });
});
