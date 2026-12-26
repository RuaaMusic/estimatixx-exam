# Estimatixx Claims Solutions Training — Hosted Final Examination App

The student-facing exam engine for the **Independent Medical Courier Training**
course ($75, Estimatixx Claims Solutions Training). It ports the proven
workspace exam flow to a public home at **exam.estimatixxtraining.com** so
students can test from their own devices: access-code gate, 25 radio-button
questions, server-side grading, locked records, pass-only answer key,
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
  materials.mjs         "Already enrolled?" door: name+email+code re-issues
                        the Manual/Workbook any time (+ Guide/certificate on a pass)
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
`attempts`, `certificates`, `enrollments`, `events` (student activity, see below), and a `meta` document holding the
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

## Owner visibility window + student return access (Dec 20, 2026)

Built after a paid student could not get back into his coursework: download
links previously existed only on the page landed on right after paying, and
nothing recorded what a student had actually received.

- **"Already enrolled? Get your course materials"** (`materials.mjs`, top of
  the landing page): the same name + email + access code the exam requires
  re-issues the Training Manual and Student Workbook any time, plus the
  Business Guide and a printable certificate once passed. Gating is
  unchanged — it hands back the same gated `/api/download` links.
- **Forgiving sign-in, same keys.** Name matching ignores case, extra spaces,
  accents, punctuation, suffixes (Jr/Sr) and a middle name/initial present on
  only one side ("samuel JONES" matches an enrollment recorded as
  "Samuel L. Jones"); codes may be typed lower-case, without the hyphen, or as
  just the six characters. The six code characters and the email must still
  match exactly, and the student error message still never says which field
  was wrong.
- **Activity tracking** (`_lib/events.mjs`, Blobs `events`, best-effort so a
  tracking failure never blocks a student): code issued (Stripe/owner),
  webhook payment, materials door opened/refused, each download
  succeeded/refused with a plain reason category, exam opened/stopped,
  attempt submitted with score, answer key shown, pass + unlocks, certificate
  issued/shown, retake granted/paid. Refusals are logged only when the code
  itself exists, and never with the name/email that was typed.
- **Owner window** (`/owner`, `_lib/student-view.mjs`): search + stage filter,
  then one large-type plain-language card per student — code, contact,
  paid/enrolled date and source, stage (Enrolled / Downloaded / In progress /
  Attempts used up / Passed), a documents table (Manual, Workbook, Business
  Guide, Certificate, Answer Key: released?, unlocked when, first/most-recent
  download or showing, count, refused tries), scores, retakes, certificate
  number, recent activity, and flags for students who look stuck.
  **"Re-send their access"** shows a copy-ready message (site, exact
  name/email/code, direct download links) for Robbie to review and send
  himself — the app sends no email.
- **Pre-tracking students stay honest.** No events exist for students enrolled
  before this shipped, so their stage is inferred from code/attempts/
  certificate records and downloads read "Unknown — enrolled before tracking
  started", never a false zero. New activity is tracked and labelled "since
  tracking started (earlier unknown)". Certificate history is exact even for them; the
  answer key counts a pass (or any recorded showing) only.
- Document rules are exactly as before: Manual (Student Edition, no answer
  key / blank certificate) + Workbook at enrollment; answer key ONLY at
  80%+ (server sends no answers/explanations/per-question marks on a fail);
  Business Guide + certificate only at 80%+; 3 attempts
  included, $15 retakes.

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
Dec 20, 2026 additions: the materials door (forgiving name/code format, exact
email+code, guide locked pre-pass), the owner window per-document counts and
refusal reasons, pre-tracking records (inferred stage, unknown downloads,
exact pass/cert/key, tracked on return), passed/exhausted stages, and mocked
Stripe webhook + enrollment + paid retake tracking with refresh idempotency.
All 20 test groups pass (Dec 20, 2026).

## Second course: Patient Safety Associate (added Dec 26, 2026)

The app now serves TWO courses from one deployment (registry:
`netlify/functions/_lib/courses.mjs`). Records without a `course` field
are courier records — the courier course is unchanged.

