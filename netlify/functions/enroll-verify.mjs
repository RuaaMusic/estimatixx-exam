// POST /api/enroll-verify  { sessionId }
// Stripe success redirect lands the student here with a checkout
// session ID. The server verifies the payment directly with Stripe
// before issuing anything: on a verified paid session it records the
// enrollment, issues the student's personal access code, and returns
// the code plus the gated download links. Idempotent per session —
// refreshing the success page returns the same code.
//
// FAIL-SAFE: until STRIPE_SECRET_KEY is configured, this returns a
// clear "online enrollment is not active yet" message. Phone
// enrollment (owner-issued codes) works fully without Stripe.

import { readCollection, writeCollection } from "./_lib/store.mjs";
import { generateCode, normalizeEmail, normalizeName, json, readJsonBody } from "./_lib/util.mjs";
import { COURSES } from "./_lib/courses.mjs";
import { evsTrackAvailable } from "./_lib/exam.mjs";
import { resolveReferralAny } from "./_lib/affiliates.mjs";
import { logEvent } from "./_lib/events.mjs";

// Which course a paid session enrolls is decided by its amount —
// the same amount-check discipline this endpoint has always used,
// extended per course (Dec 26, 2026). A $15 retake session (or
// any other amount) is never accepted here.
//
// Dec 29, 2026: EVS also costs $95.00, so an amount alone no longer
// names a single course. Resolution is now: every course whose price
// matches the amount is a candidate; the course page the student
// paid from sends its course id as a hint, and a hint that matches
// the amount wins. With no usable hint, the FIRST candidate in the
// legacy order below wins — for $95.00 that is PSA, exactly the
// behavior this endpoint has always had, so existing PSA links in
// the wild are unaffected.
const AMOUNT_CANDIDATES = [
  [COURSES.courier.priceCents, COURSES.courier],
  [COURSES.psa.priceCents, COURSES.psa],
  [COURSES.cts.priceCents, COURSES.cts],
  [COURSES.cts.fullPriceCents, COURSES.cts],
  [COURSES.evs.priceCents, COURSES.evs],
];

function courseForAmount(amount, hint) {
  const matches = AMOUNT_CANDIDATES.filter(([cents]) => cents === amount).map(([, c]) => c);
  if (!matches.length) return null;
  return matches.find((c) => c.id === hint) || matches[0];
}

// EVS language track offered at enrollment: honored only when it is
// a real track AND its question bank is installed — a Spanish
// selection made before the Spanish bank exists is left unset (the
// student chooses at first sign-in instead) rather than stranding
// the record on a track that cannot serve an exam yet.
function evsTrackFrom(body) {
  const t = String((body && body.track) || "").trim().toLowerCase();
  if (t !== "en" && t !== "es") return null;
  return evsTrackAvailable(t) ? t : null;
}

const INACTIVE = {
  error:
    "Online enrollment is not active yet — please call 1-800-641-0027 to enroll by phone.",
  stripeActive: false,
};

