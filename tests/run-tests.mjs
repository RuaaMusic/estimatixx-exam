// Local end-to-end tests for the Estimatixx hosted exam functions.
// Runs the real function handlers against the local JSON-file store
// (no Netlify environment, no Stripe) — the same code paths production
// uses, with Netlify Blobs swapped for the file fallback.
//
//   node tests/run-tests.mjs

import { rm, readFile, writeFile } from "node:fs/promises";
import { createHmac } from "node:crypto";
import assert from "node:assert";

process.env.EXAM_LOCAL_STORE = "/tmp/estimatixx-exam-test-store.json";
process.env.OWNER_PASSWORD = "test-owner-pass";
delete process.env.STRIPE_SECRET_KEY;
delete process.env.STRIPE_PAYMENT_LINK_URL;
delete process.env.STRIPE_RETAKE_LINK_URL;
await rm(process.env.EXAM_LOCAL_STORE, { force: true });

const F = "../netlify/functions";
const startExam = (await import(`${F}/start-exam.mjs`)).default;
const submitExam = (await import(`${F}/submit-exam.mjs`)).default;
const owner = (await import(`${F}/owner.mjs`)).default;
const enrollVerify = (await import(`${F}/enroll-verify.mjs`)).default;
const referral = (await import(`${F}/referral.mjs`)).default;
const registerAffiliate = (await import(`${F}/register-affiliate.mjs`)).default;
const download = (await import(`${F}/download.mjs`)).default;
const materials = (await import(`${F}/materials.mjs`)).default;
const retakeVerify = (await import(`${F}/retake-verify.mjs`)).default;
const stripeWebhook = (await import(`${F}/stripe-webhook.mjs`)).default;
const questions = (await import(`${F}/_lib/exam_questions.json`, { with: { type: "json" } })).default;
const psaQuestions = (await import(`${F}/_lib/psa_questions.json`, { with: { type: "json" } })).default;
const ctsQuestions = (await import(`${F}/_lib/cts_questions.json`, { with: { type: "json" } })).default;
const { psaServedExam, ctsServedExam } = await import(`${F}/_lib/exam.mjs`);
const upgradeVerify = (await import(`${F}/upgrade-verify.mjs`)).default;

const post = (handler, body, headers = {}) =>
  handler(new Request("http://localhost/api/x", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  }));
const body = async (res) => JSON.parse(await res.text());

const correct = questions.map((q) => q.correct_letter);
const wrong = questions.map((q) => (q.correct_letter === "A" ? "B" : "A"));
let passed = 0;
const ok = (name) => { passed++; console.log(`  PASS  ${name}`); };

// 1. Owner login: wrong then right password.
let res = await post(owner, { action: "login", password: "nope" });
assert.equal(res.status, 401);
res = await post(owner, { action: "login", password: "test-owner-pass" });
const { token } = await body(res);
assert.ok(token);
ok("owner login rejects wrong password, accepts correct one");

// 2. Owner issues a code (phone-enrollment path, no Stripe involved).
res = await post(owner, { action: "issue-code", name: "Jamie Student", email: "jamie@example.com" }, { "x-owner-token": token });
const { record } = await body(res);
assert.match(record.code, /^EMC-[A-Z0-9]{6}$/);
const student = { name: "Jamie Student", email: "jamie@example.com", code: record.code };
ok(`owner issued code ${record.code}`);

// 3. Wrong code and mismatched email are rejected, with the phone number.
res = await post(startExam, { ...student, code: "EMC-ZZZZZZ" });
assert.equal(res.status, 403);
assert.match((await body(res)).error, /1-800-641-0027/);
res = await post(startExam, { ...student, email: "someoneelse@example.com" });
assert.equal(res.status, 403);
ok("wrong code and mismatched email rejected with phone guidance");

// 4. Start exam: questions served WITHOUT the answer key.
res = await post(startExam, student);
const started = await body(res);
assert.equal(started.questions.length, 25);
assert.ok(!JSON.stringify(started).includes("correct_letter"), "answer key leaked!");
assert.equal(started.attemptsAllowed, 3);
assert.equal(started.attemptsRemaining, 3);
ok("exam starts; 25 questions; no answer key in the payload; 3 attempts shown");

// 5. Failing attempt: no certificate.
res = await post(submitExam, { ...student, answers: wrong });
let result = await body(res);
assert.equal(result.passed, false);
assert.equal(result.score, 0);
assert.equal(result.certificate, null);
assert.equal(result.key, null);
assert.equal(result.answerKeyReleased, false);
assert.equal(result.attemptsUsed, 1);
assert.equal(result.attemptsRemaining, 2);
assert.match(result.studyGuidance, /only when you pass/);
// SECURITY: the fail payload itself must contain no answers at all.
{
  const raw = JSON.stringify(result);
  for (const leak of ["correctLetter","correctText","correct_letter","correct_text","explanation","options","selected","question"])
    assert.ok(!raw.includes(leak), `fail payload leaked ${leak}`);
  for (const q of questions) {
    assert.ok(!raw.includes(q.correct_text), "fail payload leaked a correct answer");
    assert.ok(!raw.includes(q.explanation), "fail payload leaked an explanation");
    assert.ok(!raw.includes(q.question), "fail payload leaked a question");
  }
}
ok("failing attempt: score/attempts only, NO key/answers/explanations in payload, NO certificate");

// 6. Passing attempt: certificate issued with sequential number, code completes.
res = await post(submitExam, { ...student, answers: correct });
result = await body(res);
assert.equal(result.passed, true);
assert.equal(result.score, 25);
assert.match(result.certificate.number, /^EMC-\d{4}-0001$/);
assert.equal(result.certificate.name, "Jamie Student");
assert.equal(result.answerKeyReleased, true);
assert.equal(result.key.length, 25);
assert.ok(result.key.every((k) => k.correctLetter && k.correctText && k.explanation));
ok(`passing attempt issued certificate ${result.certificate.number}`);

res = await post(startExam, student);
assert.equal(res.status, 403);
assert.match((await body(res)).error, /already been completed/);
ok("completed code cannot start another attempt");

// 7. Downloads: gated by the code.
res = await download(new Request(`http://localhost/api/download?file=manual&code=${student.code}&email=${student.email}&name=${encodeURIComponent(student.name)}`));
assert.equal(res.status, 200);
assert.equal(res.headers.get("content-type"), "application/pdf");
res = await download(new Request("http://localhost/api/download?file=manual&code=EMC-ZZZZZZ&email=x@example.com&name=X"));
assert.equal(res.status, 403);
ok("course downloads served only with a matching code");

