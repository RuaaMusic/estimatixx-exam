// POST /api/retake-verify  { sessionId }
// Retake payment return path. The $15.00 retake Payment Link
// (STRIPE_RETAKE_LINK_URL) is shared with the student's access code as
// the Stripe client_reference_id. This endpoint verifies the paid
// checkout session with Stripe and adds EXACTLY ONE attempt credit to
// that code. Idempotent per session ID — a refresh never double-credits.
//
// FAIL-SAFE: until STRIPE_SECRET_KEY is configured, answers with the
// "not active yet — call 1-800-641-0027" message. Phone-paid retakes
// are granted by the owner from the owner view instead.

import { readCollection, writeCollection } from "./_lib/store.mjs";
import { json, readJsonBody, codeCandidates, attemptsAllowed } from "./_lib/util.mjs";
import { logEvent } from "./_lib/events.mjs";

export default async (req) => {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) {
    return json(
      { error: "Online retake payment is not active yet — please call 1-800-641-0027 to arrange your retake.", stripeActive: false },
      503,
    );
  }
  const body = await readJsonBody(req);
  const sessionId = body.sessionId || new URL(req.url).searchParams.get("session_id");
  if (!sessionId) return json({ error: "Missing checkout session ID." }, 400);

  const enrollments = await readCollection("enrollments");
  if (enrollments.some((e) => e.stripeSessionId === sessionId && e.kind === "retake")) {
    return json({ ok: true, alreadyCredited: true });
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
  // Amount check: only the $15.00 retake payment credits an
  // attempt. A $75 enrollment session (or any other amount) must
  // never be accepted here.
  if (session.amount_total !== 1500 || session.currency !== "usd") {
    return json({ error: "That payment is not the $15.00 retake fee, so no attempt was credited. Call 1-800-641-0027 and we will sort it out." }, 422);
  }

  const codeValue = String(session.client_reference_id || session.metadata?.access_code || "").trim().toUpperCase();
  const candidates = codeCandidates(codeValue);
  const codes = await readCollection("codes");
  const record = codes.find((c) => candidates.includes(c.code));
  if (!record) {
    return json({ error: "Payment verified, but it was not tied to an access code. Call 1-800-641-0027 and we will credit your retake by hand." }, 422);
  }
  if (record.status === "completed") {
    return json({ error: "That access code is already completed with a passing score — no retake is needed." }, 400);
  }

  record.retakeCredits = (record.retakeCredits || 0) + 1;
  await writeCollection("codes", codes);
  enrollments.push({
    stripeSessionId: sessionId,
    kind: "retake",
    code: record.code,
    email: record.email,
    amountTotal: session.amount_total,
    currency: session.currency,
    via: "retake-verify",
    recordedAt: new Date().toISOString(),
  });
  await writeCollection("enrollments", enrollments);
  await logEvent({ type: "retake_paid", code: record.code });

  return json({ ok: true, code: record.code, retakeCredits: record.retakeCredits, attemptsAllowed: attemptsAllowed(record) });
};
