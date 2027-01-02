// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// Safe wrapper - gtag may not be loaded if blocked by consent/adblocker
function trackEvent(eventName, params) {
  if (typeof gtag === "function") {
    gtag("event", eventName, params);
  }
}

// Fires the runner_download event this page's own runner link calls on
// click, once that link exists. Kept here, apart from the link itself, so
// this event reads consistently with the DIYA-GL pages' book_loaded and
// book_saved events for a downloads-to-donations ratio.
function trackRunnerDownload(product) {
  const built = buildRunnerDownloadEvent(product);
  trackEvent(built.name, built.params);
}

let catalogue = null;

function showDownloadAvailable(filename, productId) {
  var fileUrl = zipAddress(filename);
  var availableSection = document.getElementById("download-available");
  var availableBtn = document.getElementById("download-available-btn");
  var availableLink = document.getElementById("download-available-link");
  if (availableSection) {
    availableBtn.href = fileUrl;
    availableLink.href = fileUrl;
    availableLink.textContent = filename;
    showLinkedPackageNote(document.getElementById("download-available-linked-note"), productId);
    availableSection.classList.remove("hidden");
    // The reader has just donated or downloaded: show the thank-you placement in place of the page one.
    renderSubmitStep(document.getElementById("submit-step-thanks"), submitStepForProduct(productId, "donate-thanks"));
    renderSubmitStep(document.getElementById("submit-step-download"), null);
    renderAfterDownload(document.getElementById("after-download"), productId);
    document.getElementById("donation-thanks").scrollIntoView({ behavior: "smooth" });
  }
}

// The provider that has just sent a donor back to this page, or null on any other visit.
function donationProvider() {
  const params = new URLSearchParams(window.location.search);
  if (params.get("stripe") === "success") return "stripe";
  if (params.get("st") === "Completed") return "paypal";
  return null;
}

// The package a returning donor chose before the donation. A donation for a generated package is for no file of the
// site, whatever file an earlier visit to the donate page left behind.
function donorsPackage() {
  if (!donationProvider() || readPendingGenerate(sessionStorage.getItem(GENERATE_PENDING_KEY))) return null;
  return sessionStorage.getItem("donateFilename");
}

function zipAddress(filename) {
  return "/zips/" + encodeURIComponent(filename);
}

function loadCatalogue() {
  const xhr = new XMLHttpRequest();
  const showWhatWaited = function () {
    document.getElementById("donation-thanks").classList.remove("awaiting-package");
  };
  const couldNotLoad = function () {
    showWhatWaited();
    document.getElementById("download-form").classList.replace("awaiting-catalogue", "no-catalogue");
    const description = document.getElementById("product-description");
    const filename = donorsPackage();
    if (!filename) {
      description.textContent = "Could not load product catalogue. Please try again later.";
      return;
    }
    description.textContent = "Could not load product catalogue. You can still download the package you chose.";
    document.getElementById("chosen-package-name").textContent = filename;
    document.getElementById("chosen-package-link").href = zipAddress(filename);
    document.getElementById("chosen-package").classList.remove("hidden");
  };
  xhr.open("GET", "catalogue.toml", true);
  xhr.onload = function () {
    if (xhr.status === 200) {
      catalogue = TomlParser.parse(xhr.responseText);
      initForm();
      showWhatWaited();
    } else {
      couldNotLoad();
    }
  };
  xhr.onerror = couldNotLoad;
  xhr.send();
}

