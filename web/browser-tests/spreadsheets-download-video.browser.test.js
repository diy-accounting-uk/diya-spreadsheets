// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/spreadsheets-download-video.browser.test.js
// The DIY Accounting Submit video in the download page's Submit step, one per product with a filing.

import { test, expect } from "@playwright/test";
import path from "node:path";
import { startStaticServer } from "./serve.js";

const publicDir = path.join(process.cwd(), "web/spreadsheets.diyaccounting.co.uk/public");
const embedUrl = "https://www.youtube-nocookie.com/embed/**";
const VIDEOS = "guides/help-videos.json";

function product(id, name) {
  return `[[products]]
id = "${id}"
name = "${name}"
description = "${name} accounts"

  [[products.periods]]
  date = "2026-04-05"
  label = "5 April 2026"
  short = "Apr26"
  format = "Excel 2007"
  filename = "GB Accounts ${name} 2026-04-05 (Apr26) Excel 2007.zip"
`;
}

const catalogue = [
  `generated = "2026-11-22"\n`,
  product("Company", "Company"),
  product("SelfEmployed", "Self Employed"),
  product("TaxiDriver", "Taxi Driver"),
  product("BasicSoleTrader", "Basic Sole Trader"),
].join("\n");

let server;

test.beforeAll(async () => {
  server = await startStaticServer(publicDir);
});

test.afterAll(async () => {
  await server.close();
});

const stepOf = (page) => page.locator("#submit-step-download");
const playButton = (page) => stepOf(page).getByRole("button", { name: /^Play the video: / });
const player = (page) => stepOf(page).locator("iframe");

