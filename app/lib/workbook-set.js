// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// workbook-set.js — the workbooks a package carries, addressed by file
// name. One shape serves three sources: a directory the pipeline unpacked,
// the entries of a package zip a customer uploaded, and a single workbook.
// The extractors take a set rather than a directory path, so the same code
// reads a package under Node and in a browser, and nothing has to be staged
// to disk first.
//
// Node's own modules are reached through a dynamic import inside the
// directory adapter alone, so a bundle that stubs "fs" still loads this
// module and only throws if a caller actually asks for a directory.

import JSZip from "jszip";

/** A set that cannot answer: a name that two of its entries share, or one it has not got. */
export class WorkbookSetError extends Error {
  constructor(message) {
    super(message);
    this.name = "WorkbookSetError";
  }
}

/**
 * The last segment of a zip entry path, which is how every workbook in a set
 * is addressed. A package zipped under its own directory and one zipped flat
 * carry the same workbooks under the same names.
 * @param {string} entryPath
 * @returns {string}
 */
export function workbookBaseName(entryPath) {
  const segments = entryPath.split("/");
  return segments[segments.length - 1];
}

/**
 * Whether a zip entry is one of the package's workbooks. The two PDF guides a
 * shipped package carries are not, and neither are the resource-fork shadows
 * a macOS re-zip of the folder ships alongside the real files, or the "~$" file
 * that Excel keeps beside a workbook while it is open.
 * @param {string} entryPath
 * @returns {boolean}
 */
export function isWorkbookEntry(entryPath) {
  const segments = entryPath.split("/");
  if (segments.includes("__MACOSX")) return false;
  const base = segments[segments.length - 1];
  if (base.startsWith("._") || base.startsWith("~$")) return false;
  return /\.xlsx$/i.test(base);
}

function byNameThenCase(left, right) {
  const a = left.toLowerCase();
  const b = right.toLowerCase();
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

// Nothing is read or decompressed until a caller asks for it, and each
// workbook is read once: a populated package runs to a couple of megabytes
// over a dozen files, of which the extract path opens perhaps half.
//
// Two entries of a zip can share a file name, in two folders. entries() gives
// each, choosing() makes the set that a person picked from them, and until then
// the shared name answers nothing.
function workbookSet(sources) {
  const byName = new Map();
  const clashes = new Map();
  for (const source of sources) {
    const key = source.name.toLowerCase();
    if (byName.has(key)) clashes.set(key, source);
    else byName.set(key, source);
  }

  const names = [...byName.values()].map((source) => source.name).sort(byNameThenCase);

  function sourceFor(name) {
    const source = byName.get(workbookBaseName(name).toLowerCase());
    if (!source) {
      throw new WorkbookSetError(`No workbook named "${name}" here; this package carries ${names.length > 0 ? names.join(", ") : "none"}.`);
    }
    const clash = clashes.get(source.name.toLowerCase());
    if (clash) {
      throw new WorkbookSetError(
        `Two entries carry the workbook name "${source.name}": ${source.path} and ${clash.path}. ` +
          `Zip the package's workbooks once each, so a file name names one file.`,
      );
    }
    return source;
  }

  return {
    names: () => [...names],
    has: (name) => byName.has(workbookBaseName(name).toLowerCase()),
    bytes: async (name) => sourceFor(name).read(),
    zip: async (name) => sourceFor(name).zip(),
    entries: () => sources.map(({ name, path }) => ({ name, path })),
    choosing: (chosen) => workbookSet(chosen.map(({ name, path }) => ({ ...sources.find((source) => source.path === path), name }))),
  };
}

// A workbook that is read and opened once, however many sets hold it.
function workbookSource(name, path, load) {
  let loading;
  let opening;
  const read = () => (loading ??= load());
  return { name, path, read, zip: () => (opening ??= read().then((bytes) => JSZip.loadAsync(bytes))) };
}

/**
 * The workbooks in a directory the pipeline laid out. Node only: the file
 * system is reached inside this function, not at import time.
 * @param {string} dir
 * @returns {Promise<Object>} a workbook set
 */
export async function workbookSetFromDirectory(dir) {
  const { readdirSync, readFileSync } = await import("fs");
  const { resolve } = await import("path");
  const sources = readdirSync(dir)
    .filter(isWorkbookEntry)
    .map((name) => {
      const path = resolve(dir, name);
      return workbookSource(name, path, async () => readFileSync(path));
    });
  return workbookSet(sources);
}

/**
 * The workbooks inside a package zip, whether its entries sit under the
 * package's own directory or flat at the root.
 * @param {Uint8Array} zipBytes
 * @returns {Promise<Object>} a workbook set
 */
export async function workbookSetFromZipBytes(zipBytes) {
  const zip = await JSZip.loadAsync(zipBytes);
  const sources = Object.keys(zip.files)
    .filter((path) => !zip.files[path].dir && isWorkbookEntry(path))
    .map((path) => workbookSource(workbookBaseName(path), path, () => zip.file(path).async("uint8array")));
  return workbookSet(sources);
}

/**
 * A set of one, for the single-file products and for a workbook uploaded on
 * its own. One that arrived under some other extension is addressed as a
 * workbook, because no reader knows a workbook by another.
 * @param {string} name - the name the workbook arrived under
 * @param {Uint8Array} bytes
 * @returns {Promise<Object>} a workbook set
 */
export async function workbookSetFromWorkbook(name, bytes) {
  const fileName = name && /\.xlsx$/i.test(name) ? workbookBaseName(name) : "workbook.xlsx";
  return workbookSet([workbookSource(fileName, fileName, async () => bytes)]);
}