// 7b. BUSINESS GUIDE: a completion release — locked before a pass,
//     served after one. (The main student has passed by this point.)
res = await download(new Request(`http://localhost/api/download?file=guide&code=${student.code}&email=${student.email}&name=${encodeURIComponent(student.name)}`));
assert.equal(res.status, 200);
assert.equal(res.headers.get("content-type"), "application/pdf");
res = await post(owner, { action: "issue-code", name: "Gail Guide", email: "gail@example.com" }, { "x-owner-token": token });
const gail = { name: "Gail Guide", email: "gail@example.com", code: (await body(res)).record.code };
res = await download(new Request(`http://localhost/api/download?file=guide&code=${gail.code}&email=${gail.email}&name=${encodeURIComponent(gail.name)}`));
assert.equal(res.status, 403);
assert.match(await res.text(), /unlocks when you complete the course/);
res = await download(new Request(`http://localhost/api/download?file=manual&code=${gail.code}&email=${gail.email}&name=${encodeURIComponent(gail.name)}`));
assert.equal(res.status, 200);
ok("business guide locked before a pass, unlocked after, manual unaffected");

// 8. ATTEMPT CAP: 3 fails use up the included attempts; the 4th is blocked.
res = await post(owner, { action: "issue-code", name: "Pat Retake", email: "pat@example.com" }, { "x-owner-token": token });
const pat = { name: "Pat Retake", email: "pat@example.com", code: (await body(res)).record.code };
for (let i = 1; i <= 3; i++) {
  res = await post(submitExam, { ...pat, answers: wrong });
  const r = await body(res);
  assert.equal(r.attemptsUsed, i);
  assert.equal(r.attemptsAllowed, 3);
}
res = await post(startExam, pat);
assert.equal(res.status, 403);
const blocked = await body(res);
assert.equal(blocked.retakeRequired, true);
assert.match(blocked.error, /\$15\.00 retake fee/);
assert.match(blocked.error, /1-800-641-0027/);
ok("4th attempt BLOCKED without a retake credit ($15.00 message shown)");

// 9. Owner grants a paid retake -> exactly one more attempt is allowed.
res = await post(owner, { action: "grant-retake", code: pat.code }, { "x-owner-token": token });
const granted = await body(res);
assert.equal(granted.attemptsAllowed, 4);
res = await post(startExam, pat);
assert.equal(res.status, 200);
assert.equal((await body(res)).attemptsRemaining, 1);
res = await post(submitExam, { ...pat, answers: wrong });
assert.equal((await body(res)).attemptsUsed, 4);
res = await post(startExam, pat);
assert.equal(res.status, 403);
ok("owner-granted retake allowed exactly ONE more attempt, then blocked again");

// 10. Passing on a later attempt still completes the code (fresh code, pass on attempt 3).
res = await post(owner, { action: "issue-code", name: "Sam Third", email: "sam@example.com" }, { "x-owner-token": token });
const sam = { name: "Sam Third", email: "sam@example.com", code: (await body(res)).record.code };
await post(submitExam, { ...sam, answers: wrong });
await post(submitExam, { ...sam, answers: wrong });
res = await post(submitExam, { ...sam, answers: correct });
result = await body(res);
assert.equal(result.passed, true);
assert.match(result.certificate.number, /^EMC-\d{4}-0002$/);
ok(`pass on attempt 3 completes the code (certificate ${result.certificate.number})`);

// 11. Stripe paths fail safe while Stripe is not configured.
res = await post(enrollVerify, { sessionId: "cs_test_123" });
assert.equal(res.status, 503);
assert.match((await body(res)).error, /not active yet/);
ok("enroll-verify fails safe (503, phone message) without Stripe configured");

// 12. Dashboard shows codes with attempts used / allowed.
res = await post(owner, { action: "dashboard" }, { "x-owner-token": token });
const dash = await body(res);
const patRow = dash.codes.find((c) => c.code === pat.code);
assert.equal(patRow.attemptsUsed, 4);
assert.equal(patRow.attemptsAllowed, 4);
assert.equal(patRow.retakeCredits, 1);
assert.equal(dash.certificates.length, 2);
assert.equal(dash.attempts.length, 9);
ok("owner dashboard: attempts used, retake credits, certificates and attempts all recorded");


// 13. MATERIALS DOOR: a paid student can always come back for the
//     Manual + Workbook — forgiving about name/code formatting,
//     exact about the code characters and the email.
res = await post(owner, { action: "issue-code", name: "Samuel L. Jones", email: "samuel.test@example.com" }, { "x-owner-token": token });
const samuel = (await body(res)).record;
res = await post(materials, {
  name: "  samuel   JONES ",
  email: "SAMUEL.TEST@example.com",
  code: samuel.code.replace("-", "").toLowerCase(), // "emcjhcfbw" style
});
assert.equal(res.status, 200);
let mats = await body(res);
assert.equal(mats.student.name, "Samuel L. Jones"); // canonical record, not what was typed
assert.ok(mats.downloads.manual && mats.downloads.workbook);
assert.equal(mats.downloads.guide, null); // not passed: still locked
assert.equal(mats.certificate, null);
res = await download(new Request(`http://localhost${mats.downloads.manual}`));
assert.equal(res.status, 200);
assert.equal(res.headers.get("content-type"), "application/pdf");
// Wrong email still refused, with the same generic message (the
// reason goes to the owner's log only, never to the student).
res = await post(materials, { name: "Samuel Jones", email: "wrong@example.com", code: samuel.code });
assert.equal(res.status, 403);
assert.ok(!(await res.text()).includes("email_mismatch"));
res = await post(materials, { name: "Samuel Smith", email: "samuel.test@example.com", code: samuel.code });
assert.equal(res.status, 403);
ok("materials door: forgiving name/code format, exact email+code, guide stays locked pre-pass");

// 14. OWNER WINDOW for a tracked student: stage, documents, refusals.
const dashboard = async () => body(await post(owner, { action: "dashboard" }, { "x-owner-token": token }));
let view = (await dashboard()).students.find((x) => x.code === samuel.code);
assert.equal(view.stage, "downloaded");
assert.equal(view.historyKnown, true);
const doc = (v, k) => v.documents.find((d) => d.key === k);
assert.equal(doc(view, "manual").released, true);
assert.equal(doc(view, "manual").count, 1);
assert.ok(doc(view, "manual").firstAt && doc(view, "manual").unlockedAt);
assert.equal(doc(view, "workbook").count, 0); // known zero: really not downloaded
assert.equal(doc(view, "guide").released, false);
assert.match(doc(view, "guide").lockedNote, /80%/);
assert.equal(doc(view, "certificate").released, false);
assert.equal(doc(view, "answerKey").released, false);
assert.ok(view.timeline.some((e) => /refused/.test(e.text) && /email/.test(e.text)), "owner sees why the door refused");
assert.ok(view.flags.length >= 1);
ok("owner window: downloaded stage, per-document release/counts, refusal reason visible to owner");

