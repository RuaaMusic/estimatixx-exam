// POST /api/upgrade-verify  { sessionId }
// CTS Practicum Upgrade return path (Dec 28, 2026). The $55.00
// upgrade Payment Link (STRIPE_CTS_UPGRADE_LINK_URL) is shared with
// the student's access code as the Stripe client_reference_id (the
// CTS portal appends it). This endpoint verifies the paid checkout
// session with Stripe and upgrades that CTS record from the Online
// program to the Full Program (graded practicum included).
// Idempotent per session ID — a refresh never double-applies.
//
// FAIL-SAFE: until STRIPE_SECRET_KEY is configured, answers with the
// "not active yet — call 1-800-641-0027" message. Phone-paid upgrades
// are applied by the owner instead.

import { readCollection, writeCollection } from "./_lib/store.mjs";
import { json, readJsonBody, codeCandidates } from "./_lib/util.mjs";
import { logEvent } from "./_lib/events.mjs";

export default async (req) => {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) {
    return json(
      { error: "Online upgrade payment is not active yet — please call 1-800-641-0027 to upgrade by phone.", stripeActive: false },
      503,
    );
  }
  const body = await readJsonBody(req);
  const sessionId = body.sessionId || new URL(req.url).searchParams.get("session_id");
  if (!sessionId) return json({ error: "Missing checkout session ID." }, 400);

  const enrollments = await readCollection("enrollments");
  if (enrollments.some((e) => e.stripeSessionId === sessionId && e.kind === "upgrade")) {
    return json({ ok: true, alreadyApplied: true });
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
  // Amount check: only the $55.00 CTS Practicum Upgrade applies an
  // upgrade. Any other amount must never be accepted here.
  if (session.amount_total !== 5500 || session.currency !== "usd") {
    return json({ error: "That payment is not the $55.00 Practicum Upgrade, so no upgrade was applied. Call 1-800-641-0027 and we will sort it out." }, 422);
  }

  const codeValue = String(session.client_reference_id || session.metadata?.access_code || "").trim().toUpperCase();
  const candidates = codeCandidates(codeValue);
  const codes = await readCollection("codes");
  const record = codes.find((c) => candidates.includes(c.code));
  if (!record) {
    return json({ error: "Payment verified, but it was not tied to an access code. Call 1-800-641-0027 and we will apply your upgrade by hand." }, 422);
  }
  if (record.course !== "cts") {
    return json({ error: "That access code is not a Contents Specialist enrollment. Call 1-800-641-0027 and we will sort it out." }, 422);
  }
  if (record.program === "full") {
    return json({ ok: true, alreadyApplied: true, code: record.code });
  }

  record.program = "full";
  await writeCollection("codes", codes);
  enrollments.push({
    stripeSessionId: sessionId,
    kind: "upgrade",
    course: "cts",
    code: record.code,
    email: record.email,
    amountTotal: session.amount_total,
    currency: session.currency,
    via: "upgrade-verify",
    recordedAt: new Date().toISOString(),
  });
  await writeCollection("enrollments", enrollments);
  await logEvent({ type: "practicum_upgraded", code: record.code, course: "cts" });

  return json({ ok: true, code: record.code, program: "full" });
};
