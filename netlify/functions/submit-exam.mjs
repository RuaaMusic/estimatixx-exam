// POST /api/submit-exam  { name, email, code, answers }
// Grades server-side and locks the attempt into the permanent records.
//
// COURIER — PASS-ONLY ANSWER KEY (Robbie, Dec 20, 2026): at 80%+ the
// response releases the full answer key, a sequential certificate and
// the Business Guide unlock. Below 80% the server sends NO key at all —
// no correct letters/text, explanations, questions, options, selected
// answers or per-question correct/missed marks (those would leak the
// key by elimination across attempts). A fail returns only the score,
// attempts standing and generic study guidance. This is enforced here
// in the payload, not merely hidden in the UI.
//
// PATIENT SAFETY ASSOCIATE (Dec 26, 2026): PSA answers arrive as
// { questionId: "A".."D" } against the randomized served form, which
// the server recomputes from the code + attempt number. The PSA key
// is NEVER released — not on a pass, not on a fail. A pass releases
// the certificate only. A fail returns the score plus the student's
// WEAKEST MODULES to restudy (module-level direction only — never
// answers, never per-question marks). The 90-minute timer is enforced
// against the session recorded by start-exam: a submission arriving
// more than 5 minutes past the limit is refused and the attempt is
// NOT recorded (the student restarts with attempts unchanged).
//
// Attempt cap (both courses): a code includes 3 attempts plus one per
// paid retake credit — submissions beyond the allowance are refused.

import { randomUUID } from "node:crypto";
import { readCollection, writeCollection, nextCertificateNumber } from "./_lib/store.mjs";
import { findMatchingCode, CODE_ERROR_MESSAGE, attemptsAllowed, json, readJsonBody } from "./_lib/util.mjs";
import { gradeAnswers, TOTAL_QUESTIONS, PASS_SCORE, psaGrade, PSA_TOTAL, PSA_PASS, PSA_TIME_LIMIT_MINUTES, ctsGrade, CTS_TOTAL, CTS_PASS, CTS_TIME_LIMIT_MINUTES, evsGrade, EVS_TOTAL, EVS_PASS, EVS_TIME_LIMIT_MINUTES } from "./_lib/exam.mjs";
import { courseOf, trackOf } from "./_lib/courses.mjs";
import { logEvent, logEvents } from "./_lib/events.mjs";

const PSA_GRACE_MINUTES = 5;

export default async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const body = await readJsonBody(req);
  const { name, email, code, answers } = body;
  if (!name || !email || !code || answers == null) {
    return json({ error: "Name, email, access code and answers are all required." }, 400);
  }
  const codes = await readCollection("codes");
  const { record, error } = findMatchingCode(codes, { code, name, email });
  if (error) return json({ error: CODE_ERROR_MESSAGE }, 403);
  if (record.status === "completed") {
    return json(
      { error: "This access code has already been completed with a passing score." },
      403,
    );
  }
  const course = courseOf(record);
  if (course.id === "psa" || course.id === "cts" || course.id === "evs") return submitBanked({ body, record, codes, course });
  return submitCourier({ record, codes, answers });
};

