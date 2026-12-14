// Shared helpers: access codes, owner auth, JSON responses.

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// Unambiguous alphabet (no 0/O, 1/I/L) for student-friendly codes.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function generateCode() {
  const bytes = randomBytes(6);
  let suffix = "";
  for (let i = 0; i < 6; i++) suffix += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return `EMC-${suffix}`;
}

export function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

export function normalizeName(name) {
  return String(name || "").trim().replace(/\s+/g, " ");
}

// A code record matches when the code exists AND the name/email the
// student types match the name/email the code was issued to.
export function findMatchingCode(codes, { code, name, email }) {
  const wanted = String(code || "").trim().toUpperCase();
  const record = codes.find((c) => c.code === wanted);
  if (!record) return { error: "not_found" };
  if (
    normalizeEmail(record.email) !== normalizeEmail(email) ||
    normalizeName(record.name).toLowerCase() !== normalizeName(name).toLowerCase()
  ) {
    return { error: "mismatch" };
  }
  return { record };
}

// Attempt cap (Robbie's rule, Dec 14, 2026): every access code includes
// this many exam attempts; each paid $15.00 retake adds exactly one more.
export const INCLUDED_ATTEMPTS = 3;
export const RETAKE_FEE_USD = 15;

export function attemptsAllowed(record) {
  return INCLUDED_ATTEMPTS + (record.retakeCredits || 0);
}

export const CODE_ERROR_MESSAGE =
  "That access code was not recognized for this name and email. Check your enrollment email for the exact code, name and email used at enrollment — or call 1-800-641-0027 for help.";

// --- Owner auth -------------------------------------------------------
// The owner logs in with OWNER_PASSWORD (env var). The returned token is
// an HMAC of a fixed label keyed by the password; it never contains the
// password and is useless without it. Compared in constant time.

export function ownerToken() {
  const pw = process.env.OWNER_PASSWORD || "";
  return createHmac("sha256", pw).update("estimatixx-owner-v1").digest("hex");
}

export function checkOwnerPassword(password) {
  const expected = process.env.OWNER_PASSWORD || "";
  if (!expected || !password) return false;
  const a = createHash("sha256").update(String(password)).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export function isOwnerRequest(req) {
  const token = req.headers.get("x-owner-token") || "";
  if (!token || !process.env.OWNER_PASSWORD) return false;
  const expected = ownerToken();
  const a = createHash("sha256").update(token).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

// --- Responses --------------------------------------------------------

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export async function readJsonBody(req) {
  try {
    return await req.json();
  } catch {
    return {};
  }
}