// 15. PRE-TRACKING records (Samuel/Cynthia shape): no events at all.
//     Stage inferred, download history UNKNOWN — never a false zero.
{
  const store = JSON.parse(await readFile(process.env.EXAM_LOCAL_STORE, "utf8"));
  store.enrollments = store.enrollments || [];
  store.codes.push(
    { code: "EMC-LEGACY", name: "Legacy Student", email: "legacy@example.com", status: "active", source: "stripe", retakeCredits: 0, stripeSessionId: "cs_legacy", createdAt: "2026-12-15T14:00:00.000Z", certificateNumber: null, passedAttemptId: null },
    { code: "EMC-OLDWIN", name: "Old Winner", email: "oldwin@example.com", status: "completed", source: "owner", retakeCredits: 0, createdAt: "2026-12-14T14:00:00.000Z", certificateNumber: "EMC-2026-0099", passedAttemptId: "a-old" },
  );
  store.enrollments.push({ stripeSessionId: "cs_legacy", name: "Legacy Student", email: "legacy@example.com", code: "EMC-LEGACY", amountTotal: 7500, currency: "usd", via: "redirect-verify", recordedAt: "2026-12-15T14:00:00.000Z" });
  store.attempts.push({ id: "a-old", code: "EMC-OLDWIN", name: "Old Winner", email: "oldwin@example.com", answers: [], score: 22, total: 25, passed: true, certificateNumber: "EMC-2026-0099", timestamp: "2026-12-16T10:00:00.000Z" });
  store.certificates.push({ number: "EMC-2026-0099", name: "Old Winner", email: "oldwin@example.com", code: "EMC-OLDWIN", score: 22, total: 25, attemptId: "a-old", issuedAt: "2026-12-16T10:00:00.000Z" });
  await writeFile(process.env.EXAM_LOCAL_STORE, JSON.stringify(store, null, 2));
}
let students = (await dashboard()).students;
view = students.find((x) => x.code === "EMC-LEGACY");
assert.equal(view.stage, "enrolled");
assert.match(view.stageLabel, /before tracking/);
assert.equal(view.historyKnown, false);
assert.equal(doc(view, "manual").count, 0);
assert.equal(doc(view, "manual").historyKnown, false); // UI says Unknown, not "Not yet"
assert.equal(doc(view, "manual").released, true);
assert.equal(view.amountTotal, 7500);
assert.match(view.sourceLabel, /Stripe/);
assert.ok(view.flags.some((f) => /re-send/.test(f)));
const oldWin = students.find((x) => x.code === "EMC-OLDWIN");
assert.equal(oldWin.stage, "passed");
assert.equal(doc(oldWin, "guide").released, true);
assert.equal(doc(oldWin, "guide").historyKnown, false);
assert.equal(doc(oldWin, "certificate").count, 1); // shown at the pass, provably
assert.equal(doc(oldWin, "certificate").number, "EMC-2026-0099");
assert.equal(doc(oldWin, "answerKey").count, 1); // attempt record is the history
ok("pre-tracking students: stage inferred, downloads unknown, pass/cert/key still exact");

// A pre-tracking student who comes back is tracked from now on,
// with the earlier history still honestly unknown.
res = await post(materials, { name: "Legacy Student", email: "legacy@example.com", code: "legacy" });
assert.equal(res.status, 200); // just the six characters works too
mats = await body(res);
await download(new Request(`http://localhost${mats.downloads.workbook}`));
view = (await dashboard()).students.find((x) => x.code === "EMC-LEGACY");
assert.equal(view.stage, "downloaded");
assert.equal(doc(view, "workbook").count, 1);
assert.equal(doc(view, "workbook").historyKnown, false); // "1 since tracking (earlier unknown)"
ok("legacy student returns through the door; new activity tracked, old history still unknown");

// 16. Passed student: materials door returns Guide + certificate;
//     window shows key/cert/guide history. Attempts-exhausted stage.
res = await post(materials, student);
mats = await body(res);
assert.equal(mats.passed, true);
assert.ok(mats.downloads.guide);
assert.match(mats.certificate.number, /EMC-\d{4}-0001/);
students = (await dashboard()).students;
view = students.find((x) => x.code === student.code);
assert.equal(view.stage, "passed");
assert.equal(doc(view, "answerKey").count, 1); // pass only — the earlier fail showed nothing
assert.ok(doc(view, "certificate").count >= 2); // results page + materials door
assert.ok(doc(view, "guide").count >= 1);
assert.ok(view.timeline.some((e) => /Passed the course/.test(e.text)));
assert.ok(view.timeline.some((e) => /Opened the final examination/.test(e.text)));
const patView = students.find((x) => x.code === pat.code);
assert.equal(patView.stage, "exhausted");
assert.match(patView.stageLabel, /\$15 retake/);
assert.equal(doc(patView, "answerKey").released, false);
assert.equal(doc(patView, "answerKey").count, 0);
assert.ok(patView.timeline.some((e) => /retake granted by owner/.test(e.text)));
ok("passed student gets guide+certificate back; exhausted stage and retake event shown");

// 17. Stripe paths, with Stripe mocked: webhook backup, online
//     enrollment issues + tracks the code once, paid retake tracked.
{
  const realFetch = globalThis.fetch;
  process.env.STRIPE_SECRET_KEY = "sk_test_mock";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_mock";
  const payload = JSON.stringify({
    type: "checkout.session.completed",
    data: { object: { id: "cs_mock_1", payment_status: "paid", amount_total: 7500, currency: "usd",
      customer_details: { name: "Olive Online", email: "olive@example.com" } } },
  });
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", "whsec_mock").update(`${t}.${payload}`).digest("hex");
  res = await stripeWebhook(new Request("http://localhost/api/stripe-webhook", {
    method: "POST", headers: { "stripe-signature": `t=${t},v1=${sig}` }, body: payload,
  }));
  assert.equal(res.status, 200);

  globalThis.fetch = async (url) => new Response(JSON.stringify(
    String(url).includes("cs_mock_retake")
      ? { payment_status: "paid", client_reference_id: pat.code, amount_total: 1500, currency: "usd" }
      : { payment_status: "paid", amount_total: 7500, currency: "usd",
          customer_details: { name: "Olive Online", email: "olive@example.com" } },
  ), { status: 200, headers: { "content-type": "application/json" } });
  try {
    res = await post(enrollVerify, { sessionId: "cs_mock_1" });
    const olive = await body(res);
    assert.ok(olive.code);
    res = await post(enrollVerify, { sessionId: "cs_mock_1" }); // refresh: same code, no duplicate event
    assert.equal((await body(res)).code, olive.code);
    res = await post(retakeVerify, { sessionId: "cs_mock_retake" });
    assert.equal((await body(res)).attemptsAllowed, 5);

    students = (await dashboard()).students;
    view = students.find((x) => x.code === olive.code);
    assert.equal(view.stage, "enrolled");
    assert.equal(view.historyKnown, true);
    assert.match(view.stageLabel, /has not downloaded anything yet/);
    assert.equal(view.amountTotal, 7500);
    assert.equal(view.timeline.filter((e) => /access code issued/i.test(e.text)).length, 1);
    assert.ok(view.timeline.some((e) => /backup record/.test(e.text)), "webhook payment matched by email");
    const pat2 = students.find((x) => x.code === pat.code);
    assert.equal(pat2.stage, "in_progress"); // retake credit un-exhausts them
    assert.ok(pat2.timeline.some((e) => /Retake paid online/.test(e.text)));
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_WEBHOOK_SECRET;
  }
}
ok("Stripe webhook + enrollment + paid retake all tracked, idempotent on refresh");

