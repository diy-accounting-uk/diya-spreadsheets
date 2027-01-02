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
    const page = createContext({ document, siteText });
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

describe("the differences from the filed accounts", () => {
  const source = readFileSync(resolve(process.cwd(), "app/lib/ixbrl-summary-book.js"), "utf8");
  // A template of the builder's source as a sentence, with a value of its own in each place.
  const sentenceOf = (template, label) => {
    let count = 0;
    return template.replace(/\$\{((?:[^{}]|\{[^{}]*\})*)\}/g, (place, code) => (code === "label" ? label : `${(count += 1)}23.45`));
  };
  const texts = [...source.matchAll(/differences\.push\(\s*`([^`]+)`/g)].flatMap(([, template]) =>
    ["Current year", "Prior year"].map((label) => sentenceOf(template, label)),
  );
  const wordsOf = (text) => run(`packageDifferences({ differences: [${JSON.stringify({ code: "filed-accounts", values: {}, text })}] })`);

  it("finds each of them in the builder's source", () => {
    expect(texts).toHaveLength(20);
  });

  it.each(texts)("says in English what the builder says: %s", (text) => {
    expect(wordsOf(text)).toEqual([text]);
  });

  it.each(texts)("has an id, and each value in its place: %s", (text) => {
    const values = [];
    const recorded = (id, english, given = {}) => {
      values.push(...Object.values(given));
      return `<${id}>`;
    };
    expect(inLanguage(recorded, () => wordsOf(text))).toEqual([expect.stringMatching(/^<spreadsheets\.generate\.difference-[a-z-]+>$/)]);
    for (const figure of text.match(/\d+\.\d+/g)) expect(values).toContain(figure);
  });

  it("puts the year in the reader's language", () => {
    const translated = siteTextFrom({
      "spreadsheets.generate.difference-prior-year": "Y flwyddyn flaenorol",
      "spreadsheets.generate.difference-net-assets": "{year}: {bookAmount}, {fileAmount}",
    });
    expect(inLanguage(translated, () => wordsOf("Prior year: the book's net assets are -10.5 and the file's 12."))).toEqual([
      "Y flwyddyn flaenorol: -10.5, 12",
    ]);
  });
});

// Each code with values, and both sentences. A code whose sentence turns on a value has an entry for each.
const DIFFERENCE_CASES = [
  [
    "capital",
    { filed: 100, stated: 1500.5 },
    "The filed accounts show £100.00 called up share capital and the statement of capital £1,500.50. The opening balance takes the filed figure; shares issued or bought back after the year end are a line in the new period.",
    /£100\.00 .* £1,500\.50\./,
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
    "The company has filed no accounts, so the book starts empty. The statement of capital gives £1,000.00 share capital issued; post it on the incorporation date.",
    /£1,000\.00 o gyfalaf/,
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
    "The book leaves out a holding: ORDINARY, Jo Member, 1 shares, past the 17 places of the register of members.",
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
    {
      officers: [
        { name: "Ann (Nan) EXAMPLE", role: "", reason: "role" },
        { name: "EXAMPLE PARTNERS LLP", role: "llp-member", reason: "role" },
        { name: "Bob EXAMPLE", role: "director", reason: "places" },
      ],
      places: 7,
    },
    "The book leaves out 3 officer(s): Ann (Nan) EXAMPLE (no role) holds a role the book does not carry; EXAMPLE PARTNERS LLP (member of a limited liability partnership) holds a role the book does not carry; Bob EXAMPLE (director) is past the 7 places of the officers sheet.",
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
    { end: "2027-03-31", nextEnd: "2026-03-31" },
    "The book ends 31 March 2027, after the register's next period end 31 March 2026. The periods between are not on the register, so type the opening balances.",
    /ar 31 Mawrth 2027, .* 31 Mawrth 2026\./,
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
  ["tax-year-missing", { end: "2091-03-31" }, "The package builder has no tax rates for the year ended 31 March 2091.", /31 Mawrth 2091\./],
];

describe.each([
  [
    "a difference from the register",
    "differenceWords",
    "DIFFERENCES",
    DIFFERENCE_CASES,
    REGISTER_DIFFERENCE_CODES.filter((code) => code !== "filed-accounts"),
  ],
  ["a refusal of the builder", "refusalWords", "REGISTER_REFUSALS", REFUSAL_CASES, REGISTER_ERROR_CODES],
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

describe("a code with no words", () => {
  it("shows as the code in the list of differences", () => {
    const officers = [{ name: "Ann EXAMPLE", role: "not-a-role", reason: "role" }];
    const differences = [
      { code: "not-a-code", values: {} },
      { code: "filed-accounts", values: {}, text: "A sentence that no pattern knows." },
      { code: "officers-left-out", values: { officers, places: 7 } },
    ];
    expect(run(`packageDifferences({ differences: ${JSON.stringify(differences)} })`)).toEqual([
      "not-a-code",
      "filed-accounts",
      "The book leaves out 1 officer(s): Ann EXAMPLE (not-a-role) holds a role the book does not carry.",
    ]);
  });

  it("shows as the code for a refusal", () => {
    expect(run('wordsOrCode(refusalWords, { code: "not-a-code", values: {} })')).toBe("not-a-code");
  });
});

describe("the Welsh of the sentences made from a code", () => {
  const source = readFileSync(resolve(process.cwd(), "web/spreadsheets.diyaccounting.co.uk/public/lib/generate-package.js"), "utf8");
  const english = Object.fromEntries([...source.matchAll(/textForReader\(\s*"([^"]+)",\s*"([^"]+)"/g)].map(([, id, text]) => [id, text]));
  const placesOf = (text) => [...text.matchAll(/\{[A-Za-z]+\}/g)].map(([place]) => place).sort();
  const ids = Object.keys(GENERATE_PACKAGE_WELSH).filter((id) => id.startsWith("spreadsheets.generate."));

  it.each(ids)("%s holds the same values as the English", (id) => {
    expect(placesOf(GENERATE_PACKAGE_WELSH[id])).toEqual(placesOf(english[id]));
  });

  it("is there for each role and each refusal", () => {
    const needed = Object.keys(english).filter((id) => /^spreadsheets\.generate\.(role|refusal)-/.test(id));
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
