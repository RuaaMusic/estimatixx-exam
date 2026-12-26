// Affiliate program registry + rules (Dec 26, 2026).
//
// Robbie's settled terms: $10.00 flat per completed sale, paid
// monthly in arrears on sales that stuck (no commission on a
// refunded enrollment), and NO self-referral — an affiliate never
// earns on their own enrollment or one they pay for. A commission
// exists only when the sale is FLAGGED with the affiliate's code in
// the system: tracking is by code only, no flag, no commission.
//
// The program opened with owner-issued (invited) codes — the static
// AFFILIATES list below. On Dec 26, 2026 Robbie opened registration
// to the public on the training website: anyone can register at
// estimatixxtraining.com/affiliates.html and the system assigns
// their code on the spot (see register-affiliate.mjs). Website
// registrations are stored in the "affiliates" collection and merged
// with the static list by loadAffiliateRegistry(); every lookup that
// must recognize a website code uses the *Any variants below, which
// run the exact same rules over the merged registry.
//
// This module is the server-side source of truth for which codes are
// valid. The paper register lives at
// ~/workspace/estimatixx_affiliate/Estimatixx_Affiliate_Register.xlsx
// and the program rules in the Affiliate Program Guidelines PDF in
// the same folder. Owner-issued codes are added to BOTH this list
// and the register; website registrations land in the store and in
// the owner window's affiliate register automatically.
//
// A student's record carries the flag as `affiliateCode`. It is set
// exactly once — the first valid code attached wins, and attaching a
// code never blocks or delays an enrollment: an unknown code is
// simply ignored everywhere except the explicit /api/referral
// endpoint, where the student asked directly and gets a direct answer.

import { normalizeEmail, namesMatch } from "./util.mjs";
import { readCollection, writeCollection } from "./store.mjs";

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

function findAffiliateIn(list, input) {
  const code = normalizeAffiliateCode(input);
  if (!code) return null;
  return list.find((a) => a.code === code && a.status === "active") || null;
}

export function findAffiliate(input) {
  return findAffiliateIn(AFFILIATES, input);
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
function resolveReferralIn(list, input, student) {
  if (input == null || String(input).trim() === "") return { affiliateCode: null, reason: "none" };
  const affiliate = findAffiliateIn(list, input);
  if (!affiliate) return { affiliateCode: null, reason: "unknown_code" };
  if (isSelfReferral(affiliate, student)) return { affiliateCode: null, reason: "self_referral" };
  return { affiliateCode: affiliate.code, reason: "attached" };
}

export function resolveReferral(input, student) {
  return resolveReferralIn(AFFILIATES, input, student);
}

// --- Website registrations (Dec 26, 2026) -----------------------------
// Public registration on the training website assigns a code on the
// spot. Registrations live in the "affiliates" store collection, in
// exactly the registry shape above (plus an optional phone), with
// source "Website registration". The merged registry — static
// owner-issued codes first, then website registrations — is what the
// *Any lookups and the owner window's affiliate register use.

export const AFFILIATE_COLLECTION = "affiliates";
export const WEBSITE_SOURCE = "Website registration";

export async function loadRegisteredAffiliates() {
  const stored = await readCollection(AFFILIATE_COLLECTION);
  return Array.isArray(stored) ? stored : [];
}

export async function loadAffiliateRegistry() {
  const stored = await loadRegisteredAffiliates();
  const seen = new Set(AFFILIATES.map((a) => a.code));
  return [...AFFILIATES, ...stored.filter((a) => a && a.code && !seen.has(a.code))];
}

export async function findAffiliateAny(input) {
  return findAffiliateIn(await loadAffiliateRegistry(), input);
}

export async function resolveReferralAny(input, student) {
  return resolveReferralIn(await loadAffiliateRegistry(), input, student);
}

// Website codes are course-neutral on purpose: one code earns on
// either course (the owner-issued EMC-SAMUEL already works that way),
// and the AFF- prefix can never be mistaken for a student access
// code (EMC-/PSA- + six characters). Format: AFF-<FIRSTNAME>, with a
// number appended on collision — AFF-JAMIE, AFF-JAMIE2, AFF-JAMIE3.
export function affiliateCodeBase(name) {
  const first = String(name || "").trim().split(/\s+/)[0] || "";
  const letters = first
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(0, 14);
  return `AFF-${letters || "MEMBER"}`;
}

export function nextAffiliateCode(registry, name) {
  const base = affiliateCodeBase(name);
  const taken = new Set(registry.map((a) => a.code));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

// Register one website applicant. An email that is already on file —
// owner-issued or website-registered — gets its EXISTING code back
// instead of a second one (one code per person). A match on a revoked
// record is reported as such so the endpoint can answer plainly
// instead of handing out a dead code.
//   -> { affiliate, existing: boolean, revoked?: boolean }
export async function registerWebsiteAffiliate({ name, email, phone }) {
  const registry = await loadAffiliateRegistry();
  const byEmail = registry.find(
    (a) => a.email && normalizeEmail(a.email) === normalizeEmail(email),
  );
  if (byEmail) {
    if (byEmail.status !== "active") return { affiliate: byEmail, existing: true, revoked: true };
    return { affiliate: byEmail, existing: true };
  }
  const record = {
    code: nextAffiliateCode(registry, name),
    name,
    email,
    ...(phone ? { phone } : {}),
    status: "active",
    issuedAt: new Date().toISOString().slice(0, 10),
    source: WEBSITE_SOURCE,
  };
  const stored = await loadRegisteredAffiliates();
  stored.push(record);
  await writeCollection(AFFILIATE_COLLECTION, stored);
  return { affiliate: record, existing: false };
}