function initForm() {
  const products = catalogue.products || [];
  const productSelect = document.getElementById("product-select");

  // Populate product dropdown
  productSelect.innerHTML = "";
  for (let i = 0; i < products.length; i++) {
    const opt = document.createElement("option");
    opt.value = products[i].id;
    opt.textContent = products[i].name;
    productSelect.appendChild(opt);
  }

  // Set product from URL query parameter if present, or to the one the returning donor downloads
  const params = new URLSearchParams(window.location.search);
  const provider = donationProvider();
  const urlProduct = params.get("product") || (provider ? sessionStorage.getItem("donateProduct") : null);
  if (urlProduct) {
    for (let j = 0; j < products.length; j++) {
      if (products[j].id === urlProduct) {
        productSelect.value = urlProduct;
        break;
      }
    }
  }

  // Show the form
  document.getElementById("download-form").classList.remove("awaiting-catalogue");
  updatePeriods();
  updateTitle();

  // Detect donation return (Stripe or PayPal) and auto-trigger download from sessionStorage
  const pendingGenerate = readPendingGenerate(sessionStorage.getItem(GENERATE_PENDING_KEY));
  if (pendingGenerate) {
    sessionStorage.removeItem(GENERATE_PENDING_KEY);
    resumeGeneratedPackage(pendingGenerate, provider !== null, provider);
    return;
  }
  if (provider) {
    const savedFilename = sessionStorage.getItem("donateFilename");
    const savedProduct = sessionStorage.getItem("donateProduct");
    const savedAmount = sessionStorage.getItem("donateAmount");
    const savedCurrency = sessionStorage.getItem("donateCurrency") || "GBP";
    sessionStorage.removeItem("donateFilename");
    sessionStorage.removeItem("donateProduct");
    sessionStorage.removeItem("donateAmount");
    sessionStorage.removeItem("donateCurrency");
    if (savedFilename) {
      const amount = savedAmount !== null ? parseFloat(savedAmount) : null;
      trackEvent("donate", buildPurchaseEvent(provider, savedProduct, amount, savedCurrency));
      choosePackage(savedFilename);
      showDownloadAvailable(savedFilename, savedProduct);
      window.location = zipAddress(savedFilename);
      return;
    }
  }
}

// Back from a donation for a generated Company package: the Company product and the year end in
// the lists, then the package built (paid) or the donation choice again (not paid).
function resumeGeneratedPackage(entry, paid, provider) {
  const productSelect = document.getElementById("product-select");
  productSelect.value = "Company";
  updateTitle();
  updatePeriods();
  const product = getSelectedProduct();
  const packageIndex = product ? packageIndexForYearEnd(product.periods, entry.yearEnd) : -1;
  if (packageIndex >= 0) {
    document.getElementById("period-select").value = packageIndex;
    updateLinks();
  }
  if (paid) {
    const amount = entry.donation === "custom" ? null : parseFloat(entry.donation);
    trackEvent("donate", buildPurchaseEvent(provider, generatedPackageWords(entry), amount, "GBP"));
  }
  generatePackage.resume(entry, paid);
}

function getSelectedProduct() {
  if (!catalogue) return null;
  const productId = document.getElementById("product-select").value;
  const products = catalogue.products || [];
  for (let i = 0; i < products.length; i++) {
    if (products[i].id === productId) return products[i];
  }
  return null;
}

function updateTitle() {
  const product = getSelectedProduct();
  renderSubmitStep(document.getElementById("submit-step-download"), product ? submitStepForProduct(product.id, "download") : null);
  showLinkedPackageNote(document.getElementById("download-linked-note"), product ? product.id : null);
  renderGuideLine(document.getElementById("download-guide-line"), product ? product.id : null);
  document.getElementById("download-vat-payment-note").classList.toggle("hidden", !product || product.id !== "SelfEmployed");
  if (product) {
    document.getElementById("product-title").textContent = "Download " + product.name;
    document.getElementById("product-description").textContent = product.description;
    trackEvent("view_item", {
      currency: "GBP",
      value: 0,
      items: [
        {
          item_id: product.id,
          item_name: product.name,
          price: 0,
          currency: "GBP",
        },
      ],
    });
  }
}

function updateCompanyLookup() {
  const product = getSelectedProduct();
  document.getElementById("company-lookup").classList.toggle("hidden", !product || product.id !== "Company");
}

