// Exam data access. The full question set INCLUDING the answer key lives
// only in this server-side module (bundled with the functions, never
// published to the static site). The browser receives questions without
// answers at exam start, and the key only after a PASSING (80%+) submit.

import questions from "./exam_questions.json" with { type: "json" };
import psaQuestions from "./psa_questions.json" with { type: "json" };
import ctsQuestions from "./cts_questions.json" with { type: "json" };
import evsQuestionsEn from "./evs_questions.json" with { type: "json" };
import evsQuestionsEs from "./evs_questions_es.json" with { type: "json" };

export const TOTAL_QUESTIONS = questions.length;
export const PASS_SCORE = Math.ceil(TOTAL_QUESTIONS * 0.8); // 20 of 25

export function publicQuestions() {
  return questions.map((q, i) => ({
    index: i,
    question: q.question,
    options: q.options,
  }));
}

// Grade an array of selected letters ("A".."D"), one per question.
// Returns the score plus the full key with the student's result per item.
export function gradeAnswers(answers) {
  const key = questions.map((q, i) => {
    const selected = String((answers || [])[i] || "").trim().toUpperCase();
    return {
      index: i,
      question: q.question,
      options: q.options,
      selected,
      correctLetter: q.correct_letter,
      correctText: q.correct_text,
      explanation: q.explanation,
      correct: selected === q.correct_letter,
    };
  });
  const score = key.filter((k) => k.correct).length;
  return { score, key };
}

// ---------------------------------------------------------------------
// Patient Safety Associate examination (Dec 26, 2026).
//
// 100-question bank (psa_questions.json, generated from the course's
// exam_questions.py with build_exam.py's own final-form selection):
// attempt 1 serves the designated 50-question FINAL form; every
// retake serves the 50 ALTERNATES, so a repeating student never faces
// the identical examination twice.
//
// Question order AND option order are randomized per student per
// attempt. The shuffle is seeded deterministically from the access
// code + attempt number, so submit-exam recomputes the exact served
// form server-side — no session state to tamper with, and the answer
// key never leaves the server. The PSA key is NEVER released to
// students (pass or fail): a pass releases the certificate only, and
// a fail returns the score plus the weakest modules to restudy.

export const PSA_TOTAL = 50;
export const PSA_PASS = 40; // 80%
export const PSA_TIME_LIMIT_MINUTES = 90;

