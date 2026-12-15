# Estimatixx Claims Solutions Training — Hosted Final Examination App

The student-facing exam engine for the **Independent Medical Courier Training**
course ($75, Estimatixx Claims Solutions Training). It ports the proven
workspace exam flow to a public home at **exam.estimatixxtraining.com** so
students can test from their own devices: access-code gate, 25 radio-button
questions, server-side grading, locked records, full answer key at the end,
and a printable Certificate of Completion released only at 80%+.

The main site (estimatixxtraining.com, GitHub Pages) is untouched — this app
is only the exam subdomain.

## Architecture

```
public/                 Static front-end (published by Netlify)
  index.html / app.js   Student landing, exam, results + certificate
  owner.html / owner.js Owner records view (password-gated, noindex)
  styles.css            Navy #0E2A47 / teal #0E8A94 brand, print CSS for the certificate
netlify/functions/      Server work (Netlify Functions, ESM)
  start-exam.mjs        Validates name+email+code, serves questions WITHOUT the key
  submit-exam.mjs       Grades server-side, locks the attempt, issues certificate at 80%+
  owner.mjs             Login, issue codes, grant retakes, full records dashboard
  download.mjs          Serves the course PDFs only to a matching access code
  config.mjs            Public non-secret config (Stripe active?, links, fees)
  enroll-verify.mjs     Stripe success-return: verify payment -> issue code + downloads
  retake-verify.mjs     Stripe retake return: verify payment -> +1 attempt credit
  stripe-webhook.mjs    Backup enrollment record on checkout.session.completed
  _lib/                 Store, exam data (questions + key, server-side only), helpers
assets/                 manual.pdf + workbook.pdf — bundled with the functions
                        via `included_files`, NEVER in the published folder
tests/run-tests.mjs     Local end-to-end tests of the function handlers
```

**Persistent store: Netlify Blobs** (store name `estimatixx-exam`), chosen over
Netlify DB because the data is simple low-volume collections — `codes`,
`attempts`, `certificates`, `enrollments`, and a `meta` document holding the
certificate counter — with no schema or migrations to maintain. The store
layer (`_lib/store.mjs`) falls back to a local JSON file when the Blobs
environment is absent, which is how the local tests run the exact production
code paths.

