#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// Writes the version of each runtime dependency from the manifests into the notices, after an update changed one.
// It changes versions alone. A package that a notice does not list, or lists and the manifest does not have, needs a
// person to read its licence, so it stops there.
//
//   node scripts/write-dependency-notices.mjs

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const LISTS = [
  ["NOTICE", "package.json", "From this repository's package.json"],
  ["NOTICE", "diya-gl/package.json", "From diya-gl/package.json"],
  ["diya-gl/NOTICE", "diya-gl/package.json", "From this package's package.json"],
  ["LICENSING.md", "package.json", "`package.json`"],
  ["LICENSING.md", "diya-gl/package.json", "`diya-gl/package.json`"],
];
const ROW = /^(\| | {2})(\S+)( \| | +)(`?)(\^?\d[^`\s]*)(`?)( \| | +)([\w.-]+.*)$/;

// The text with the versions of `dependencies` in the rows that follow `heading`.
export function withVersions(text, heading, dependencies) {
  const start = text.indexOf(heading);
  if (start < 0) throw new Error(`no heading "${heading}"`);
  const lines = text.split("\n");
  let index = text.slice(0, start).split("\n").length;
  while (index < lines.length && !ROW.test(lines[index])) index++;
  const listed = new Set();
  for (; index < lines.length && ROW.test(lines[index]); index++) {
    const [, edge, name, gap, open, version, close, after, licence] = ROW.exec(lines[index]);
    const range = dependencies[name];
    if (!range) throw new Error(`"${heading}" lists ${name}, which the manifest does not have`);
    listed.add(name);
    // In a list of columns the spaces after the version take up the change of its length.
    const space = after.trim() ? after : " ".repeat(Math.max(2, after.length + version.length - range.length));
    lines[index] = `${edge}${name}${gap}${open}${range}${close}${space}${licence}`;
  }
  const missing = Object.keys(dependencies).filter((name) => !listed.has(name));
  if (missing.length > 0) throw new Error(`"${heading}" does not list ${missing.join(", ")}`);
  return lines.join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  for (const [notice, manifest, heading] of LISTS) {
    const before = readFileSync(join(root, notice), "utf8");
    const after = withVersions(before, heading, JSON.parse(readFileSync(join(root, manifest), "utf8")).dependencies);
    if (after !== before) {
      writeFileSync(join(root, notice), after);
      console.log(`${notice}: the versions of ${manifest}`);
    }
  }
}
