// GET /api/config — public, non-secret configuration for the landing
// pages: whether online (Stripe) enrollment is active yet, where the
// Enroll buttons point, and the retake fee / retake payment links.
// No secrets are ever returned.
//
// Dec 26, 2026: per-course config added for the Patient Safety
// Associate course (its own $95 enrollment link and $15 retake link).
// The original top-level fields are unchanged — they are the courier
// course's, and the courier landing page reads only those.

import { json, INCLUDED_ATTEMPTS, RETAKE_FEE_USD } from "./_lib/util.mjs";
import { EVS_ES_AVAILABLE } from "./_lib/exam.mjs";

export default async () => {
  const paymentLink = process.env.STRIPE_PAYMENT_LINK_URL || "";
  const retakeLink = process.env.STRIPE_RETAKE_LINK_URL || "";
  const psaPaymentLink = process.env.STRIPE_PSA_PAYMENT_LINK_URL || "";
  const psaRetakeLink = process.env.STRIPE_PSA_RETAKE_LINK_URL || "";
  const ctsPaymentLink = process.env.STRIPE_CTS_PAYMENT_LINK_URL || "";
  const ctsFullLink = process.env.STRIPE_CTS_FULL_LINK_URL || "";
  const ctsUpgradeLink = process.env.STRIPE_CTS_UPGRADE_LINK_URL || "";
  const ctsRetakeLink = process.env.STRIPE_CTS_RETAKE_LINK_URL || "";
  const evsPaymentLink = process.env.STRIPE_EVS_PAYMENT_LINK_URL || "";
  const evsRetakeLink = process.env.STRIPE_EVS_RETAKE_LINK_URL || "";
  return json({
    stripeActive: Boolean(paymentLink),
    paymentLinkUrl: paymentLink || null,
    retakeLinkUrl: retakeLink || null,
    retakeFeeUsd: RETAKE_FEE_USD,
    includedAttempts: INCLUDED_ATTEMPTS,
    phone: "1-800-641-0027",
    courses: {
      courier: {
        stripeActive: Boolean(paymentLink),
        paymentLinkUrl: paymentLink || null,
        retakeLinkUrl: retakeLink || null,
        priceUsd: 75,
      },
      psa: {
        stripeActive: Boolean(psaPaymentLink),
        paymentLinkUrl: psaPaymentLink || null,
        retakeLinkUrl: psaRetakeLink || null,
        priceUsd: 95,
      },
      cts: {
        stripeActive: Boolean(ctsPaymentLink),
        paymentLinkUrl: ctsPaymentLink || null,
        fullLinkUrl: ctsFullLink || null,
        upgradeLinkUrl: ctsUpgradeLink || null,
        retakeLinkUrl: ctsRetakeLink || null,
        priceUsd: 295,
        fullPriceUsd: 350,
      },
      evs: {
        stripeActive: Boolean(evsPaymentLink),
        paymentLinkUrl: evsPaymentLink || null,
        retakeLinkUrl: evsRetakeLink || null,
        priceUsd: 95,
        // Language tracks: English is live with the course; the
        // Spanish track becomes enrollable the moment its question
        // bank is installed (evs_questions_es.json) — until then the
        // course page offers it as "coming soon", never broken.
        tracks: ["en", "es"],
        esAvailable: EVS_ES_AVAILABLE,
      },
    },
  });
};
