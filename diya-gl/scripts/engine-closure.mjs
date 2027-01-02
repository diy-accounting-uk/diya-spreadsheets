// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// engine-closure.mjs — which files under app/ the packaged engine is made of.
//
// The package's entry points and everything they import, directly or
// through another module. prepack.mjs copies exactly this set, so a module the
// entry points stop importing leaves the tarball on its own, and a module they
// start importing arrives on its own.
//
// The browser engine is the same engine compiled into one file, which the
// package and diya-gl.co.uk ship. The modules behind it carry the engine's
// licence too, but the tarball holds them compiled, so they are in the
// engine layer and not in the set prepack.mjs copies.

import { existsSync, readFileSync } from "fs";
import { dirname, relative, resolve } from "path";

export const ENTRY_POINTS = [
  "app/bin/export.js",
  "app/bin/report.js",
  "app/bin/write-workbook.js",
  "app/bin/link.js",
  "app/bin/new-book.js",
  "app/bin/roll-forward.js",
  "app/bin/edit.js",
  "app/bin/attach.js",
  "app/bin/history.js",
  "app/bin/view.js",
  "app/bin/diya-gl-mcp.js",
  "app/lib/derivations/index.js",
  "app/lib/diya-gl-sample-book.js",
  "app/lib/diya-gl-tutorials.js",
];

export const BROWSER_ENGINE_ENTRY_POINT = "app/lib/diya-gl-engine.js";

// A bare import (import "./file.js") has no from, so it must not run on to the next import's.
const STATIC_IMPORT = /(?:^|[^\w.])(?:import\s+(?!["'])[\s\S]*?\s+from\s*|import\s*|export\s+[\s\S]*?\s+from\s*)["']([^"']+)["']/g;
const DYNAMIC_IMPORT = /import\(\s*["']([^"']+)["']\s*\)/g;

function filesReachedFrom(repoRoot, entryPoints) {
  const reached = new Set();
  const pending = entryPoints.map((entry) => resolve(repoRoot, entry));

  while (pending.length > 0) {
    const file = pending.pop();
    if (reached.has(file)) continue;
    if (!existsSync(file)) {
      throw new Error(`engine-closure: ${relative(repoRoot, file)} is imported but does not exist`);
    }
    reached.add(file);

    const source = readFileSync(file, "utf8");
    const specifiers = new Set();
    for (const match of source.matchAll(STATIC_IMPORT)) specifiers.add(match[1]);
    for (const match of source.matchAll(DYNAMIC_IMPORT)) specifiers.add(match[1]);
    for (const specifier of specifiers) {
      if (specifier.startsWith(".")) pending.push(resolve(dirname(file), specifier));
    }
  }

  return [...reached].map((file) => relative(repoRoot, file).split("\\").join("/")).sort();
}

/**
 * Every file under app/ the package's entry points reach, as
 * repository-relative slash-separated paths, sorted.
 *
 * @param {string} repoRoot - the repository root the paths are relative to
 * @returns {string[]}
 */
export function engineClosure(repoRoot) {
  return filesReachedFrom(repoRoot, ENTRY_POINTS);
}

/**
 * Every file under app/ that carries the engine's licence: what the package's
 * entry points reach and what the browser engine is compiled from, in the
 * form engineClosure() returns.
 *
 * @param {string} repoRoot - the repository root the paths are relative to
 * @returns {string[]}
 */
export function engineLayer(repoRoot) {
  return filesReachedFrom(repoRoot, [...ENTRY_POINTS, BROWSER_ENGINE_ENTRY_POINT]);
}
