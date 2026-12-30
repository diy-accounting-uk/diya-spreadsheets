// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// Where a Self Employed bank entry lands on Bank.xlsx or Cash.xlsx: which
// block, under which code and with which sign. The Company's four workbooks
// have the same rule over their own codes (ltdBankPlacement, ltd-layout.js).

import { BANK_LAYOUTS } from "../products/se/layout.js";

// A Company book splits its HMRC payments four ways: PAYE under "RP", VAT
// under "RV", CIS under "RC" and corporation tax under "RT". Both Self
// Employed workbooks carry a single "HMRC Payments" column instead
// (Bank.xlsx AA, Cash.xlsx W), analysed under "RP", so a payment coded for
// any of the other three lands in that one column. Receipts keep their own
// letters -- Bank.xlsx has an "HMRC Refunded" column under "RV".
const SE_HMRC_PAYMENT_CODE = "RP";
const COMPANY_TAX_PAYMENT_CODES = new Set(["RV", "RC", "RT"]);

/**
 * Where a bank entry lands in its workbook's month tab. Money back under a
 * code that its own block has no column for, such as a refund of bank
 * charges, lands in the block that has one, with its amount negated.
 * @param {string} fileName - Bank.xlsx or Cash.xlsx
 * @param {boolean} isReceipt - money in (debitCreditCode "D", direction "in")
 * @param {string} code - the entry's bank code letter
 * @param {number} amount - the entry's own amount, positive
 * @returns {{receipt: boolean, code: string, amount: number, analysed: boolean}}
 *   the block it lands in, the code and the signed amount it lands with, and
 *   whether that block has a column for the code
 */
export function seBankPlacement(fileName, isReceipt, code, amount) {
  const { receiptCodes, paymentCodes } = BANK_LAYOUTS[fileName];
  const ownCode = !isReceipt && COMPANY_TAX_PAYMENT_CODES.has(code) ? SE_HMRC_PAYMENT_CODE : code;
  if ((isReceipt ? receiptCodes : paymentCodes).has(ownCode)) return { receipt: isReceipt, code: ownCode, amount, analysed: true };
  if ((isReceipt ? paymentCodes : receiptCodes).has(code)) return { receipt: !isReceipt, code, amount: -amount, analysed: true };
  return { receipt: isReceipt, code: ownCode, amount, analysed: false };
}
