// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/computed-colours.js
// The colours that an element shows once its transitions are over, and the contrast of its words.

// The words, the fill and the edge of an element as [red, green, blue]. A fill with no colour of its own is the one behind it.
export async function coloursOf(locator) {
  return locator.evaluate(async (element) => {
    await Promise.allSettled(element.getAnimations().map((animation) => animation.finished));
    const parts = (colour) => {
      const [red, green, blue, alpha = 1] = colour.match(/[\d.]+/g).map(Number);
      return { rgb: [red, green, blue], alpha };
    };
    let fill = null;
    for (let at = element; at && !fill; at = at.parentElement) {
      const { rgb, alpha } = parts(getComputedStyle(at).backgroundColor);
      if (alpha === 1) fill = rgb;
      else if (alpha > 0) throw new Error("a fill that is part transparent is not read");
    }
    const style = getComputedStyle(element);
    return { words: parts(style.color).rgb, fill: fill || [255, 255, 255], edge: parts(style.borderTopColor).rgb };
  });
}

function luminance(rgb) {
  const [red, green, blue] = rgb.map((value) => value / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

// The WCAG contrast ratio of the words on the fill.
export function contrastOf({ words, fill }) {
  const [light, dark] = [luminance(words), luminance(fill)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}
