// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/unit-tests/generate-package.test.js
//
// What the download page's Generate option takes from the register answer and how it words the cases.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createContext, runInContext } from "node:vm";
import { descendants, fakeDocument, siteTextFrom } from "./fake-document.js";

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

describe("the differences that the builder reports", () => {
  const engineSource = (file) => readFileSync(resolve(process.cwd(), "app/lib", file), "utf8");
  // A template of the builder's source as a sentence, with a value of its own in each place.
  const sentenceOf = (template, values = {}) => {
    let count = 0;
    return template.replace(/\$\{((?:[^{}]|\{[^{}]*\})*)\}/g, (place, code) => values[code] ?? `${(count += 1)}23.45`);
  };
  const filedAccounts = [...engineSource("ixbrl-summary-book.js").matchAll(/differences\.push\(\s*`([^`]+)`/g)].flatMap(([, template]) =>
    ["Current year", "Prior year"].map((label) => sentenceOf(template, { label })),
  );
  const registerSource = engineSource("diya-gl-register-book.js");
  const leftOut = [...registerSource.matchAll(/leftOut\.push\(`(\$\{named\}[^`]+)`/g)].map(([, template], index) =>
    sentenceOf(template, {
      "named": ["Ann (Nan) EXAMPLE", "Bob EXAMPLE"][index],
      'role || "no role"': "no role",
      "role": "director",
      "MAX_OFFICERS": "7",
    }),
  );
  const register = [...registerSource.matchAll(/code: "([^"]+)",\s*text: `([^`]+)`/g)].map(([, code, template]) => ({
    code,
    text: sentenceOf(template, { "leftOut.length": String(leftOut.length), 'leftOut.join("; ")': leftOut.join("; "), "issuedText": "" }),
  }));
  // The page asks for no shareholders and no statement of capital, a period that is not twelve
  // months gives no package, and the contents list says that there are no members.
  const NOT_LISTED = [
    "capital",
    "capital-currency",
    "holding-left-out",
    "no-members",
    "period",
    "share-classes",
    "shareholders-date",
    "shareholdings-total",
  ];
  const listed = [
    ...filedAccounts.map((text) => ({ code: "filed-accounts", text })),
    ...register.filter(({ code }) => !NOT_LISTED.includes(code)),
  ];
  const wordsOf = (differences) => run(`packageDifferences({ differences: ${JSON.stringify(differences)} })`);

  it("finds each kind of difference in the builder's source", () => {
    expect(filedAccounts).toHaveLength(20);
    expect(leftOut).toHaveLength(2);
    expect([...new Set(register.map(({ code }) => code))].sort()).toEqual(
      ["first-period", "no-figures", "officers-left-out", "periods-between", ...NOT_LISTED].sort(),
    );
  });

  it.each(listed)("says in English what the builder says: $text", ({ code, text }) => {
    expect(wordsOf([{ code, text }])).toEqual([text]);
  });

  it.each(listed)("has an id, and each value in its place: $text", ({ code, text }) => {
    const values = [];
    context.siteText = (id, english, given = {}) => {
      values.push(...Object.values(given));
      return `<${id}>`;
    };
    try {
      expect(wordsOf([{ code, text }])).toEqual([expect.stringMatching(/^<spreadsheets\.generate\.difference-[a-z-]+>$/)]);
    } finally {
      delete context.siteText;
    }
    for (const figure of text.match(/\d+\.\d+/g) ?? []) expect(values).toContain(figure);
  });

  it("puts the year, the officers and the reasons in the reader's language", () => {
    context.siteText = siteTextFrom({
      "spreadsheets.generate.difference-prior-year": "Y flwyddyn flaenorol",
      "spreadsheets.generate.difference-net-assets": "{year}: {bookAmount}, {fileAmount}",
      "spreadsheets.generate.difference-officers-left-out": "{count}: {officers}",
      "spreadsheets.generate.difference-officer-role": "{name}, {role}",
      "spreadsheets.generate.difference-officer-places": "{name}, {role}, {count}",
      "spreadsheets.generate.difference-no-role": "dim rôl",
    });
    try {
      expect(
        wordsOf([
          { code: "filed-accounts", text: "Prior year: the book's net assets are -10.5 and the file's 12." },
          register.find(({ code }) => code === "officers-left-out"),
        ]),
      ).toEqual(["Y flwyddyn flaenorol: -10.5, 12", "2: Ann (Nan) EXAMPLE, dim rôl; Bob EXAMPLE, director, 7"]);
    } finally {
      delete context.siteText;
    }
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
