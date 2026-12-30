// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/unit-tests/linked-package-note.test.js
//
// The words of the note above a linked package, with the script loaded on its own as donate.html
// loads it.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createContext, runInContext } from "node:vm";
import { descendants, fakeDocument, siteTextFrom } from "./fake-document.js";

function noteWords(siteText) {
  const document = fakeDocument();
  const context = createContext({ document, siteText });
  runInContext(
    readFileSync(resolve(process.cwd(), "web/spreadsheets.diyaccounting.co.uk/public/lib/linked-package-note.js"), "utf8"),
    context,
  );
  runInContext('showLinkedPackageNote(document.getElementById("note"), "Company")', context);
  const elements = descendants(document.getElementById("note"));
  return {
    alt: elements.find((element) => element.tagName === "img").alt,
    text: elements.find((element) => element.tagName === "p").textContent,
    link: elements.find((element) => element.tagName === "a").textContent,
  };
}

describe("showLinkedPackageNote", () => {
  it("is in English on a page with no siteText", () => {
    expect(noteWords()).toEqual({
      alt: "Excel's Workbook Links panel: The linked workbook is open and will refresh automatically.",
      text:
        "This package is several workbooks that read figures from each other. Unzip the whole package into one folder and open every workbook. " +
        "If Excel shows Unable to refresh, choose Refresh all.",
      link: "Why the workbooks need each other open",
    });
  });

  it("is in the reader's language", () => {
    const welsh = siteTextFrom({
      "spreadsheets.linked-note.panel-image": "Panel Excel",
      "spreadsheets.linked-note.unzip-and-open": "Agorwch bob llyfr gwaith.",
      "spreadsheets.linked-note.why-link": "Pam",
    });
    expect(noteWords(welsh)).toEqual({ alt: "Panel Excel", text: "Agorwch bob llyfr gwaith.", link: "Pam" });
  });
});
