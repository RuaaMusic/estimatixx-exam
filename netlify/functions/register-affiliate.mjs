// POST /api/register-affiliate  { name, email, phone?, source?, ack, website? }
// Public affiliate registration (Dec 26, 2026 — Robbie opened the
// program on the training website).
//
// The registration form lives on a different origin
// (estimatixxtraining.com/affiliates.html) from this portal
// (exam.estimatixxtraining.com), so this endpoint answers CORS for
// that origin only. On a valid registration the system assigns the
// affiliate's personal code on the spot and returns it — the code is
// how every future sale gets credited to them (tracking is by code
// only). The record lands in the "affiliates" store collection and
// shows in the owner window's affiliate register next to the
// owner-issued codes, in the same shape.
//
// Rules enforced here:
//  - name and a well-formed email are required; the rules
//    acknowledgment checkbox must be ticked;
//  - ONE code per person: an email already on file (owner-issued or
//    website-registered) gets its existing code back, never a second;
//  - a honeypot field and basic fill sanity keep obvious bots out;
//  - the self-referral ban is NOT decided here — it is enforced, as
//    always, where a code meets an enrollment (see _lib/affiliates).

import { normalizeEmail, normalizeName, readJsonBody } from "./_lib/util.mjs";
import { registerWebsiteAffiliate } from "./_lib/affiliates.mjs";
import { logEvent } from "./_lib/events.mjs";

const ALLOWED_ORIGIN = "https://estimatixxtraining.com";

const corsHeaders = {
  "access-control-allow-origin": ALLOWED_ORIGIN,
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
  vary: "Origin",
};

function reply(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...corsHeaders },
  });
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  const body = await readJsonBody(req);

  // Honeypot: the form carries a field humans never see or fill. A
  // value in it means a bot — refuse plainly and register nothing.
  if (String(body.website || "").trim() !== "") {
    return reply({ error: "That submission could not be accepted." }, 400);
  }

  const name = normalizeName(body.name);
  const email = normalizeEmail(body.email);
  if (!name || name.length < 2 || name.length > 80 || !/[A-Za-zÀ-ÿ]/.test(name) || /https?:|www\.|@/i.test(name)) {
    return reply({ error: "Please give your full name." }, 400);
  }
  if (!email || email.length > 120 || !EMAIL_RE.test(email)) {
    return reply({ error: "Please give a valid email address — your code is tied to it." }, 400);
  }

  let phone = "";
  if (body.phone != null && String(body.phone).trim() !== "") {
    phone = String(body.phone).trim().slice(0, 24);
    const digits = phone.replace(/\D/g, "");
    if (!/^\+?[\d\s().-]+$/.test(phone) || digits.length < 7 || digits.length > 15) {
      return reply({ error: "That phone number does not look complete — check it, or leave the field blank." }, 400);
    }
  }

  if (body.ack !== true) {
    return reply({ error: "Please tick the box confirming you have read the program rules before registering." }, 400);
  }

  const { affiliate, existing, revoked } = await registerWebsiteAffiliate({ name, email, phone });
  if (revoked) {
    return reply({
      error: "That email already has an affiliate code on file, and it is not active. Call 1-800-641-0027 and we will sort it out.",
    }, 400);
  }
  if (!existing) {
    await logEvent({
      type: "affiliate_registered",
      affiliateCode: affiliate.code,
      source: "website",
      detail: String(body.source || "affiliates-page").slice(0, 60),
    });
  }
  return reply({ ok: true, existing, code: affiliate.code, name: affiliate.name });
};