async function submitCourier({ record, codes, answers }) {
  if (!Array.isArray(answers)) {
    return json({ error: "Name, email, access code and answers are all required." }, 400);
  }
  // Enforce the attempt cap at submission too (defense in depth).
  const priorAttempts = (await readCollection("attempts")).filter((a) => a.code === record.code);
  const allowed = attemptsAllowed(record);
  if (priorAttempts.length >= allowed) {
    return json(
      {
        error:
          "Your enrollment included 3 attempts at the final examination, and you have used them all. Each additional attempt is a $15.00 retake fee — call 1-800-641-0027 to arrange your retake.",
        retakeRequired: true,
        attemptsUsed: priorAttempts.length,
        attemptsAllowed: allowed,
      },
      403,
    );
  }

  const { score, key } = gradeAnswers(answers);
  const passed = score >= PASS_SCORE;
  const attempt = {
    id: randomUUID(),
    code: record.code,
    course: "courier",
    name: record.name,
    email: record.email,
    answers: key.map((k) => k.selected || null),
    score,
    total: TOTAL_QUESTIONS,
    passed,
    certificateNumber: null,
    timestamp: new Date().toISOString(),
  };

  if (passed) {
    attempt.certificateNumber = await nextCertificateNumber();
    const certificates = await readCollection("certificates");
    certificates.push({
      number: attempt.certificateNumber,
      name: record.name,
      email: record.email,
      code: record.code,
      course: "courier",
      score,
      total: TOTAL_QUESTIONS,
      attemptId: attempt.id,
      issuedAt: attempt.timestamp,
    });
    await writeCollection("certificates", certificates);
    record.status = "completed";
    record.certificateNumber = attempt.certificateNumber;
    record.passedAttemptId = attempt.id;
    await writeCollection("codes", codes);
  }

  const attempts = await readCollection("attempts");
  attempts.push(attempt);
  await writeCollection("attempts", attempts);

  await logEvents([
    { type: "attempt_submitted", code: record.code, score, total: TOTAL_QUESTIONS, passed },
    passed ? { type: "answer_key_shown", code: record.code } : null,
    passed ? { type: "course_passed", code: record.code, unlocks: ["guide", "certificate", "answerKey"] } : null,
    passed
      ? { type: "certificate_issued", code: record.code, certificateNumber: attempt.certificateNumber }
      : null,
    passed ? { type: "certificate_shown", code: record.code, via: "results" } : null,
  ]);

  return json({
    ok: true,
    course: "courier",
    score,
    total: TOTAL_QUESTIONS,
    passScore: PASS_SCORE,
    passed,
    attemptsUsed: attempts.filter((a) => a.code === record.code).length,
    attemptsAllowed: allowed,
    attemptsRemaining: Math.max(0, allowed - attempts.filter((a) => a.code === record.code).length),
    answerKeyReleased: passed,
    studyGuidance: passed
      ? null
      : "Answers are released only when you pass. Please review all eight modules in your Training Manual and Student Workbook, then try again when you are ready.",
    certificate: passed
      ? {
          number: attempt.certificateNumber,
          name: record.name,
          date: attempt.timestamp.slice(0, 10),
          score,
          total: TOTAL_QUESTIONS,
        }
      : null,
    // The key exists in this response ONLY on a pass.
    key: passed ? key : null,
  });
}

// Per-course exam specs for the banked courses. The grade function
// receives the record as a fourth argument — PSA/CTS ignore it; EVS
// grades against the student's language track (Dec 29, 2026).
const BANKED_SPEC = {
  psa: { grade: (code, n, a) => psaGrade(code, n, a), total: PSA_TOTAL, pass: PSA_PASS, minutes: PSA_TIME_LIMIT_MINUTES, unlocks: ["certificate"] },
  cts: { grade: (code, n, a) => ctsGrade(code, n, a), total: CTS_TOTAL, pass: CTS_PASS, minutes: CTS_TIME_LIMIT_MINUTES, unlocks: ["certificate", "guide"] },
  evs: { grade: (code, n, a, record) => evsGrade(code, n, a, trackOf(record)), total: EVS_TOTAL, pass: EVS_PASS, minutes: EVS_TIME_LIMIT_MINUTES, unlocks: ["certificate"] },
};