function seedFrom(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(arr, rand) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// The served form for this code + attempt, WITH the post-shuffle
// correct letters — server-side only. Generalized (Dec 28, 2026) so
// every banked course (PSA, CTS) shares one implementation.
export function bankedServedExam(bank, tag, code, attemptNumber) {
  const formName = attemptNumber <= 1 ? "final" : "alternate";
  const pool = bank.filter((q) => q.form === formName);
  const rand = mulberry32(seedFrom(`${code}|${tag}|${attemptNumber}`));
  return shuffled(pool, rand).map((q) => {
    const opts = shuffled(
      q.options.map((text, i) => ({ text, origIndex: i })),
      rand,
    );
    const correctPos = opts.findIndex(
      (o) => o.origIndex === "ABCD".indexOf(q.correct_letter),
    );
    return {
      id: q.id,
      module: q.module,
      moduleName: q.moduleName,
      question: q.question,
      options: opts.map((o) => o.text),
      correctLetter: "ABCD"[correctPos],
    };
  });
}

export function bankedPublicQuestions(bank, tag, code, attemptNumber) {
  return bankedServedExam(bank, tag, code, attemptNumber).map((q, i) => ({
    index: i,
    id: q.id,
    question: q.question,
    options: q.options,
  }));
}

export function psaServedExam(code, attemptNumber) {
  return bankedServedExam(psaQuestions, "psa", code, attemptNumber);
}

// What the browser receives: questions and shuffled options, no key.
export function psaPublicQuestions(code, attemptNumber) {
  return bankedPublicQuestions(psaQuestions, "psa", code, attemptNumber);
}

// Grade { questionId: "A".."D" } against the recomputed served form.
// Returns the score and per-module tallies — the raw material for the
// fail response's weakest-module direction. No key material is in the
// return value beyond the aggregate score.
export function bankedGrade(bank, tag, code, attemptNumber, answersById) {
  const served = bankedServedExam(bank, tag, code, attemptNumber);
  let score = 0;
  const perModule = new Map();
  for (const q of served) {
    const selected = String((answersById || {})[q.id] || "").trim().toUpperCase();
    const correct = selected === q.correctLetter;
    if (correct) score++;
    const m = perModule.get(q.module) || {
      module: q.module,
      moduleName: q.moduleName,
      total: 0,
      correct: 0,
    };
    m.total++;
    if (correct) m.correct++;
    perModule.set(q.module, m);
  }
  const modules = [...perModule.values()].map((m) => ({
    ...m,
    accuracy: m.total ? m.correct / m.total : 0,
  }));
  const weakestModules = modules
    .filter((m) => m.accuracy < 1)
    .sort((a, b) => a.accuracy - b.accuracy || b.total - a.total)
    .slice(0, 3)
    .map(({ module, moduleName }) => ({ module, moduleName }));
  return { score, total: served.length, weakestModules };
}

export function psaGrade(code, attemptNumber, answersById) {
  return bankedGrade(psaQuestions, "psa", code, attemptNumber, answersById);
}

// ---------------------------------------------------------------------
// Contents Specialist examination (Dec 28, 2026). Same banked-course
// pattern as PSA: a 100-question bank (cts_questions.json) split into
// a 50-question FINAL form (attempt 1) and a 50-question ALTERNATE
// form (retakes), each form balanced 28 scenario / 22 recall. Timed
// at 90 minutes; the key is NEVER released — a pass releases the
// certificate and the Business Start-Up Guide unlock.

export const CTS_TOTAL = 50;
export const CTS_PASS = 40; // 80%
export const CTS_TIME_LIMIT_MINUTES = 90;

export function ctsServedExam(code, attemptNumber) {
  return bankedServedExam(ctsQuestions, "cts", code, attemptNumber);
}

export function ctsPublicQuestions(code, attemptNumber) {
  return bankedPublicQuestions(ctsQuestions, "cts", code, attemptNumber);
}

export function ctsGrade(code, attemptNumber, answersById) {
  return bankedGrade(ctsQuestions, "cts", code, attemptNumber, answersById);
}

// ---------------------------------------------------------------------
// Hospital Environmental Services examination (Dec 29, 2026). Same
// banked-course pattern as PSA/CTS — a 100-question bank split into
// a 50-question FINAL form (attempt 1) and a 50-question ALTERNATE
// form (retakes), timed at 90 minutes, key never released — in TWO
// language tracks. The English bank (evs_questions.json) is built
// from the course's 03_EVS_Exam_Bank.md + facilitator key. The
// Spanish bank (evs_questions_es.json) drops in as a second JSON in
// the identical schema when the translation is approved — no code
// change needed. Until then the file is an empty array and the
// Spanish track is NOT enrollable: EVS_ES_AVAILABLE is the single
// flag the config endpoint, the enroll path and the course page all
// read, so the track shows as "coming soon" instead of breaking.

export const EVS_TOTAL = 50;
export const EVS_PASS = 40; // 80%
export const EVS_TIME_LIMIT_MINUTES = 90;

export const EVS_BANKS = { en: evsQuestionsEn, es: evsQuestionsEs };
export const EVS_ES_AVAILABLE = Array.isArray(evsQuestionsEs) && evsQuestionsEs.length > 0;

export function evsBankFor(track) {
  return EVS_BANKS[track] || EVS_BANKS.en;
}

export function evsTrackAvailable(track) {
  const bank = EVS_BANKS[track];
  return Array.isArray(bank) && bank.length > 0;
}

export function evsServedExam(code, attemptNumber, track = "en") {
  return bankedServedExam(evsBankFor(track), `evs-${track}`, code, attemptNumber);
}

export function evsPublicQuestions(code, attemptNumber, track = "en") {
  return bankedPublicQuestions(evsBankFor(track), `evs-${track}`, code, attemptNumber);
}

export function evsGrade(code, attemptNumber, answersById, track = "en") {
  return bankedGrade(evsBankFor(track), `evs-${track}`, code, attemptNumber, answersById);
}
