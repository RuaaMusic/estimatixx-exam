// POST /api/stripe-webhook — Stripe webhook endpoint (backup record).
// On checkout.session.completed it records the enrollment so a paid
// student is never lost even if their browser never reaches the
// success redirect. The access code itself is issued by
// /api/enroll-verify when the student lands back on the site.
//
// FAIL-SAFE: until STRIPE_WEBHOOK_SECRET is configured this endpoint
// answers 503 (not active) and records nothing.

import { createHmac, timingSafeEqual } from "node:crypto";
import { readCollection, writeCollection } from "./_lib/store.mjs";
import { json, normalizeEmail, normalizeName } from "./_lib/util.mjs";
import { logEvent } from "./_lib/events.mjs";

function verifySignature(payload, header, secret) {
  if (!header) return false;
  const parts = Object.fromEntries(
    header.split(",").map((kv) => kv.split("=").map((s) => s.trim())),
  );
  const timestamp = parts.t;
  const signature = parts.v1;
  if (!timestamp || !signature) return false;
  // Reject events older than 5 minutes (replay protection).
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.${payload}`).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

export default async (req) => {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return json({ error: "Webhook not active." }, 503);

  const payload = await req.text();
  if (!verifySignature(payload, req.headers.get("stripe-signature"), secret)) {
    return json({ error: "Invalid signature." }, 400);
  }

  const event = JSON.parse(payload);
  if (event.type === "checkout.session.completed") {
    const session = event.data.object;
    if (session.payment_status === "paid") {
      const enrollments = await readCollection("enrollments");
      if (!enrollments.some((e) => e.stripeSessionId === session.id)) {
        enrollments.push({
          stripeSessionId: session.id,
          name: normalizeName(session.customer_details?.name || ""),
          email: normalizeEmail(session.customer_details?.email || session.customer_email || ""),
          code: null, // issued by /api/enroll-verify on the student's return
          amountTotal: session.amount_total,
          currency: session.currency,
          via: "webhook",
          recordedAt: new Date().toISOString(),
        });
        await writeCollection("enrollments", enrollments);
        // No code yet (issued on the student's return); the owner
        // view matches this to the student by email.
        await logEvent({
          type: "enrollment_paid",
          email: normalizeEmail(session.customer_details?.email || session.customer_email || ""),
        });
      }
    }
  }
  return json({ received: true });
};