function updatePeriods() {
  updateCompanyLookup();
  const product = getSelectedProduct();
  const periodSelect = document.getElementById("period-select");
  periodSelect.innerHTML = "";

  if (!product || !product.periods || product.periods.length === 0) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "No periods available";
    periodSelect.appendChild(opt);
    return;
  }

  for (let i = 0; i < product.periods.length; i++) {
    const period = product.periods[i];
    const opt = document.createElement("option");
    opt.value = i;
    opt.textContent = period.label + " (" + period.format + ")";
    periodSelect.appendChild(opt);
  }

  // Default selection: most recent year-end within 13 months of today.
  // Periods are listed newest-first. Pick the first one within the cutoff.
  // This selects the current accounting period (e.g. Apr 2026 on 2 Apr 2026).
  var now = new Date();
  var cutoff = new Date(now.getFullYear(), now.getMonth() + 13, 0);
  var defaultIdx = 0;
  for (var i = 0; i < product.periods.length; i++) {
    var periodDate = new Date(product.periods[i].date + "T00:00:00");
    if (periodDate <= cutoff) {
      defaultIdx = i;
      break;
    }
  }
  periodSelect.value = defaultIdx;

  updateLinks();
}

function getSelectedPeriod() {
  const product = getSelectedProduct();
  if (!product) return null;
  const idx = parseInt(document.getElementById("period-select").value, 10);
  if (isNaN(idx) || !product.periods[idx]) return null;
  return product.periods[idx];
}

// "2027-03-31" as "March 2027".
function monthAndYear(isoDate) {
  const parts = isoDate.split("-");
  return COMPANY_MONTH_NAMES[Number(parts[1]) - 1] + " " + parts[0];
}

// Puts the period list on the package with this filename, when the selected product has it.
function choosePackage(filename) {
  const product = getSelectedProduct();
  const packageIndex = product ? product.periods.findIndex((period) => period.filename === filename) : -1;
  if (packageIndex === -1) return;
  document.getElementById("period-select").value = packageIndex;
  updateLinks();
}

function updateLinks() {
  const product = getSelectedProduct();
  const period = getSelectedPeriod();
  if (!product || !period) return;

  const filename = period.filename;

  // Donate link passes parameters
  const donateBtn = document.getElementById("download-donate-btn");
  donateBtn.href = "donate.html?product=" + encodeURIComponent(product.id) + "&filename=" + encodeURIComponent(filename);
  donateBtn.textContent = "Download for " + monthAndYear(period.date) + " with optional donation";
  document.getElementById("download-site-package").textContent = filename;
}

document.getElementById("product-select").addEventListener("change", function () {
  updateTitle();
  updatePeriods();
});
document.getElementById("period-select").addEventListener("change", updateLinks);

const generatePackage = initGeneratePackage();

initCompanyLookup(
  function () {
    const product = getSelectedProduct();
    return product ? product.periods : [];
  },
  function (packageIndex) {
    document.getElementById("period-select").value = packageIndex;
    updateLinks();
  },
  generatePackage.choose,
);

// GA4 ecommerce: begin_checkout when user clicks "Download with optional donation"
document.getElementById("download-donate-btn").addEventListener("click", function () {
  const product = getSelectedProduct();
  if (product) {
    trackEvent("begin_checkout", {
      currency: "GBP",
      value: 0,
      items: [
        {
          item_id: product.id,
          item_name: product.name,
          price: 0,
          currency: "GBP",
        },
      ],
    });
  }
});

// Each product's single-file offline runner, downloaded straight off its
// own link -- no product/period selection first, so this fires on click
// rather than waiting on updateLinks() the way the packaged download's own
// GA4 event does.
document.querySelectorAll(".runner-download-link").forEach(function (link) {
  link.addEventListener("click", function () {
    trackRunnerDownload(link.dataset.product);
  });
});

loadCatalogue();