| | Courier | Patient Safety Associate |
|---|---|---|
| Landing page | `/` (`public/index.html`) | `/psa` (`public/psa.html`, `public/psa.js`) |
| Access code prefix | `EMC-` | `PSA-` |
| Materials | Manual, Workbook, Business Guide (guide post-pass) | Manual, Workbook only — no guide |
| Exam | 25 questions, 80% pass | 50 questions drawn from the designated final form, question AND option order randomized per student+attempt, 90-minute enforced timer, integrity attestation required before start, 80% pass = 40/50 |
| Retakes | $15 link | Attempts 2+ draw from the 50 alternate questions; $15 PSA retake link beyond the 3 included attempts |
| Failing result | Score + generic guidance | Score + up to 3 weakest modules to restudy. NO answers, NO per-question correctness — same rule as courier |
| Certificate | `EMC-YYYY-####` | `PSA-YYYY-####` (own counter) |
| Enrollment routing | $75.00 checkout | $95.00 checkout (amount map in `enroll-verify.mjs`) |

PSA specifics: the question bank lives in
`netlify/functions/_lib/psa_questions.json` (100 questions converted from
`~/workspace/patient_safety_course/source/exam_questions.py`; the
final-form/alternate split replicates the printed exam bank exactly).
The answer key exists ONLY inside that server-side JSON — the start-exam
response strips it, and the INSTRUCTOR_ONLY PDFs (exam bank, answer key,
facilitator workbook) are never copied into `assets/` or `public/`.
PSA downloads are served from `assets/psa-manual.pdf` and
`assets/psa-workbook.pdf` behind the same code check as courier files;
a PSA code asking for the courier Business Guide gets a 400.

Owner window: the Issue Code form has a Course selector; the student
table shows a Course column; re-send messages are course-aware.

Module knowledge-check gating: NOT implemented in the portal (same as
courier) — the manual/workbook knowledge checks are self-study in the
printed materials; the portal gates on the proctored-style final exam
(attestation + timer + no-key discipline). Noted limitation, Dec 26, 2026.

## Affiliate program (added Dec 26, 2026)

Robbie's terms: **$10.00 flat per completed sale, paid
monthly in arrears on sales that stuck, NO self-referral.** A
commission exists only when the sale is flagged with the affiliate's
code — tracking is by code only. The program began invite-only
(owner-issued codes); on Dec 26, 2026 Robbie opened registration to
the public on the training website (see below).

- Registry + rules: `netlify/functions/_lib/affiliates.mjs` (the
  server-side source of truth; first affiliate: EMC-SAMUEL, Samuel
  Jones, issued Dec 26, 2026). Owner-issued codes live in the static
  `AFFILIATES` list there; website registrations live in the
  `affiliates` store collection. `loadAffiliateRegistry()` merges
  the two, and every capture point resolves against the merged
  registry (`resolveReferralAny`) under the same rules. The paper
  register and the program guidelines live in
  `~/workspace/estimatixx_affiliate/` — update the registry, the
  register and the guidelines in the same pass whenever an
  owner-issued code is added or a code is revoked.
- Public registration: `POST /api/register-affiliate`
  (`netlify/functions/register-affiliate.mjs`), called by the form
  on `estimatixxtraining.com/affiliates.html` (CORS for that origin
  only). It validates name/email, requires the rules acknowledgment,
  carries a honeypot, and assigns the code on the spot —
  `AFF-<FIRSTNAME>` (numbered on collision), stored with source
  "Website registration". One code per person: an email already on
  file gets its existing code back. Registrations appear in the
  owner dashboard's affiliate register alongside owner-issued codes,
  each with its flagged-sales count.
- Capture points (both courses): an optional referral code on the
  Stripe return (`enroll-verify` accepts `referralCode`), an optional
  field on the post-enrollment "Give them credit" form
  (`POST /api/referral`, `netlify/functions/referral.mjs`), and an
  optional field on the owner's Issue Code form (phone enrollment).
- The flag is stored on the student record as `affiliateCode` (first
  valid code wins, never overwritten), logged as a
  `referral_attached` event, and shown in the owner window as
  "Referred by: <code>" on the student card and in the codes table.
- Guards, all server-side: unknown codes are ignored (enrollment is
  never blocked); a code belonging to the enrolling student
  (email OR name match with the affiliate on file) is rejected —
  self-referral earns nothing.
- The Stripe checkout custom field ("Affiliate code (if someone
  referred you)") is a Dashboard step — see the PSA go-live package;
  the portal-side capture above works with or without it.