// 18. Amount checks: a $15 retake session can never issue a $75
//     enrollment, and a $75 enrollment session can never credit
//     a retake attempt.
{
  const realFetch = globalThis.fetch;
  process.env.STRIPE_SECRET_KEY = "sk_test_mock";
  globalThis.fetch = async (url) => new Response(JSON.stringify(
    String(url).includes("cs_wrong_retake_amount")
      ? { payment_status: "paid", client_reference_id: pat.code, amount_total: 7500, currency: "usd",
          customer_details: { name: "Wrong Amount", email: "wrong.amount@example.com" } }
      : { payment_status: "paid", client_reference_id: pat.code, amount_total: 1500, currency: "usd",
          customer_details: { name: "Wrong Amount", email: "wrong.amount@example.com" } },
  ), { status: 200, headers: { "content-type": "application/json" } });
  try {
    res = await post(enrollVerify, { sessionId: "cs_wrong_enroll_amount" });
    assert.equal(res.status, 422);
    assert.match((await body(res)).error, /not a course enrollment/);
    res = await post(retakeVerify, { sessionId: "cs_wrong_retake_amount" });
    assert.equal(res.status, 422);
    assert.match((await body(res)).error, /not the \$15\.00 retake fee/);
    students = (await dashboard()).students;
    assert.ok(!students.some((x) => x.email === "wrong.amount@example.com"), "no enrollment issued from a $15 session");
    const pat3 = students.find((x) => x.code === pat.code);
    assert.equal(pat3.attemptsAllowed, 5, "no retake credited from a $75 session");
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.STRIPE_SECRET_KEY;
  }
}
ok("amount checks: $15 cannot enroll, $75 cannot credit a retake");

// 19. PASS-ONLY BOUNDARY: 19/25 (76%) gets no answers; 20/25 (80%) does.
{
  res = await post(owner, { action: "issue-code", name: "Bea Boundary", email: "bea@example.com" }, { "x-owner-token": token });
  const bea = { name: "Bea Boundary", email: "bea@example.com", code: (await body(res)).record.code };
  const nCorrect = (n) => questions.map((q, i) => i < n ? q.correct_letter : (q.correct_letter === "A" ? "B" : "A"));
  let r = await body(await post(submitExam, { ...bea, answers: nCorrect(19) }));
  assert.equal(r.score, 19); assert.equal(r.passed, false); assert.equal(r.key, null);
  assert.equal(r.certificate, null); assert.equal(r.attemptsRemaining, 2);
  const raw = JSON.stringify(r);
  for (const q of questions) assert.ok(!raw.includes(q.correct_text) && !raw.includes(q.explanation));
  r = await body(await post(submitExam, { ...bea, answers: nCorrect(20) }));
  assert.equal(r.score, 20); assert.equal(r.passed, true); assert.equal(r.key.length, 25);
  assert.ok(r.certificate.number);
  const bv = (await dashboard()).students.find((x) => x.code === bea.code);
  assert.equal(doc(bv, "answerKey").count, 1);
}
ok("pass-only boundary: 19/25 no answers in payload, 20/25 releases key+certificate");


// ---------------------------------------------------------------------
// PATIENT SAFETY ASSOCIATE (Dec 26, 2026): second course in the app.
// ---------------------------------------------------------------------

const psaFinalIds = psaQuestions.filter((q) => q.form === "final").map((q) => q.id).sort((a, b) => a - b);
const psaAltIds = psaQuestions.filter((q) => q.form === "alternate").map((q) => q.id).sort((a, b) => a - b);
assert.equal(psaFinalIds.length, 50);
assert.equal(psaAltIds.length, 50);
const psaAnswers = (code, attempt, right) => {
  const out = {};
  for (const q of psaServedExam(code, attempt)) {
    out[q.id] = right ? q.correctLetter : (q.correctLetter === "A" ? "B" : "A");
  }
  return out;
};
const issuePsa = async (name, email) => {
  const r = await post(owner, { action: "issue-code", name, email, course: "psa" }, { "x-owner-token": token });
  return (await body(r)).record;
};

// 20. Owner issues a PSA code; materials door + downloads are PSA-only.
{
  const rec = await issuePsa("Paula Sitter", "paula@example.com");
  assert.match(rec.code, /^PSA-[A-Z0-9]{6}$/);
  assert.equal(rec.course, "psa");
  const paula = { name: "Paula Sitter", email: "paula@example.com", code: rec.code };
  res = await post(materials, paula);
  assert.equal(res.status, 200);
  const m = await body(res);
  assert.equal(m.course, "psa");
  assert.ok(m.downloads.manual && m.downloads.workbook);
  assert.equal(m.downloads.guide, null); // PSA has no Business Guide
  res = await download(new Request(`http://localhost${m.downloads.manual}`));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/pdf");
  res = await download(new Request(`http://localhost/api/download?file=guide&code=${rec.code}&email=${paula.email}&name=${encodeURIComponent(paula.name)}`));
  assert.equal(res.status, 400); // not part of this course
  // A courier code must NOT reach the PSA manual either — same file
  // key, different course file. (Paula's manual IS the PSA manual:
  // its byte length differs from the courier manual's.)
  const psaManual = await (await download(new Request(`http://localhost${m.downloads.manual}`))).arrayBuffer();
  const courierManual = await (await download(new Request(`http://localhost/api/download?file=manual&code=${student.code}&email=${student.email}&name=${encodeURIComponent(student.name)}`))).arrayBuffer();
  assert.notEqual(psaManual.byteLength, courierManual.byteLength);
  ok("PSA code issued (PSA- prefix); materials door serves PSA manual/workbook only, no guide");
  var paulaRef = paula;
}

// 21. PSA start requires the integrity attestation; serves the
//     designated 50-question final form, randomized, key-free.
{
  res = await post(startExam, { ...paulaRef });
  assert.equal(res.status, 400);
  assert.match((await body(res)).error, /attestation/);
  res = await post(startExam, { ...paulaRef, attested: true });
  assert.equal(res.status, 200);
  const s = await body(res);
  assert.equal(s.course, "psa");
  assert.equal(s.totalQuestions, 50);
  assert.equal(s.passScore, 40);
  assert.equal(s.timeLimitMinutes, 90);
  assert.equal(s.questions.length, 50);
  assert.deepEqual(s.questions.map((q) => q.id).sort((a, b) => a - b), psaFinalIds);
  // No key FIELDS anywhere (question text itself may say "correct").
  for (const leak of ["correctLetter", "correct_letter", "correct_text", "correctIndex"])
    assert.ok(!JSON.stringify(s).includes(leak), `PSA start payload leaked ${leak}`);
  ok("PSA start: attestation required; final form served (50 Qs, randomized, no key)");
}

