// POST /api/referral  { code, email, referralCode }
// The "Were you referred?" step of enrollment (Dec 26, 2026).
//
// A student who skipped the affiliate/referral code at checkout — or
// enrolled by phone — can attach it here with the access code and
// email from their enrollment. The flag lands on their record as
// `affiliateCode`, which is what the $10.00 affiliate commission is
// tracked and paid from: no flag, no commission.
//
// Rules enforced server-side (see _lib/affiliates.mjs):
//  - the code must be a live affiliate code — an unknown code gets a
//    plain "not recognized" answer here because the student asked
//    directly (everywhere else an unknown code is silently ignored
//    and never blocks an enrollment);
//  - SELF-REFERRAL IS REJECTED: nobody attaches their own affiliate
//    code to their own enrollment;
//  - the first valid code attached wins — a record that already
//    carries a flag keeps it.

import { readCollection, writeCollection } from "./_lib/store.mjs";
import { codeCandidates, normalizeEmail, CODE_ERROR_MESSAGE, json, readJsonBody } from "./_lib/util.mjs";
import { resolveReferralAny } from "./_lib/affiliates.mjs";
import { logEvent } from "./_lib/events.mjs";

export default async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const { code, email, referralCode } = await readJsonBody(req);
  if (!code || !email || !referralCode) {
    return json({ error: "Your access code, email and the affiliate code are all required." }, 400);
  }
  const codes = await readCollection("codes");
  const candidates = codeCandidates(code);
  const record = codes.find((c) => candidates.includes(c.code));
  // Same discipline as the materials door: one generic refusal that
  // never says which field was wrong.
  if (!record || normalizeEmail(record.email) !== normalizeEmail(email)) {
    return json({ error: CODE_ERROR_MESSAGE }, 403);
  }

  if (record.affiliateCode) {
    return json({ ok: true, alreadySet: true, affiliateCode: record.affiliateCode });
  }

  // The merged registry: owner-issued codes AND website registrations
  // are honored here, under the same self-referral guard.
  const { affiliateCode, reason } = await resolveReferralAny(referralCode, record);
  if (reason === "self_referral") {
    return json({ error: "That is your own affiliate code — it cannot be applied to your own enrollment." }, 400);
  }
  if (!affiliateCode) {
    return json({ error: "That affiliate code was not recognized. Check the code with the person who referred you, or call 1-800-641-0027." }, 400);
  }

  record.affiliateCode = affiliateCode;
  await writeCollection("codes", codes);
  await logEvent({ type: "referral_attached", code: record.code, affiliateCode });
  return json({ ok: true, affiliateCode });
};
