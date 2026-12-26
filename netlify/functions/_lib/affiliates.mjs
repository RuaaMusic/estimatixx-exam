// Affiliate program registry + rules (Dec 26, 2026).
//
// Robbie's settled terms: $10.00 flat per completed sale, invite-only,
// paid monthly in arrears on sales that stuck (no commission on a
// refunded enrollment), and NO self-referral — an affiliate never
// earns on their own enrollment or one they pay for. A commission
// exists only when the sale is FLAGGED with the affiliate's code in
// the system: tracking is by code only, no flag, no commission.
//
// This module is the server-side source of truth for which codes are
// valid. The paper register lives at
// ~/workspace/estimatixx_affiliate/Estimatixx_Affiliate_Register.xlsx
// and the program rules in the Affiliate Program Guidelines PDF in
// the same folder. When a code is issued or revoked, update BOTH
// this list and the register in the same pass.
//
// A student's record carries the flag as `affiliateCode`. It is set
// exactly once — the first valid code attached wins, and attaching a
// code never blocks or delays an enrollment: an unknown code is
// simply ignored everywhere except the explicit /api/referral
// endpoint, where the student asked directly and gets a direct answer.

import { normalizeEmail, namesMatch } from "./util.mjs";

export const AFFILIATE_COMMISSION_USD = 10;

export const AFFILIATES = [
  {
    code: "EMC-SAMUEL",
    name: "Samuel Jones",
    email: "samuell50@comcast.net",
    status: "active", // active | revoked
    issuedAt: "2026-12-26",
  },
];

// Codes as people actually type them: any case, stray spaces.
export function normalizeAffiliateCode(input) {
  return String(input || "").trim().toUpperCase().replace(/\s+/g, "");
}

export function findAffiliate(input) {
  const code = normalizeAffiliateCode(input);
  if (!code) return null;
  return AFFILIATES.find((a) => a.code === code && a.status === "active") || null;
}

// Self-referral guard: the code belongs to THIS student — their email
// is the affiliate's email on file, or their name is the affiliate's
// name. Either match voids the attachment.
export function isSelfReferral(affiliate, { name, email }) {
  if (!affiliate) return false;
  if (affiliate.email && email && normalizeEmail(affiliate.email) === normalizeEmail(email)) return true;
  if (affiliate.name && name && namesMatch(affiliate.name, name)) return true;
  return false;
}

// Decide what an offered referral code means for a student record.
//   { affiliateCode: "EMC-XXXX", reason: "attached" }     -> store it
//   { affiliateCode: null, reason: "none" }               -> nothing offered
//   { affiliateCode: null, reason: "unknown_code" }       -> not a live code
//   { affiliateCode: null, reason: "self_referral" }      -> their own code
export function resolveReferral(input, student) {
  if (input == null || String(input).trim() === "") return { affiliateCode: null, reason: "none" };
  const affiliate = findAffiliate(input);
  if (!affiliate) return { affiliateCode: null, reason: "unknown_code" };
  if (isSelfReferral(affiliate, student)) return { affiliateCode: null, reason: "self_referral" };
  return { affiliateCode: affiliate.code, reason: "attached" };
}
