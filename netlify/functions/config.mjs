// GET /api/config — public, non-secret configuration for the landing
// page: whether online (Stripe) enrollment is active yet, where the
// Enroll button points, and the retake fee / retake payment link.
// No secrets are ever returned.

import { json, INCLUDED_ATTEMPTS, RETAKE_FEE_USD } from "./_lib/util.mjs";

export default async () => {
  const paymentLink = process.env.STRIPE_PAYMENT_LINK_URL || "";
  const retakeLink = process.env.STRIPE_RETAKE_LINK_URL || "";
  return json({
    stripeActive: Boolean(paymentLink),
    paymentLinkUrl: paymentLink || null,
    retakeLinkUrl: retakeLink || null,
    retakeFeeUsd: RETAKE_FEE_USD,
    includedAttempts: INCLUDED_ATTEMPTS,
    phone: "1-800-641-0027",
  });
};