export default async (req) => {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) return json(INACTIVE, 503);

  const body = await readJsonBody(req);
  const sessionId = body.sessionId || new URL(req.url).searchParams.get("session_id");
  if (!sessionId) return json({ error: "Missing checkout session ID." }, 400);
  // Optional affiliate/referral code (Dec 26, 2026): if the student
  // carried one through checkout, it is validated and flagged on the
  // record — that flag is what the $10 commission is paid from. An
  // unknown or self-referral code is ignored, never blocking payment
  // verification.
  const referralCode = body.referralCode;

  // Idempotency: a code already issued for this session is returned as-is.
  const codes = await readCollection("codes");
  const existing = codes.find((c) => c.stripeSessionId === sessionId);
  if (existing) {
    // An EVS language track chosen on a later refresh can still
    // attach, the same way a referral code can — first choice wins.
    if (existing.course === "evs" && !existing.track) {
      const t = evsTrackFrom(body);
      if (t) {
        existing.track = t;
        await writeCollection("codes", codes);
      }
    }
    // A referral code offered on a later refresh can still attach —
    // the first valid flag wins, and it is never overwritten.
    if (!existing.affiliateCode && referralCode) {
      const { affiliateCode } = await resolveReferralAny(referralCode, existing);
      if (affiliateCode) {
        existing.affiliateCode = affiliateCode;
        await writeCollection("codes", codes);
        await logEvent({ type: "referral_attached", code: existing.code, affiliateCode });
      }
    }
    return success(existing);
  }

  const res = await fetch(
    `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`,
    { headers: { authorization: `Bearer ${secret}` } },
  );
  if (!res.ok) return json({ error: "We could not verify that payment with Stripe. Call 1-800-641-0027 and we will sort it out." }, 502);
  const session = await res.json();
  if (session.payment_status !== "paid") {
    return json({ error: "That checkout session has not been paid yet." }, 402);
  }
  // Amount check: only a course payment issues an enrollment, in
  // that course. The body's course hint (sent by the landing page
  // the student paid from) breaks the $95.00 PSA/EVS tie.
  const course = courseForAmount(session.amount_total, body.course);
  if (!course || session.currency !== "usd") {
    return json({ error: "That payment is not a course enrollment, so no access code was issued. If you paid for a course, call 1-800-641-0027 and we will sort it out." }, 422);
  }

  // The Stripe checkout custom field ("Affiliate code (if someone
  // referred you)" — a Dashboard step, go-live package Step 1c)
  // arrives on the session itself; it counts as the offered code
  // when the redirect call did not carry one.
  // Matched by key OR label (Dec 28, 2026): the Stripe Dashboard
  // does not expose an editable key for Payment Link custom fields
  // (it generates one from the label), while API-created links carry
  // the key directly. The value is read in both shapes Stripe has
  // used: text.value (current API) and text_value (older shape).
  const checkoutField = (session.custom_fields || []).find(
    (f) =>
      f.key === "affiliate_code" ||
      String(f.label?.custom || "").toLowerCase().includes("affiliate"),
  );
  const offeredReferral =
    referralCode ||
    (checkoutField && (checkoutField.text?.value || checkoutField.text_value)) ||
    undefined;

  const name = normalizeName(session.customer_details?.name || session.metadata?.student_name || "");
  const email = normalizeEmail(session.customer_details?.email || session.customer_email || "");
  if (!name || !email) {
    return json({ error: "Payment verified, but Stripe did not return a student name/email. Call 1-800-641-0027 and we will issue your code by hand." }, 422);
  }

  let code = generateCode(course.codePrefix);
  while (codes.some((c) => c.code === code)) code = generateCode(course.codePrefix);
  const { affiliateCode } = await resolveReferralAny(offeredReferral, { name, email });
  const record = {
    code,
    course: course.id,
    ...(course.id === "cts"
      ? { program: session.amount_total === COURSES.cts.fullPriceCents ? "full" : "online" }
      : {}),
    ...(course.id === "evs" ? { track: evsTrackFrom(body) } : {}),
    name,
    email,
    status: "active",
    source: "stripe",
    retakeCredits: 0,
    stripeSessionId: sessionId,
    createdAt: new Date().toISOString(),
    certificateNumber: null,
    passedAttemptId: null,
    ...(affiliateCode ? { affiliateCode } : {}),
  };
  codes.push(record);
  await writeCollection("codes", codes);

  const enrollments = await readCollection("enrollments");
  if (!enrollments.some((e) => e.stripeSessionId === sessionId)) {
    enrollments.push({
      stripeSessionId: sessionId,
      course: course.id,
      name,
      email,
      code,
      amountTotal: session.amount_total,
      currency: session.currency,
      via: "redirect-verify",
      recordedAt: new Date().toISOString(),
    });
    await writeCollection("enrollments", enrollments);
  }

  await logEvent({ type: "code_issued", code: record.code, source: "stripe", course: course.id });
  if (affiliateCode) {
    await logEvent({ type: "referral_attached", code: record.code, affiliateCode });
  }
  return success(record);
};

function success(record) {
  const q = `code=${encodeURIComponent(record.code)}&email=${encodeURIComponent(record.email)}&name=${encodeURIComponent(record.name)}`;
  return json({
    ok: true,
    stripeActive: true,
    course: record.course || "courier",
    track: record.track || null,
    code: record.code,
    name: record.name,
    email: record.email,
    affiliateCode: record.affiliateCode || null,
    downloads: {
      manual: `/api/download?file=manual&${q}`,
      workbook: `/api/download?file=workbook&${q}`,
    },
  });
}
