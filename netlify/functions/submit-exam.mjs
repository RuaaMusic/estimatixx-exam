// POST /api/submit-exam  { name, email, code, answers: ["A","C",...] }
// Grades server-side, locks the attempt into the permanent records, and
// returns the score plus the full answer key (with citations, misses
// marked). At 80%+ a sequential certificate number is issued and the
// code is marked completed; below 80% there is no certificate. Attempt
// cap: a code includes 3 attempts plus one per paid retake credit —
// submissions beyond the allowance are refused (see start-exam).

import { randomUUID } from "node:crypto";
import { readCollection, writeCollection, nextCertificateNumber } from "./_lib/store.mjs";
import { findMatchingCode, CODE_ERROR_MESSAGE, attemptsAllowed, json, readJsonBody } from "./_lib/util.mjs";
import { gradeAnswers, TOTAL_QUESTIONS, PASS_SCORE } from "./_lib/exam.mjs";
import { logEvents } from "./_lib/events.mjs";

export default async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const { name, email, code, answers } = await readJsonBody(req);
  if (!name || !email || !code || !Array.isArray(answers)) {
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
    { type: "answer_key_shown", code: record.code },
    passed ? { type: "course_passed", code: record.code, unlocks: ["guide", "certificate"] } : null,
    passed
      ? { type: "certificate_issued", code: record.code, certificateNumber: attempt.certificateNumber }
      : null,
    passed ? { type: "certificate_shown", code: record.code, via: "results" } : null,
  ]);

  return json({
    ok: true,
    score,
    total: TOTAL_QUESTIONS,
    passScore: PASS_SCORE,
    passed,
    attemptsUsed: attempts.filter((a) => a.code === record.code).length,
    attemptsAllowed: allowed,
    certificate: passed
      ? {
          number: attempt.certificateNumber,
          name: record.name,
          date: attempt.timestamp.slice(0, 10),
          score,
          total: TOTAL_QUESTIONS,
        }
      : null,
    key,
  });
};