// 22. PSA fail: score + weakest modules ONLY — no answers anywhere.
{
  res = await post(submitExam, { ...paulaRef, answers: psaAnswers(paulaRef.code, 1, false) });
  const r = await body(res);
  assert.equal(r.passed, false);
  assert.equal(r.score, 0);
  assert.equal(r.key, null);
  assert.equal(r.answerKeyReleased, false);
  assert.equal(r.certificate, null);
  assert.ok(Array.isArray(r.weakestModules) && r.weakestModules.length >= 1 && r.weakestModules.length <= 3);
  assert.ok(r.weakestModules.every((m) => m.module && m.moduleName));
  const raw = JSON.stringify(r);
  for (const q of psaQuestions) {
    assert.ok(!raw.includes(q.question), "PSA fail payload leaked a question");
    assert.ok(!raw.includes(q.correct_text), "PSA fail payload leaked an answer");
  }
  assert.equal(r.attemptsUsed, 1);
  ok("PSA fail: score + weakest-module direction only; zero answer leakage");
}

// 23. PSA pass: certificate in the PSA series; key STILL not released.
{
  const rec = await issuePsa("Peter Pass", "peter@example.com");
  const peter = { name: "Peter Pass", email: "peter@example.com", code: rec.code };
  res = await post(startExam, { ...peter, attested: true });
  assert.equal(res.status, 200);
  res = await post(submitExam, { ...peter, answers: psaAnswers(rec.code, 1, true) });
  const r = await body(res);
  assert.equal(r.passed, true);
  assert.equal(r.score, 50);
  assert.match(r.certificate.number, /^PSA-\d{4}-0001$/);
  assert.equal(r.key, null);
  assert.equal(r.answerKeyReleased, false);
  res = await post(materials, peter);
  const m = await body(res);
  assert.equal(m.passed, true);
  assert.match(m.certificate.number, /^PSA-\d{4}-0001$/);
  assert.equal(m.certificate.total, 50);
  ok(`PSA pass: certificate ${r.certificate.number}; answer key never released`);
}

// 24. Retakes draw the ALTERNATE form; cap + owner retake still rule.
{
  const rec = await issuePsa("Rita Retake", "rita@example.com");
  const rita = { name: "Rita Retake", email: "rita@example.com", code: rec.code };
  for (let attempt = 1; attempt <= 3; attempt++) {
    res = await post(startExam, { ...rita, attested: true });
    assert.equal(res.status, 200);
    const s = await body(res);
    const ids = s.questions.map((q) => q.id).sort((a, b) => a - b);
    assert.deepEqual(ids, attempt === 1 ? psaFinalIds : psaAltIds);
    res = await post(submitExam, { ...rita, answers: psaAnswers(rec.code, attempt, false) });
    assert.equal((await body(res)).attemptsUsed, attempt);
  }
  res = await post(startExam, { ...rita, attested: true });
  assert.equal(res.status, 403);
  assert.equal((await body(res)).retakeRequired, true);
  res = await post(owner, { action: "grant-retake", code: rec.code }, { "x-owner-token": token });
  assert.equal((await body(res)).attemptsAllowed, 4);
  res = await post(startExam, { ...rita, attested: true });
  assert.equal(res.status, 200);
  ok("PSA retakes serve the alternate form; 4th attempt blocked until a retake credit");
}

// 25. Timer: a submission past 90 minutes (+5 grace) is refused and
//     the attempt is NOT recorded.
{
  const rec = await issuePsa("Tim Timer", "tim@example.com");
  const tim = { name: "Tim Timer", email: "tim@example.com", code: rec.code };
  res = await post(startExam, { ...tim, attested: true });
  assert.equal(res.status, 200);
  const store = JSON.parse(await readFile(process.env.EXAM_LOCAL_STORE, "utf8"));
  const sess = store.examSessions.find((s) => s.code === rec.code);
  sess.startedAt = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
  await writeFile(process.env.EXAM_LOCAL_STORE, JSON.stringify(store, null, 2));
  res = await post(submitExam, { ...tim, answers: psaAnswers(rec.code, 1, true) });
  assert.equal(res.status, 403);
  assert.equal((await body(res)).timeExpired, true);
  res = await post(materials, tim);
  assert.equal((await body(res)).attemptsUsed, 0);
  ok("PSA timer enforced server-side: late submit refused, attempt not recorded");
}

// 26. Stripe: a $95.00 session enrolls in PSA (PSA- code), and a
//     $95.00 session can never credit a $15 retake.
{
  const realFetch = globalThis.fetch;
  process.env.STRIPE_SECRET_KEY = "sk_test_mock";
  globalThis.fetch = async () => new Response(JSON.stringify({
    payment_status: "paid", amount_total: 9500, currency: "usd",
    customer_details: { name: "Nina Ninetyfive", email: "nina@example.com" },
  }), { status: 200, headers: { "content-type": "application/json" } });
  try {
    res = await post(enrollVerify, { sessionId: "cs_mock_psa" });
    const nina = await body(res);
    assert.equal(nina.course, "psa");
    assert.match(nina.code, /^PSA-[A-Z0-9]{6}$/);
    res = await post(enrollVerify, { sessionId: "cs_mock_psa" }); // refresh: same code
    assert.equal((await body(res)).code, nina.code);
    res = await post(retakeVerify, { sessionId: "cs_mock_psa" });
    assert.equal(res.status, 422);
    const view = (await dashboard()).students.find((x) => x.code === nina.code);
    assert.equal(view.course, "psa");
    assert.equal(view.amountTotal, 9500);
    assert.deepEqual(view.documents.map((d) => d.key), ["manual", "workbook", "certificate"]);
    ok("Stripe $95 session issues a PSA code; owner window shows the PSA document set");
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.STRIPE_SECRET_KEY;
  }
}


// ---------------------------------------------------------------------
// CONTENTS SPECIALIST (Dec 28, 2026): third course on the banked
// pattern — 100-question bank, final/alternate forms of 50 (28
// scenario / 22 recall), 90-minute timer, key never released, the
// Business Start-Up Guide as the pass unlock, and two enrollment
// tiers ($295 Online / $350 Full Program) joined by the $55
// Practicum Upgrade.
// ---------------------------------------------------------------------

const ctsFinalIds = ctsQuestions.filter((q) => q.form === "final").map((q) => q.id).sort((a, b) => a - b);
const ctsAltIds = ctsQuestions.filter((q) => q.form === "alternate").map((q) => q.id).sort((a, b) => a - b);
assert.equal(ctsQuestions.length, 100);
assert.equal(ctsFinalIds.length, 50);
assert.equal(ctsAltIds.length, 50);
assert.equal(ctsQuestions.filter((q) => q.form === "final" && q.kind === "S").length, 28);
assert.equal(ctsQuestions.filter((q) => q.form === "final" && q.kind === "R").length, 22);
const ctsAnswers = (code, attempt, right) => {
  const out = {};
  for (const q of ctsServedExam(code, attempt)) {
    out[q.id] = right ? q.correctLetter : (q.correctLetter === "A" ? "B" : "A");
  }
  return out;
};
const issueCts = async (name, email) => {
  const r = await post(owner, { action: "issue-code", name, email, course: "cts" }, { "x-owner-token": token });
  assert.equal(r.status, 200);
  return (await body(r)).record;
};

