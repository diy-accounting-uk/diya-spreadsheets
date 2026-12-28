// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// The download page loads this straight after the thank-you section, so that a donor's page has the section before the
// browser paints what is below it.

const SHARE_HOME = "https://spreadsheets.diyaccounting.co.uk/";
const SHARE_TEXT = "Free UK bookkeeping spreadsheets for sole traders and small companies, from DIY Accounting.";

// The spreadsheets home page, tagged so GA4 credits the visit to the network it was shared on.
function shareUrl(network) {
  return SHARE_HOME + "?utm_source=share&utm_medium=" + encodeURIComponent(network);
}

function shareHref(network) {
  const url = encodeURIComponent(shareUrl(network));
  const text = encodeURIComponent(SHARE_TEXT);
  switch (network) {
    case "x":
      return "https://twitter.com/intent/tweet?url=" + url + "&text=" + text;
    case "facebook":
      return "https://www.facebook.com/sharer/sharer.php?u=" + url;
    case "linkedin":
      return "https://www.linkedin.com/sharing/share-offsite/?url=" + url;
    case "whatsapp":
      return "https://wa.me/?text=" + encodeURIComponent(SHARE_TEXT + " " + shareUrl(network));
    case "email":
      return (
        "mailto:?subject=" +
        encodeURIComponent("Free bookkeeping spreadsheets") +
        "&body=" +
        encodeURIComponent(SHARE_TEXT + "\n\n" + shareUrl(network))
      );
    default:
      return shareUrl(network);
  }
}

// The thank-you and share links a donor sees on the page Stripe or PayPal returns them to.
function showDonationThanks() {
  const section = document.getElementById("donation-thanks");
  if (!section) return;
  const status = document.getElementById("share-status");
  const nativeButton = document.getElementById("share-native");
  const links = document.getElementById("share-links");
  links.querySelectorAll("a[data-network]").forEach(function (link) {
    link.href = shareHref(link.dataset.network);
  });
  links.querySelector('[data-network="copy"]').addEventListener("click", function () {
    const url = shareUrl("copy");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(
        function () {
          status.textContent = "Link copied.";
        },
        function () {
          status.textContent = url;
        },
      );
    } else {
      status.textContent = url;
    }
  });
  if (typeof navigator.share === "function") {
    nativeButton.classList.remove("hidden");
    links.classList.add("hidden");
    nativeButton.addEventListener("click", function () {
      navigator.share({ title: "DIY Accounting Spreadsheets", text: SHARE_TEXT, url: shareUrl("native") }).catch(function () {});
    });
  }
  // The download follows once the catalogue is in, and its links go above the rest of the page.
  if (sessionStorage.getItem("donateFilename")) section.classList.add("awaiting-package");
  section.classList.remove("hidden");
}

const pageParams = new URLSearchParams(window.location.search);
if (pageParams.get("st") === "Completed" || pageParams.get("stripe") === "success") showDonationThanks();
