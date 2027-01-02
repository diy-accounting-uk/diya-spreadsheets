// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// diya-gl/xlsx-cells.js
//
// A minimal reader for one cell's cached value inside an uploaded .xlsx.
//
// This is glue, not engine logic. app/lib/xlsx-exporter.js already reads
// cells this way (readCellValue in app/lib/spreadsheet-runner.js), but that
// helper is internal to the pipeline and is not part of the diya-gl-engine.js
// bundle surface the page imports (app/lib/ is read-only for this track), so
// the as-read layer -- reading the workbook's own cached formula results for
// the cells CELL_MAP names, to annotate drift against the diya-gl-computed
// figures -- needs its own small copy of the same OOXML cell-value mechanics.
// It duplicates no calculation, chart-of-accounts or extraction logic: it
// answers exactly one question, "what value is cached at sheet!cell", the
// same question a spreadsheet application answers when it opens the file.
//
// Depends on window.JSZip (vendored at diya-gl/assets/vendor/jszip.min.js,
// loaded by bst.html as a classic script before this one).

(function (global) {
  "use strict";

  function decodeXmlEntities(text) {
    return text
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, "&");
  }

  // Every <si> shared-string entry, in index order. A rich-text run splits
  // its text across several <t> children, so each entry joins all of them.
  function parseSharedStrings(xml) {
    const strings = [];
    for (const si of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
      const text = [...si[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("");
      strings.push(decodeXmlEntities(text));
    }
    return strings;
  }

  // A date cell (t="d") holds its day as ISO 8601 text. It reads as the serial
  // of that day, as app/lib/xlsx-parts.js reads it.
  function valueOfDateCell(raw) {
    const day = /^(\d{4})-(\d\d)-(\d\d)(?:T.*)?$/.exec(raw.trim());
    if (!day) return raw;
    const date = new Date(Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3])));
    // Date.UTC moves 31 February on into March.
    if (date.getUTCMonth() !== Number(day[2]) - 1 || date.getUTCDate() !== Number(day[3])) return raw;
    return (date - Date.UTC(1899, 11, 30)) / 86400000;
  }

  // One cell's value from a sheet's raw XML, following the same <c r="..."
  // t="..."><v>...</v></c> shape spreadsheet-runner.js's readCellValue reads:
  // "s" is a shared-string index, "str"/"inlineStr" a formula/inline string
  // result, "b" a boolean, and no "t" (or "n") a plain number. Returns
  // undefined where the cell is absent -- an empty cell in a sparse row is
  // not a zero on the sheet.
  function cellValue(sheetXml, cellRef, sharedStrings) {
    // The attrs group must be lazy: a greedy [^>]* on a self-closed cell
    // ("<c r=\"X\" s=\"1\"/>") swallows the trailing "/" along with the
    // attributes, so the "/>" branch below never matches and the pattern
    // falls through to the open-tag branch instead -- which then reads
    // forward to the next cell that does close with "</c>" and returns
    // that cell's value as if it were this one's. A blank cell one row
    // ahead of a real figure would silently read as that figure.
    const re = new RegExp(`<c\\s+r="${cellRef}"([^>]*?)(?:/>|>([\\s\\S]*?)</c>)`, "s");
    const match = re.exec(sheetXml);
    if (!match) return undefined;
    const attrs = match[1] || "";
    const inner = match[2] || "";
    const typeMatch = /\bt="([^"]+)"/.exec(attrs);
    const type = typeMatch ? typeMatch[1] : null;

    if (type === "s") {
      const index = /<v(?:\s[^>]*)?>(\d+)<\/v>/.exec(inner);
      return index ? sharedStrings[Number(index[1])] : undefined;
    }
    if (type === "str" || type === "inlineStr") {
      const text = /<t[^>]*>([\s\S]*?)<\/t>/.exec(inner) || /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inner);
      return text ? decodeXmlEntities(text[1]) : undefined;
    }
    if (type === "b") {
      const value = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inner);
      return value ? value[1] === "1" : undefined;
    }
    const value = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inner);
    if (!value) return undefined;
    if (type === "d") return valueOfDateCell(value[1]);
    const num = Number(value[1]);
    return Number.isFinite(num) ? num : value[1];
  }

  /**
   * Open an .xlsx's cells for reading by sheet name and cell reference.
   * @param {Object} zip - the workbook's JSZip
   * @returns {Promise<{hasSheet: (name: string) => boolean, readCell: (sheet: string, cellRef: string) => Promise<*>}>}
   */
  async function openWorkbookCells(zip) {
    const workbookXml = await zip.file("xl/workbook.xml").async("string");
    const relsFile = zip.file("xl/_rels/workbook.xml.rels");
    const relsXml = relsFile ? await relsFile.async("string") : "";
    const sharedStringsFile = zip.file("xl/sharedStrings.xml");
    const sharedStrings = sharedStringsFile ? parseSharedStrings(await sharedStringsFile.async("string")) : [];

    const relTargetById = new Map();
    for (const rel of relsXml.matchAll(/<Relationship\b([^>]*)\/>/g)) {
      const idMatch = /\bId="([^"]+)"/.exec(rel[1]);
      const targetMatch = /\bTarget="([^"]+)"/.exec(rel[1]);
      if (idMatch && targetMatch) relTargetById.set(idMatch[1], targetMatch[1]);
    }

    const sheetPathByName = new Map();
    for (const sheet of workbookXml.matchAll(/<sheet\b([^>]*)\/>/g)) {
      const nameMatch = /\bname="([^"]*)"/.exec(sheet[1]);
      const ridMatch = /\br:id="([^"]*)"/.exec(sheet[1]);
      if (!nameMatch || !ridMatch) continue;
      const target = relTargetById.get(ridMatch[1]);
      if (!target) continue;
      const path = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
      sheetPathByName.set(decodeXmlEntities(nameMatch[1]), path);
    }

    const sheetXmlCache = new Map();
    async function sheetXmlFor(sheetName) {
      if (sheetXmlCache.has(sheetName)) return sheetXmlCache.get(sheetName);
      const path = sheetPathByName.get(sheetName);
      const file = path ? zip.file(path) : null;
      const xml = file ? await file.async("string") : null;
      sheetXmlCache.set(sheetName, xml);
      return xml;
    }

    return {
      hasSheet: (sheetName) => sheetPathByName.has(sheetName),
      async readCell(sheetName, cellRef) {
        const xml = await sheetXmlFor(sheetName);
        return xml === null ? undefined : cellValue(xml, cellRef, sharedStrings);
      },
    };
  }

  // The set itself is the engine's (app/lib/workbook-set.js), which addresses
  // a workbook by the last segment of its path, whatever case it arrived in.
  function workbookBaseName(entryPath) {
    var segments = entryPath.split("/");
    return segments[segments.length - 1];
  }

  /**
   * A set with the two cell readers that the page's own as-read layer needs.
   * They read the set's own zips, so they know each tab by the name that the
   * engine's opener gave it.
   * @param {Object} set - a workbook set, as the engine's opener returns it
   * @returns {Object} the set, with hasSheet and readCell
   */
  function withCellReaders(set) {
    var cellsByName = new Map();
    function cellsFor(file) {
      if (!set.has(file)) return null;
      var name = workbookBaseName(file).toLowerCase();
      if (!cellsByName.has(name)) cellsByName.set(name, set.zip(file).then(openWorkbookCells));
      return cellsByName.get(name);
    }
    return Object.assign({}, set, {
      async hasSheet(file, sheetName) {
        var pending = cellsFor(file);
        if (!pending) return false;
        return (await pending).hasSheet(sheetName);
      },
      async readCell(file, sheetName, cellRef) {
        var pending = cellsFor(file);
        if (!pending) return undefined;
        return (await pending).readCell(sheetName, cellRef);
      },
    });
  }

  global.DiyaGlXlsxCells = { withCellReaders };
})(window);
