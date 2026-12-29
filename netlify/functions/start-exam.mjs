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
import { publicQuestions, TOTAL_QUESTIONS, PASS_SCORE, psaPublicQuestions, PSA_TOTAL, PSA_PASS, PSA_TIME_LIMIT_MINUTES, ctsPublicQuestions, CTS_TOTAL, CTS_PASS, CTS_TIME_LIMIT_MINUTES, evsPublicQuestions, EVS_TOTAL, EVS_PASS, EVS_TIME_LIMIT_MINUTES, evsTrackAvailable } from "./_lib/exam.mjs";
import { courseOf, trackOf, hasTrackSelected } from "./_lib/courses.mjs";
import { logEvent } from "./_lib/events.mjs";

const BANKED = ["psa", "cts", "evs"];
const BANKED_EXAM = {
  psa: { questions: psaPublicQuestions, total: PSA_TOTAL, pass: PSA_PASS, minutes: PSA_TIME_LIMIT_MINUTES },
  cts: { questions: ctsPublicQuestions, total: CTS_TOTAL, pass: CTS_PASS, minutes: CTS_TIME_LIMIT_MINUTES },
  // EVS serves from the student's language track (Dec 29, 2026).
  evs: {
    questions: (code, attemptNumber, record) => evsPublicQuestions(code, attemptNumber, trackOf(record)),
    total: EVS_TOTAL, pass: EVS_PASS, minutes: EVS_TIME_LIMIT_MINUTES,
  },
};

export function retakeMessage(course) {
  const link =
    course && course.id === "psa"
      ? process.env.STRIPE_PSA_RETAKE_LINK_URL || ""
      : course && course.id === "cts"
        ? process.env.STRIPE_CTS_RETAKE_LINK_URL || ""
        : course && course.id === "evs"
          ? process.env.STRIPE_EVS_RETAKE_LINK_URL || ""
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
  // EVS first-sign-in track selection (Dec 29, 2026): a student who
  // did not choose a language track at enrollment chooses here, and
  // the choice is persisted on the record. A choice whose question
  // bank is not installed yet (Spanish, until its bank lands) is
  // refused in plain words — never silently swapped.
  if (course.id === "evs") {
    if (!hasTrackSelected(record) && body.track) {
      const t = String(body.track).trim().toLowerCase();
      if (t === "en" || t === "es") {
        if (!evsTrackAvailable(t)) {
          return json(
            { error: "The Spanish examination is not available yet — please call 1-800-641-0027. / El examen en español aún no está disponible — llame al 1-800-641-0027." },
            400,
          );
        }
        record.track = t;
        await writeCollection("codes", codes);
      }
    }
    if (trackOf(record) === "es" && !evsTrackAvailable("es")) {
      await logEvent({ type: "exam_start_blocked", code: record.code, reason: "track_not_available" });
      return json(
        { error: "The Spanish examination is not available yet — please call 1-800-641-0027. / El examen en español aún no está disponible — llame al 1-800-641-0027." },
        403,
      );
    }
  }
  if (BANKED.includes(course.id) && body.attested !== true) {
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

  if (BANKED.includes(course.id)) {
    const exam = BANKED_EXAM[course.id];
    const attemptNumber = attempts.length + 1;
    const startedAt = new Date().toISOString();
    // One live session per code: a fresh start replaces any stale one.
    const sessions = (await readCollection("examSessions")).filter((s) => s.code !== record.code);
    sessions.push({ code: record.code, attemptNumber, startedAt, attestedAt: startedAt });
    await writeCollection("examSessions", sessions);
    await logEvent({ type: "exam_started", code: record.code, attemptNumber, course: course.id, attested: true });
    return json({
      ok: true,
      course: course.id,
      courseTitle: course.id === "evs" && trackOf(record) === "es" ? course.titleEs : course.title,
      track: course.id === "evs" ? trackOf(record) : null,
      student: { name: record.name, email: record.email },
      totalQuestions: exam.total,
      passScore: exam.pass,
      timeLimitMinutes: exam.minutes,
      startedAt,
      attemptsUsed: attempts.length,
      attemptsAllowed: allowed,
      attemptsRemaining: allowed - attempts.length,
      questions: exam.questions(record.code, attemptNumber, record),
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