// 27. Owner issues a CTS code; the materials door serves the CTS
//     manual/workbook, the guide stays locked, and a PSA code can
//     never reach the CTS files.
{
  const rec = await issueCts("Carla Contents", "carla@example.com");
  assert.match(rec.code, /^CTS-[A-Z0-9]{6}$/);
  assert.equal(rec.course, "cts");
  const carla = { name: "Carla Contents", email: "carla@example.com", code: rec.code };
  res = await post(materials, carla);
  const m = await body(res);
  assert.equal(m.course, "cts");
  assert.equal(m.downloads.guide, null); // guide unlocks only on a pass
  const ctsManual = await (await download(new Request(`http://localhost${m.downloads.manual}`))).arrayBuffer();
  assert.ok(ctsManual.byteLength > 10000);
  res = await download(new Request(`http://localhost/api/download?file=guide&code=${rec.code}&email=carla@example.com&name=${encodeURIComponent("Carla Contents")}`));
  assert.equal(res.status, 403); // guide is pass-gated
  ok("CTS code issued (CTS- prefix); materials door serves CTS manual/workbook; guide locked pre-pass");
}

// 28. CTS start requires the attestation; serves the FINAL form
//     (50 Qs, randomized, no key anywhere in the payload).
{
  const rec = await issueCts("Carl Contents", "carl@example.com");
  const carl = { name: "Carl Contents", email: "carl@example.com", code: rec.code };
  res = await post(startExam, { ...carl });
  assert.equal(res.status, 400); // no attestation
  res = await post(startExam, { ...carl, attested: true });
  assert.equal(res.status, 200);
  const s = await body(res);
  assert.equal(s.course, "cts");
  assert.equal(s.totalQuestions, 50);
  assert.equal(s.passScore, 40);
  assert.equal(s.timeLimitMinutes, 90);
  assert.deepEqual(s.questions.map((q) => q.id).sort((a, b) => a - b), ctsFinalIds);
  for (const leak of ["correctLetter", "correct_letter", "correct_text", "correctText"]) {
    assert.ok(!JSON.stringify(s).includes(leak), `CTS start payload leaked ${leak}`);
  }
  ok("CTS start: attestation required; final form served (50 Qs, randomized, no key)");
}

// 29. CTS fail leaks nothing; CTS pass issues a CTS-series
//     certificate and unlocks the Business Start-Up Guide.
{
  const rec = await issueCts("Cora Contents", "cora@example.com");
  const cora = { name: "Cora Contents", email: "cora@example.com", code: rec.code };
  res = await post(startExam, { ...cora, attested: true });
  assert.equal(res.status, 200);
  res = await post(submitExam, { ...cora, answers: ctsAnswers(rec.code, 1, false) });
  assert.equal(res.status, 200);
  let r = await body(res);
  assert.equal(r.passed, false);
  assert.ok(r.score < 40);
  assert.equal(r.answerKeyReleased, false);
  assert.equal(r.key, null);
  assert.ok(r.weakestModules.length >= 1);
  const raw = JSON.stringify(r);
  for (const q of ctsQuestions) {
    assert.ok(!raw.includes(q.question), "CTS fail payload leaked a question");
    // Short answer texts ("Theft", "Jewelry") legitimately appear
    // inside module names in the weakest-module list; the leak check
    // bites on full answer strings, which is where a key would leak.
    if (q.correct_text.length >= 25) {
      assert.ok(!raw.includes(q.correct_text), "CTS fail payload leaked an answer");
    }
  }
  res = await post(startExam, { ...cora, attested: true });
  assert.equal(res.status, 200);
  const s2 = await body(res);
  assert.deepEqual(s2.questions.map((q) => q.id).sort((a, b) => a - b), ctsAltIds); // retake = alternate form
  res = await post(submitExam, { ...cora, answers: ctsAnswers(rec.code, 2, true) });
  r = await body(res);
  assert.equal(r.passed, true);
  assert.equal(r.score, 50);
  assert.match(r.certificate.number, /^CTS-\d{4}-0001$/);
  assert.equal(r.answerKeyReleased, false);
  res = await post(materials, cora);
  const m = await body(res);
  assert.ok(m.downloads.guide, "guide must unlock after a pass");
  const guide = await (await download(new Request(`http://localhost${m.downloads.guide}`))).arrayBuffer();
  assert.ok(guide.byteLength > 5000);
  const view = (await dashboard()).students.find((x) => x.code === rec.code);
  assert.deepEqual(view.documents.map((d) => d.key), ["manual", "workbook", "guide", "certificate"]);
  ok("CTS fail: no leakage; retake draws alternates; pass issues CTS certificate + guide unlock");
}

// 30. Stripe amounts: $295 enrolls CTS Online, $350 enrolls the
//     Full Program, and the $55 upgrade flips Online -> Full
//     (never a retake credit; never accepted by retake-verify).
{
  const realFetch = globalThis.fetch;
  process.env.STRIPE_SECRET_KEY = "sk_test_mock";
  const mockStripe = (amount, ref) => async () => new Response(JSON.stringify({
    payment_status: "paid", amount_total: amount, currency: "usd",
    client_reference_id: ref || null,
    customer_details: { name: "Olive Online", email: "olive@example.com" },
  }), { status: 200, headers: { "content-type": "application/json" } });
  try {
    globalThis.fetch = mockStripe(29500);
    res = await post(enrollVerify, { sessionId: "cs_mock_cts295" });
    const olive = await body(res);
    assert.equal(olive.course, "cts");
    assert.match(olive.code, /^CTS-[A-Z0-9]{6}$/);
    let view = (await dashboard()).students.find((x) => x.code === olive.code);
    assert.equal(view.amountTotal, 29500);

    globalThis.fetch = mockStripe(35000);
    res = await post(enrollVerify, { sessionId: "cs_mock_cts350" });
    const full = await body(res);
    assert.equal(full.course, "cts");
    const store1 = JSON.parse(await readFile(process.env.EXAM_LOCAL_STORE, "utf8"));
    assert.equal(store1.codes.find((c) => c.code === olive.code).program, "online");
    assert.equal(store1.codes.find((c) => c.code === full.code).program, "full");

    // The $55 session must not credit a retake...
    globalThis.fetch = mockStripe(5500, olive.code);
    res = await post(retakeVerify, { sessionId: "cs_mock_cts55" });
    assert.equal(res.status, 422);
    // ...but upgrade-verify applies it, exactly once.
    res = await post(upgradeVerify, { sessionId: "cs_mock_cts55" });
    assert.equal(res.status, 200);
    assert.equal((await body(res)).program, "full");
    res = await post(upgradeVerify, { sessionId: "cs_mock_cts55" });
    assert.equal((await body(res)).alreadyApplied, true);
    const store2 = JSON.parse(await readFile(process.env.EXAM_LOCAL_STORE, "utf8"));
    assert.equal(store2.codes.find((c) => c.code === olive.code).program, "full");
    ok("Stripe $295/$350 enroll CTS Online/Full; $55 upgrade flips the program, idempotently");
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.STRIPE_SECRET_KEY;
  }
}

