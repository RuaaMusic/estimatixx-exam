// POST /api/start-exam  { name, email, code, attested? }
// Validates the student's access code and returns the questions
// WITHOUT the answer key. A code that has already produced a passing
// attempt is completed and cannot start a new attempt.
//
// ATTEMPT CAP (Robbie's rule, Dec 14, 2026): each code includes 3 exam
// attempts, plus one extra attempt per retake credit on the code (a
// paid $15.00 retake, granted by the owner or by online payment once
// Stripe is connected). A student who has used all included attempts
// cannot start another until a retake is paid.
//
// PATIENT SAFETY ASSOCIATE (Dec 26, 2026): PSA codes branch here.
// The PSA exam is 50 questions (attempt 1 = the designated final
// form; retakes = the alternate form), question and option order
// randomized per code + attempt, and TIMED at 90 minutes — the start
// is recorded in the "examSessions" collection and submit-exam
// enforces the limit. A PSA start also requires the integrity
// attestation (attested: true), recorded with the session.

import { readCollection, writeCollection } from "./_lib/store.mjs";
import { findMatchingCode, CODE_ERROR_MESSAGE, attemptsAllowed, json, readJsonBody } from "./_lib/util.mjs";
import { publicQuestions, TOTAL_QUESTIONS, PASS_SCORE, psaPublicQuestions, PSA_TOTAL, PSA_PASS, PSA_TIME_LIMIT_MINUTES } from "./_lib/exam.mjs";
import { courseOf } from "./_lib/courses.mjs";
import { logEvent } from "./_lib/events.mjs";

export function retakeMessage(course) {
  const isPsa = course && course.id === "psa";
  const link = isPsa
    ? process.env.STRIPE_PSA_RETAKE_LINK_URL || ""
    : process.env.STRIPE_RETAKE_LINK_URL || "";
  return (
    "Your enrollment included 3 attempts at the final examination, and you have used them all. " +
    "Each additional attempt is a $15.00 retake fee" +
    (link ? ` — pay online here: ${link} —` : "") +
    " or call 1-800-641-0027 to arrange your retake by phone."
  );
}

export default async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const body = await readJsonBody(req);
  const { name, email, code } = body;
  if (!name || !email || !code) {
    return json({ error: "Full name, email and access code are all required." }, 400);
  }
  const codes = await readCollection("codes");
  const { record, error, reason } = findMatchingCode(codes, { code, name, email });
  if (error) {
    if (record) await logEvent({ type: "exam_start_blocked", code: record.code, reason });
    return json({ error: CODE_ERROR_MESSAGE }, 403);
  }
  const course = courseOf(record);
  if (course.id === "psa" && body.attested !== true) {
    return json(
      { error: "Please read the examination integrity attestation and confirm it before starting." },
      400,
    );
  }
  if (record.status === "completed") {
    await logEvent({ type: "exam_start_blocked", code: record.code, reason: "already_completed" });
    return json(
      {
        error:
          "This access code has already been completed with a passing score. If you need your certificate reissued, call 1-800-641-0027.",
      },
      403,
    );
  }
  const attempts = (await readCollection("attempts")).filter((a) => a.code === record.code);
  const allowed = attemptsAllowed(record);
  if (attempts.length >= allowed) {
    await logEvent({ type: "exam_start_blocked", code: record.code, reason: "attempts_exhausted" });
    return json({ error: retakeMessage(course), retakeRequired: true, attemptsUsed: attempts.length, attemptsAllowed: allowed }, 403);
  }

  if (course.id === "psa") {
    const attemptNumber = attempts.length + 1;
    const startedAt = new Date().toISOString();
    // One live session per code: a fresh start replaces any stale one.
    const sessions = (await readCollection("examSessions")).filter((s) => s.code !== record.code);
    sessions.push({ code: record.code, attemptNumber, startedAt, attestedAt: startedAt });
    await writeCollection("examSessions", sessions);
    await logEvent({ type: "exam_started", code: record.code, attemptNumber, course: "psa", attested: true });
    return json({
      ok: true,
      course: "psa",
      courseTitle: course.title,
      student: { name: record.name, email: record.email },
      totalQuestions: PSA_TOTAL,
      passScore: PSA_PASS,
      timeLimitMinutes: PSA_TIME_LIMIT_MINUTES,
      startedAt,
      attemptsUsed: attempts.length,
      attemptsAllowed: allowed,
      attemptsRemaining: allowed - attempts.length,
      questions: psaPublicQuestions(record.code, attemptNumber),
    });
  }

  await logEvent({ type: "exam_started", code: record.code, attemptNumber: attempts.length + 1 });
  return json({
    ok: true,
    course: "courier",
    student: { name: record.name, email: record.email },
    totalQuestions: TOTAL_QUESTIONS,
    passScore: PASS_SCORE,
    attemptsUsed: attempts.length,
    attemptsAllowed: allowed,
    attemptsRemaining: allowed - attempts.length,
    questions: publicQuestions(),
  });
};