async function submitBanked({ body, record, codes, course }) {
  const spec = BANKED_SPEC[course.id];
  const GRADE = spec.grade;
  const TOTAL = spec.total;
  const PASS = spec.pass;
  const LIMIT_MINUTES = spec.minutes;
  const answers = body.answers;
  if (typeof answers !== "object" || Array.isArray(answers)) {
    return json({ error: "Name, email, access code and answers are all required." }, 400);
  }
  const priorAttempts = (await readCollection("attempts")).filter((a) => a.code === record.code);
  const allowed = attemptsAllowed(record);
  if (priorAttempts.length >= allowed) {
    return json(
      {
        error:
          "Your enrollment included 3 attempts at the final examination, and you have used them all. Each additional attempt is a $15.00 retake fee — call 1-800-641-0027 to arrange your retake.",
        retakeRequired: true,
        attemptsUsed: priorAttempts.length,
        attemptsAllowed: allowed,
      },
      403,
    );
  }
  const attemptNumber = priorAttempts.length + 1;

  // Timer enforcement against the session start-exam recorded.
  const sessions = await readCollection("examSessions");
  const session = sessions.find((s) => s.code === record.code && s.attemptNumber === attemptNumber);
  if (!session) {
    return json(
      { error: "We could not find a live examination session for this attempt. Return to the start page and begin the examination again." },
      403,
    );
  }
  const elapsedMs = Date.now() - Date.parse(session.startedAt);
  const limitMs = (LIMIT_MINUTES + PSA_GRACE_MINUTES) * 60 * 1000;
  if (!(elapsedMs >= 0) || elapsedMs > limitMs) {
    await writeCollection("examSessions", sessions.filter((s) => s !== session));
    await logEvent({ type: "exam_time_expired", code: record.code, attemptNumber, course: course.id });
    return json(
      {
        error:
          "The 90-minute time limit for this examination has passed, so this attempt was not recorded and your included attempts are unchanged. When you are ready, start the examination again from the beginning.",
        timeExpired: true,
      },
      403,
    );
  }

  const { score, weakestModules } = GRADE(record.code, attemptNumber, answers, record);
  const passed = score >= PASS;
  const attempt = {
    id: randomUUID(),
    code: record.code,
    course: course.id,
    name: record.name,
    email: record.email,
    answers,
    score,
    total: TOTAL,
    passed,
    certificateNumber: null,
    timestamp: new Date().toISOString(),
  };

  if (passed) {
    attempt.certificateNumber = await nextCertificateNumber(course.id);
    const certificates = await readCollection("certificates");
    certificates.push({
      number: attempt.certificateNumber,
      name: record.name,
      email: record.email,
      code: record.code,
      course: course.id,
      score,
      total: TOTAL,
      attemptId: attempt.id,
      issuedAt: attempt.timestamp,
    });
    await writeCollection("certificates", certificates);
    record.status = "completed";
    record.certificateNumber = attempt.certificateNumber;
    record.passedAttemptId = attempt.id;
    await writeCollection("codes", codes);
  }

  const attempts = await readCollection("attempts");
  attempts.push(attempt);
  await writeCollection("attempts", attempts);
  await writeCollection("examSessions", sessions.filter((s) => s !== session));

  await logEvents([
    { type: "attempt_submitted", code: record.code, course: course.id, score, total: TOTAL, passed },
    passed ? { type: "course_passed", code: record.code, course: course.id, unlocks: spec.unlocks } : null,
    passed
      ? { type: "certificate_issued", code: record.code, certificateNumber: attempt.certificateNumber }
      : null,
    passed ? { type: "certificate_shown", code: record.code, via: "results" } : null,
  ]);

  const usedNow = attempts.filter((a) => a.code === record.code).length;
  const weakNames = weakestModules.map((m) => `Module ${m.module} — ${m.moduleName}`);
  return json({
    ok: true,
    course: course.id,
    score,
    total: TOTAL,
    passScore: PASS,
    passed,
    attemptsUsed: usedNow,
    attemptsAllowed: allowed,
    attemptsRemaining: Math.max(0, allowed - usedNow),
    // The PSA answer key is never released, on a pass or a fail.
    answerKeyReleased: false,
    key: null,
    weakestModules: passed ? [] : weakestModules,
    track: course.id === "evs" ? trackOf(record) : null,
    studyGuidance: passed
      ? null
      : course.id === "evs" && trackOf(record) === "es"
        ? "Las respuestas del examen no se entregan. " +
          (weakNames.length
            ? `Las áreas que más debe repasar de este intento fueron: ${weakNames.join("; ")}. `
            : "") +
          "Vuelva a estudiar esos módulos en su Manual de Capacitación y trabaje las secciones correspondientes de su Libro de Ejercicios antes de intentarlo de nuevo. La nota para aprobar es 80% — el mismo estándar que se le exigirá en el trabajo."
        : "Examination answers are not released. " +
          (weakNames.length
            ? `The areas that need the most work on this attempt were: ${weakNames.join("; ")}. `
            : "") +
          "Restudy those modules in your Training Manual and work the matching sections of your Student Workbook before trying again. The passing standard is 80% — the same standard you will be held to on the floor.",
    certificate: passed
      ? {
          number: attempt.certificateNumber,
          name: record.name,
          date: attempt.timestamp.slice(0, 10),
          score,
          total: TOTAL,
        }
      : null,
  });
}
