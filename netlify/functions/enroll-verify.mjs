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
import { logEvent } from "./_lib/events.mjs";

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

  // Idempotency: a code already issued for this session is returned as-is.
  const codes = await readCollection("codes");
  const existing = codes.find((c) => c.stripeSessionId === sessionId);
  if (existing) return success(existing);

  const res = await fetch(
    `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`,
    { headers: { authorization: `Bearer ${secret}` } },
  );
  if (!res.ok) return json({ error: "We could not verify that payment with Stripe. Call 1-800-641-0027 and we will sort it out." }, 502);
  const session = await res.json();
  if (session.payment_status !== "paid") {
    return json({ error: "That checkout session has not been paid yet." }, 402);
  }
  // Amount check: only the $75.00 course payment issues an
  // enrollment. A $15 retake session (or any other amount) must
  // never be accepted here.
  if (session.amount_total !== 7500 || session.currency !== "usd") {
    return json({ error: "That payment is not the $75.00 course enrollment, so no access code was issued. If you paid for the course, call 1-800-641-0027 and we will sort it out." }, 422);
  }

  const name = normalizeName(session.customer_details?.name || session.metadata?.student_name || "");
  const email = normalizeEmail(session.customer_details?.email || session.customer_email || "");
  if (!name || !email) {
    return json({ error: "Payment verified, but Stripe did not return a student name/email. Call 1-800-641-0027 and we will issue your code by hand." }, 422);
  }

  let code = generateCode();
  while (codes.some((c) => c.code === code)) code = generateCode();
  const record = {
    code,
    name,
    email,
    status: "active",
    source: "stripe",
    retakeCredits: 0,
    stripeSessionId: sessionId,
    createdAt: new Date().toISOString(),
    certificateNumber: null,
    passedAttemptId: null,
  };
  codes.push(record);
  await writeCollection("codes", codes);

  const enrollments = await readCollection("enrollments");
  if (!enrollments.some((e) => e.stripeSessionId === sessionId)) {
    enrollments.push({
      stripeSessionId: sessionId,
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

  await logEvent({ type: "code_issued", code: record.code, source: "stripe" });
  return success(record);
};

function success(record) {
  const q = `code=${encodeURIComponent(record.code)}&email=${encodeURIComponent(record.email)}&name=${encodeURIComponent(record.name)}`;
  return json({
    ok: true,
    stripeActive: true,
    code: record.code,
    name: record.name,
    email: record.email,
    downloads: {
      manual: `/api/download?file=manual&${q}`,
      workbook: `/api/download?file=workbook&${q}`,
    },
  });
}