**Business Guide (completion release):** `assets/guide.pdf` ("Starting Your
Independent Medical Courier Business") is served by `download.mjs` only to a
code whose record carries a certificate number — i.e., it unlocks when the
student passes. The results page shows its download button on a pass.

**Downloads choice:** the manual and workbook PDFs are *bundled with the app*
(in `assets/`, streamed by `download.mjs` after code validation) rather than
linked from the training site — the GitHub Pages site has no way to gate a
file, so a public link there would be open to anyone. Only a student
presenting a matching name + email + access code can download.

## The rules (as built)

- **Access gate.** Exam start requires full name + email + a personal access
  code tied to that name/email. Wrong or mismatched codes are rejected with a
  message directing the student to call **1-800-641-0027**.
- **Answer key.** Held server-side only (`_lib/exam_questions.json` ships with
  the functions, never to the browser). Students see the full key — with
  regulation citations and their misses marked — only after a graded submit.
- **Passing.** 80% (20 of 25) or higher releases the printable Certificate of
  Completion: student name, date, score, and a sequential certificate number
  **EMC-2026-####**. Below 80%: no certificate. Passing completes the code.
- **Attempt cap (Robbie's rule, Dec 14, 2026).** Each access code includes
  **3 attempts**. Every attempt is recorded separately. A student who has used
  all included attempts cannot start another: the app shows that each
  additional attempt is a **$15.00 retake fee**, payable online once Stripe is
  connected (see `STRIPE_RETAKE_LINK_URL` below) or by phone at
  1-800-641-0027 until then. A paid retake adds **exactly one** attempt credit
  to that code. The owner view shows each code's attempts used/allowed and has
  a **"Grant paid retake (+1)"** button for phone-paid retakes. The rule is
  stated on the student landing page before the first attempt: *"Your
  enrollment includes 3 attempts at the final examination. Additional attempts
  are $15.00 each."*
- **Certificate signature.** The certificate carries the authorized-signature
  block: a signature slot (currently a script-style placeholder rendering of
  "Robert Rodriguez" in `styles.css` / `app.js`) above the printed line
  **"Robert Rodriguez, Owner — Estimatixx Claims Solutions, LLC"**. When the
  cleaned signature image is ready, swap the `.sig-img` placeholder element
  for an `<img>` of the signature — the slot, size and position are final.

## Environment variables (Netlify → Site settings → Environment variables)

| Variable | Required | Purpose |
|---|---|---|
| `OWNER_PASSWORD` | **Yes** | Password for the owner records view at `/owner`. Without it the owner API refuses to run. |
| `STRIPE_PAYMENT_LINK_URL` | When Stripe connects | The $75 course Payment Link. Setting it turns on the landing page's "Enroll online" button. |
| `STRIPE_SECRET_KEY` | When Stripe connects | Server-side payment verification for `enroll-verify` / `retake-verify`. |
| `STRIPE_WEBHOOK_SECRET` | When Stripe connects | Verifies the backup-recording webhook. |
| `STRIPE_RETAKE_LINK_URL` | When Stripe connects | The $15.00 retake Payment Link. The app appends the student's code as `client_reference_id`, and `retake-verify` credits exactly one attempt to that code after verifying payment. |

See `.env.example`. **Fail-safe:** until the Stripe variables are set, every
Stripe path answers with a clear "online enrollment is not active yet — call
1-800-641-0027" message, and the phone path (owner-issued codes and
owner-granted retakes) works fully with no Stripe at all.

## Deploy to Netlify (when Robbie says go)

1. Netlify → Add new site → Import from Git (push this folder as its own repo)
   or drag-and-drop deploy of this folder. Build settings are read from
   `netlify.toml` (publish `public`, functions `netlify/functions`); the
   `@netlify/blobs` dependency installs automatically.
2. Set `OWNER_PASSWORD` (above) before first use.
3. Custom domain: Site settings → Domain management → add
   **exam.estimatixxtraining.com**. Netlify shows the DNS target (usually the
   site's `*.netlify.app` name or a load-balancer address).
4. At Porkbun, add ONE record for the domain:
   `CNAME  exam  ->  <the target Netlify gives>`. Wait for Netlify to issue
   the HTTPS certificate (automatic).
5. Point the main site's Enroll/exam links at https://exam.estimatixxtraining.com.

## What activates when Stripe connects

1. Create the **$75 Payment Link** for the course, with its success redirect
   set to `https://exam.estimatixxtraining.com/?session_id={CHECKOUT_SESSION_ID}`.
   Set `STRIPE_PAYMENT_LINK_URL` + `STRIPE_SECRET_KEY`: the landing page
   shows the Enroll button, and a returning paid student is verified
   server-side and immediately issued their access code and download links.
2. Add the webhook endpoint `https://exam.estimatixxtraining.com/api/stripe-webhook`
   for `checkout.session.completed` and set `STRIPE_WEBHOOK_SECRET` — every
   paid enrollment is recorded as a backup even if the student's browser
   never returns.
3. Create the **$15.00 retake Payment Link** with success redirect
   `https://exam.estimatixxtraining.com/?retake_session_id={CHECKOUT_SESSION_ID}`
   and set `STRIPE_RETAKE_LINK_URL`: a student who exhausts 3 attempts can pay
   online, and exactly one attempt credit lands on their code automatically.
4. Swap the main site's Enroll button to the Payment Link and remove the
   "online payment coming soon" wording (main-site step, done at wiring time).

## Local tests

```
node tests/run-tests.mjs
```

Covers: owner login + code issue, wrong-code and mismatched-email rejection,
no answer key in the exam payload, a failing attempt (no certificate), a
passing attempt (certificate EMC-2026-0001 issued, code completed), gated
downloads, the **attempt cap** (4th attempt blocked without a retake credit,
allowed exactly once with an owner-granted credit), passing on attempt 3,
Stripe fail-safe without configuration, and the owner dashboard records.
All 13 test groups pass (Dec 14, 2026).
<!-- redeploy 2026-12-15: Stripe environment variables set in Netlify -->

<!-- redeploy 2026-12-15b: retake link corrected in Netlify -->
