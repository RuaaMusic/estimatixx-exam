// Exam data access. The full question set INCLUDING the answer key lives
// only in this server-side module (bundled with the functions, never
// published to the static site). The browser receives questions without
// answers at exam start, and the key only after a graded submission.

import questions from "./exam_questions.json" with { type: "json" };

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