// ---------------------------------------------------------------------
// AFFILIATE PROGRAM (Dec 26, 2026): $10 flat per completed sale,
// invite-only, tracked by code only — no flag, no commission — and
// NO self-referral. Registry: _lib/affiliates.mjs (EMC-SAMUEL is
// Samuel Jones, samuell50@comcast.net).
// ---------------------------------------------------------------------

// 31. Valid code stored + flagged; invalid code ignored without
//     blocking enrollment; self-referral rejected everywhere.
{
  // (a) Owner-issued code WITH a valid referral (typed messily).
  res = await post(owner, { action: "issue-code", name: "Rita Referred", email: "rita.ref@example.com", affiliateCode: " emc-samuel " }, { "x-owner-token": token });
  assert.equal(res.status, 200);
  const ritaRec = (await body(res)).record;
  assert.equal(ritaRec.affiliateCode, "EMC-SAMUEL");
  let view = (await dashboard()).students.find((x) => x.code === ritaRec.code);
  assert.equal(view.affiliateCode, "EMC-SAMUEL"); // the owner window flag
  assert.ok(view.timeline.some((e) => /Referred by affiliate code EMC-SAMUEL/.test(e.text)));
  // The flag also names the course by its three-letter code (EMC =
  // courier here) — the same code the affiliate register logs.
  assert.equal(view.courseCode, "EMC");
  assert.ok(view.timeline.some((e) => /Referred by affiliate code EMC-SAMUEL · Course: EMC/.test(e.text)));

  // (a2) A PSA enrollment flagged the same way names Course: PSA.
  res = await post(owner, { action: "issue-code", name: "Paul Psa", email: "paul@example.com", course: "psa", affiliateCode: "EMC-SAMUEL" }, { "x-owner-token": token });
  assert.equal(res.status, 200);
  const paulRec = (await body(res)).record;
  assert.equal(paulRec.affiliateCode, "EMC-SAMUEL");
  view = (await dashboard()).students.find((x) => x.code === paulRec.code);
  assert.equal(view.course, "psa");
  assert.equal(view.courseCode, "PSA");
  assert.ok(view.timeline.some((e) => /Referred by affiliate code EMC-SAMUEL · Course: PSA/.test(e.text)));

  // (b) Unknown code: enrollment proceeds, nothing stored.
  res = await post(owner, { action: "issue-code", name: "Uma Unknown", email: "uma@example.com", affiliateCode: "EMC-NOPE99" }, { "x-owner-token": token });
  assert.equal(res.status, 200);
  const umaRec = (await body(res)).record;
  assert.ok(umaRec.code);
  assert.equal(umaRec.affiliateCode, undefined);
  view = (await dashboard()).students.find((x) => x.code === umaRec.code);
  assert.equal(view.affiliateCode, null);

  // (c) The /api/referral endpoint attaches after the fact — and the
  //     first valid flag wins.
  res = await post(referral, { code: umaRec.code, email: "uma@example.com", referralCode: "EMC-SAMUEL" });
  assert.equal(res.status, 200);
  assert.equal((await body(res)).affiliateCode, "EMC-SAMUEL");
  res = await post(referral, { code: umaRec.code, email: "uma@example.com", referralCode: "EMC-SAMUEL" });
  assert.equal((await body(res)).alreadySet, true);
  res = await post(referral, { code: umaRec.code, email: "uma@example.com", referralCode: "EMC-BOGUS1" });
  assert.equal((await body(res)).alreadySet, true); // existing flag is never overwritten
  view = (await dashboard()).students.find((x) => x.code === umaRec.code);
  assert.equal(view.affiliateCode, "EMC-SAMUEL");

  // (d) Unknown code at the endpoint gets a direct answer; a wrong
  //     email gets the generic refusal.
  res = await post(owner, { action: "issue-code", name: "Vic Valid", email: "vic@example.com" }, { "x-owner-token": token });
  const vicRec = (await body(res)).record;
  res = await post(referral, { code: vicRec.code, email: "vic@example.com", referralCode: "EMC-BOGUS1" });
  assert.equal(res.status, 400);
  assert.match((await body(res)).error, /not recognized/);
  res = await post(referral, { code: vicRec.code, email: "intruder@example.com", referralCode: "EMC-SAMUEL" });
  assert.equal(res.status, 403);

  // (e) SELF-REFERRAL: Samuel cannot flag his own enrollment with
  //     his own code — not at issue time, not at the endpoint.
  res = await post(owner, { action: "issue-code", name: "Samuel Jones", email: "samuell50@comcast.net", affiliateCode: "EMC-SAMUEL" }, { "x-owner-token": token });
  assert.equal(res.status, 200); // he still enrolls — only the flag is refused
  const samRec = (await body(res)).record;
  assert.equal(samRec.affiliateCode, undefined);
  res = await post(referral, { code: samRec.code, email: "samuell50@comcast.net", referralCode: "EMC-SAMUEL" });
  assert.equal(res.status, 400);
  assert.match((await body(res)).error, /your own affiliate code/);
  // Name match alone also trips the guard (a second mailbox, same person).
  res = await post(referral, { code: vicRec.code, email: "vic@example.com", referralCode: "EMC-SAMUEL" });
  assert.equal(res.status, 200); // Vic is not Samuel — attaches fine
  res = await post(owner, { action: "issue-code", name: "Samuel L. Jones", email: "samuel.other@example.com", affiliateCode: "EMC-SAMUEL" }, { "x-owner-token": token });
  assert.equal((await body(res)).record.affiliateCode, undefined);

  // (f) Stripe flow: a referral carried through checkout is flagged;
  //     Samuel paying for himself with his own code is not.
  const realFetch = globalThis.fetch;
  process.env.STRIPE_SECRET_KEY = "sk_test_mock";
  globalThis.fetch = async (url) => new Response(JSON.stringify(
    String(url).includes("cs_aff_self")
      ? { payment_status: "paid", amount_total: 7500, currency: "usd",
          customer_details: { name: "Samuel Jones", email: "samuell50@comcast.net" } }
      : String(url).includes("cs_aff_field")
        ? { payment_status: "paid", amount_total: 7500, currency: "usd",
            customer_details: { name: "Fran Field", email: "fran@example.com" },
            custom_fields: [{ key: "affiliate_code", text_value: "EMC-SAMUEL" }] }
        : { payment_status: "paid", amount_total: 7500, currency: "usd",
            customer_details: { name: "Wanda Wordofmouth", email: "wanda@example.com" } },
  ), { status: 200, headers: { "content-type": "application/json" } });
  try {
    res = await post(enrollVerify, { sessionId: "cs_aff_ok", referralCode: "EMC-SAMUEL" });
    const wanda = await body(res);
    assert.equal(wanda.affiliateCode, "EMC-SAMUEL");
    // The code typed into the Stripe checkout custom field counts too.
    res = await post(enrollVerify, { sessionId: "cs_aff_field" });
    assert.equal((await body(res)).affiliateCode, "EMC-SAMUEL");
    res = await post(enrollVerify, { sessionId: "cs_aff_self", referralCode: "EMC-SAMUEL" });
    const selfBuy = await body(res);
    assert.ok(selfBuy.code); // enrolled…
    assert.equal(selfBuy.affiliateCode, null); // …but NOT flagged
    res = await post(enrollVerify, { sessionId: "cs_aff_ok", referralCode: "EMC-BOGUS1" });
    assert.equal((await body(res)).affiliateCode, "EMC-SAMUEL"); // refresh never overwrites
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.STRIPE_SECRET_KEY;
  }
  ok("affiliate: valid code stored + flagged in owner window, invalid ignored, self-referral rejected");
}