async function openPage(page, productId) {
  await page.route(`${server.baseUrl}/catalogue.toml`, (route) =>
    route.fulfill({ status: 200, contentType: "text/plain", body: catalogue }),
  );
  await page.route(embedUrl, (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>video</title>" }),
  );
  await page.goto(`${server.baseUrl}/download.html?product=${productId}`);
}

test.describe("Download page Submit video", () => {
  for (const [productId, youtubeId, videoId, title] of [
    ["Company", "QcUw4ohqQ_I", "file-micro-entity-accounts", "File micro-entity accounts online with DIY Accounting Submit"],
    [
      "SelfEmployed",
      "AaWO9Z0gdCE",
      "vat-from-excel-self-employed",
      "File a VAT return from an Excel spreadsheet with DIY Accounting Submit",
    ],
    ["TaxiDriver", "AaWO9Z0gdCE", "vat-from-excel-self-employed", "File a VAT return from an Excel spreadsheet with DIY Accounting Submit"],
  ]) {
    test(`${productId} names its Submit video and plays it from the no-cookie host after a press`, async ({ page }) => {
      const asked = [];
      page.on("request", (request) => {
        if (request.url().includes("youtube")) asked.push(request.url());
      });
      await openPage(page, productId);
      await expect(playButton(page)).toHaveText(`Play the video: ${title}`);
      await expect(stepOf(page).getByRole("link", { name: "Open the video on its own page" })).toHaveAttribute(
        "href",
        `https://submit.diyaccounting.co.uk/watch/${videoId}`,
      );
      await playButton(page).scrollIntoViewIfNeeded();
      expect(asked).toEqual([]);

      const embedRequest = page.waitForRequest(embedUrl);
      await playButton(page).click();
      expect((await embedRequest).url()).toBe(`https://www.youtube-nocookie.com/embed/${youtubeId}?rel=0&autoplay=1`);
      await expect(player(page)).toHaveAttribute("title", title);
      await expect(player(page)).toBeFocused();
      await expect(playButton(page)).toHaveCount(0);
    });
  }

  for (const choice of ["granted", "denied", null]) {
    test(`the video's place holds the play button when the cookie choice is ${choice ?? "not made"}`, async ({ page }) => {
      if (choice) await page.addInitScript((value) => localStorage.setItem("consent.analytics", value), choice);
      await openPage(page, "Company");
      const [box, button, line] = await Promise.all([
        stepOf(page).locator(".submit-step-video").boundingBox(),
        playButton(page).boundingBox(),
        stepOf(page).locator(".submit-step-video p").boundingBox(),
      ]);
      expect(button.y).toBeCloseTo(box.y, 0);
      expect(line.y - (button.y + button.height)).toBeLessThan(16);
      await expect(playButton(page)).toHaveCSS("background-color", "rgb(16, 104, 104)");
    });
  }

  test("a blocked YouTube leaves the player in its own colour over the link to the video's page", async ({ page }) => {
    await openPage(page, "Company");
    await page.unroute(embedUrl);
    const refused = page.waitForEvent("requestfailed", (request) => request.url().includes("youtube-nocookie"));
    await page.route(embedUrl, (route) => route.abort());
    await playButton(page).click();
    await refused;
    await expect(player(page)).toHaveCSS("background-color", "rgb(16, 104, 104)");
    await expect(stepOf(page).getByRole("link", { name: "Open the video on its own page" })).toBeVisible();
  });

  test("a list of videos that does not come leaves the link alone, with no space over it", async ({ page }) => {
    await openPage(page, "Company");
    await page.route(`${server.baseUrl}/${VIDEOS}`, (route) => route.fulfill({ status: 503, body: "" }));
    const reported = page.waitForEvent("pageerror");
    await playButton(page).click();
    expect((await reported).message).toBe(`${VIDEOS} answered 503`);
    await expect(playButton(page)).toHaveCount(0);
    await expect(player(page)).toHaveCount(0);
    const box = await stepOf(page).locator(".submit-step-video").boundingBox();
    expect(box.height).toBeLessThan(60);
  });

  test("Basic Sole Trader has no Submit step and no video", async ({ page }) => {
    await openPage(page, "BasicSoleTrader");
    await expect(page.locator("#product-title")).toHaveText("Download Basic Sole Trader");
    await expect(stepOf(page)).toBeHidden();
    await expect(page.locator(".submit-step-video")).toHaveCount(0);
  });

  test("a change of product takes the player away and names the new product's video", async ({ page }) => {
    await openPage(page, "Company");
    await playButton(page).click();
    await expect(player(page)).toHaveCount(1);
    await page.locator("#product-select").selectOption("BasicSoleTrader");
    await expect(stepOf(page)).toBeHidden();
    await expect(page.locator(".submit-step-video")).toHaveCount(0);
    await page.locator("#product-select").selectOption("Company");
    await playButton(page).click();
    await expect(player(page)).toHaveCount(1);
    await page.locator("#product-select").selectOption("SelfEmployed");
    await expect(player(page)).toHaveCount(0);
    await expect(playButton(page)).toContainText("File a VAT return from an Excel spreadsheet");
  });

  for (const width of [320, 390, 1440]) {
    test(`at ${width} pixels the player takes the play button's place, at least 200 by 200 and inside the page`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await openPage(page, "Company");
      const button = await playButton(page).boundingBox();
      await playButton(page).click();
      await expect(player(page)).toHaveCount(1);
      const video = await player(page).boundingBox();
      const step = await stepOf(page).boundingBox();
      expect([video.width, video.height]).toEqual([button.width, button.height]);
      expect(video.width).toBeGreaterThanOrEqual(200);
      expect(video.height).toBeGreaterThanOrEqual(200);
      expect(video.x).toBeGreaterThanOrEqual(step.x);
      expect(video.x + video.width).toBeLessThanOrEqual(step.x + step.width + 0.5);
      expect(video.x + video.width).toBeLessThanOrEqual(width);
    });
  }

  test("the download button comes before the Submit step and its video", async ({ page }) => {
    await openPage(page, "Company");
    await expect(playButton(page)).toHaveCount(1);
    const order = await page.evaluate(() => {
      const button = document.getElementById("download-donate-btn");
      const video = document.querySelector("#submit-step-download .submit-step-video");
      return Boolean(button.compareDocumentPosition(video) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    expect(order).toBe(true);
  });
});
