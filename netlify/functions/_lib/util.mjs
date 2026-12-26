// Shared helpers: access codes, owner auth, JSON responses.

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// Unambiguous alphabet (no 0/O, 1/I/L) for student-friendly codes.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function generateCode(prefix = "EMC") {
  const bytes = randomBytes(6);
  let suffix = "";
  for (let i = 0; i < 6; i++) suffix += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return `${prefix}-${suffix}`;
}

// Every code a typed value could mean (Dec 26, 2026 — two courses,
// two prefixes). A fully-prefixed code means exactly that code; the
// bare six characters could belong to either course, so both are
// candidates and the record lookup decides.
export function codeCandidates(code) {
  const raw = String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (raw.startsWith("PSA") && raw.length > 3) return [`PSA-${raw.slice(3)}`];
  if (raw.startsWith("EMC") && raw.length > 3) return [`EMC-${raw.slice(3)}`];
  if (raw.length === 6) return [`EMC-${raw}`, `PSA-${raw}`];
  const trimmed = String(code || "").trim().toUpperCase();
  return trimmed ? [trimmed] : [];
}

export function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

export function normalizeName(name) {
  return String(name || "").trim().replace(/\s+/g, " ");
}

// Access codes as students actually type them: lower case, stray
// spaces, a missing hyphen ("EMCJHCFBW"), or just the six characters
// after the hyphen. This changes formatting only — the six secret
// characters still have to be exactly right.
export function normalizeCode(code) {
  const raw = String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (raw.startsWith("EMC") && raw.length > 3) return `EMC-${raw.slice(3)}`;
  if (raw.length === 6) return `EMC-${raw}`;
  return String(code || "").trim().toUpperCase();
}

// Forgiving name comparison (Dec 20, 2026 — a paid student was locked
// out of his own coursework). Case, extra spaces, accents and
// punctuation do not matter, name suffixes (Jr, Sr, II...) are
// ignored, and a middle name or initial may be present on one side
// and missing on the other: "samuel  JONES" matches an enrollment
// recorded as "Samuel L. Jones". The access code and the email must
// still match exactly — those are the real keys; the name is only a
// third check, and Stripe does not always record it the way the
// student writes it.
const NAME_SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv", "v", "md", "phd", "esq"]);

export function nameTokens(name) {
  const tokens = String(name || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  while (tokens.length > 1 && NAME_SUFFIXES.has(tokens[tokens.length - 1])) tokens.pop();
  return tokens;
}

export function namesMatch(a, b) {
  const x = nameTokens(a);
  const y = nameTokens(b);
  if (!x.length || !y.length) return false;
  if (x.join(" ") === y.join(" ")) return true;
  // Same first and last name; anything in the middle may differ or
  // be missing on either side.
  return x.length >= 2 && y.length >= 2 && x[0] === y[0] && x[x.length - 1] === y[y.length - 1];
}

// A code record matches when the code exists AND the name/email the
// student types match the name/email the code was issued to.
// On a mismatch the record and a reason category come back too, for
// the OWNER's activity log only — callers must never put either in a
// student-facing response (the student message never says which
// field was wrong).
export function findMatchingCode(codes, { code, name, email }) {
  const candidates = codeCandidates(code);
  const record = codes.find((c) => candidates.includes(c.code));
  if (!record) return { error: "not_found" };
  const emailOk = normalizeEmail(record.email) === normalizeEmail(email);
  const nameOk = namesMatch(record.name, name);
  if (!emailOk || !nameOk) {
    return {
      error: "mismatch",
      record,
      reason: !emailOk && !nameOk ? "name_and_email_mismatch" : !emailOk ? "email_mismatch" : "name_mismatch",
    };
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