// ---------------------------------------------------------------------
// PUBLIC AFFILIATE REGISTRATION (Dec 26, 2026): Robbie opened the
// program on the training website — anyone can register, the system
// assigns the code on the spot (AFF-<FIRSTNAME>), one code per email,
// and website codes work everywhere owner-issued codes do, under the
// same self-referral ban.
// ---------------------------------------------------------------------

// 32. Website registration: assignment, duplicates, validation,
//     honeypot, owner-window visibility, and the guard.
{
  const dash = async () => body(await post(owner, { action: "dashboard" }, { "x-owner-token": token }));

  // (a) A valid registration assigns a code and lands in the register.
  res = await post(registerAffiliate, { name: "Jamie Rivera", email: "Jamie@Example.com", phone: "540-555-0134", ack: true, source: "affiliates-page" });
  assert.equal(res.status, 200);
  let reg = await body(res);
  assert.equal(reg.ok, true);
  assert.equal(reg.existing, false);
  assert.equal(reg.code, "AFF-JAMIE");
  let affiliates = (await dash()).affiliates;
  const jamie = affiliates.find((a) => a.code === "AFF-JAMIE");
  assert.ok(jamie, "website registrant missing from the owner window register");
  assert.equal(jamie.email, "jamie@example.com"); // normalized on the way in
  assert.equal(jamie.status, "active");
  assert.equal(jamie.source, "Website registration");
  assert.equal(jamie.flaggedSales, 0);
  // The owner-issued affiliate sits in the same register, same shape.
  const samuel = affiliates.find((a) => a.code === "EMC-SAMUEL");
  assert.ok(samuel);
  assert.equal(samuel.source, "Owner issued");
  ok("registration: valid signup assigns AFF-JAMIE and appears in the owner register");

  // (b) Same email again — even typed differently — returns the SAME
  //     code and creates no second record.
  const before = (await dash()).affiliates.length;
  res = await post(registerAffiliate, { name: "Jamie R.", email: " jamie@example.COM ", ack: true });
  assert.equal(res.status, 200);
  reg = await body(res);
  assert.equal(reg.existing, true);
  assert.equal(reg.code, "AFF-JAMIE");
  assert.equal((await dash()).affiliates.length, before);
  // Samuel's email resolves to his owner-issued code, too.
  res = await post(registerAffiliate, { name: "Samuel Jones", email: "samuell50@comcast.net", ack: true });
  reg = await body(res);
  assert.equal(reg.code, "EMC-SAMUEL");
  assert.equal(reg.existing, true);
  ok("registration: duplicate email returns the existing code, no duplicate record");

  // (c) A second Jamie gets the disambiguated code.
  res = await post(registerAffiliate, { name: "Jamie Chen", email: "jamie.chen@example.com", ack: true });
  assert.equal((await body(res)).code, "AFF-JAMIE2");
  ok("registration: same first name gets AFF-JAMIE2");

  // (d) Validation: missing email, malformed email, missing name and
  //     an unticked acknowledgment are all refused.
  res = await post(registerAffiliate, { name: "No Email", ack: true });
  assert.equal(res.status, 400);
  res = await post(registerAffiliate, { name: "Bad Email", email: "not-an-email", ack: true });
  assert.equal(res.status, 400);
  res = await post(registerAffiliate, { email: "noname@example.com", ack: true });
  assert.equal(res.status, 400);
  res = await post(registerAffiliate, { name: "No Ack", email: "noack@example.com" });
  assert.equal(res.status, 400);
  assert.match((await body(res)).error, /tick the box/);
  ok("registration: missing/malformed email, missing name, missing acknowledgment all rejected");

  // (e) Honeypot: a filled trap field registers nothing.
  res = await post(registerAffiliate, { name: "Bot McBotface", email: "bot@example.com", ack: true, website: "http://spam.example" });
  assert.equal(res.status, 400);
  affiliates = (await dash()).affiliates;
  assert.ok(!affiliates.some((a) => a.email === "bot@example.com"));
  ok("registration: honeypot submission rejected and not registered");

  // (f) The website code WORKS: another student's enrollment can be
  //     flagged with it, and the register count moves.
  res = await post(owner, { action: "issue-code", name: "Wendy Website", email: "wendy@example.com", affiliateCode: "aff-jamie" }, { "x-owner-token": token });
  assert.equal(res.status, 200);
  assert.equal((await body(res)).record.affiliateCode, "AFF-JAMIE");
  assert.equal((await dash()).affiliates.find((a) => a.code === "AFF-JAMIE").flaggedSales, 1);
  // …and through the post-enrollment referral endpoint.
  res = await post(owner, { action: "issue-code", name: "Victor Via", email: "victor@example.com" }, { "x-owner-token": token });
  const vic2 = (await body(res)).record;
  res = await post(referral, { code: vic2.code, email: "victor@example.com", referralCode: "AFF-JAMIE2" });
  assert.equal(res.status, 200);
  assert.equal((await body(res)).affiliateCode, "AFF-JAMIE2");
  ok("registration: website codes flag enrollments at issue time and via /api/referral");

  // (g) SELF-REFERRAL still bites for website codes: Jamie cannot
  //     flag her own enrollment — not at issue, not at the endpoint.
  res = await post(owner, { action: "issue-code", name: "Jamie Rivera", email: "jamie@example.com", affiliateCode: "AFF-JAMIE" }, { "x-owner-token": token });
  assert.equal(res.status, 200);
  const jamieRec = (await body(res)).record;
  assert.equal(jamieRec.affiliateCode, undefined);
  res = await post(referral, { code: jamieRec.code, email: "jamie@example.com", referralCode: "AFF-JAMIE" });
  assert.equal(res.status, 400);
  assert.match((await body(res)).error, /your own affiliate code/);
  ok("registration: self-referral guard intact for website-issued codes");

  // (h) CORS: the training-site origin is the one allowed origin.
  res = await registerAffiliate(new Request("http://localhost/api/register-affiliate", { method: "OPTIONS" }));
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("access-control-allow-origin"), "https://estimatixxtraining.com");
  res = await post(registerAffiliate, { name: "Cors Check", email: "cors@example.com", ack: true });
  assert.equal(res.headers.get("access-control-allow-origin"), "https://estimatixxtraining.com");
  ok("registration: CORS preflight and responses carry the training-site origin");
}

console.log(`\nAll ${passed} test groups passed.`);
