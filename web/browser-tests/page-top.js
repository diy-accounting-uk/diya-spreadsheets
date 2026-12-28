// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// page-top.js — puts the page at its top and waits until it stands there.
//
// The books pages keep a header at the top of the screen, and the guides keep
// the consent banner at its foot. axe counts a control that stands partly
// under a button of either as too small a target. Where a page stands after
// it has opened a month or shown a picture is chance, so an audit starts from
// the top, where a page always stands the same.

// Frames in a row at the top, so that a scroll the page makes late is undone.
const QUIET_FRAMES = 5;

export async function standAtTop(page) {
  await page.evaluate(
    (quietFrames) =>
      new Promise((resolve) => {
        let quiet = 0;
        const look = () => {
          quiet = window.scrollY === 0 ? quiet + 1 : 0;
          if (quiet === 0) window.scrollTo({ top: 0, behavior: "instant" });
          if (quiet === quietFrames) resolve();
          else requestAnimationFrame(look);
        };
        look();
      }),
    QUIET_FRAMES,
  );
}
