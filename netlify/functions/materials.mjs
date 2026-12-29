// POST /api/materials  { name, email, code }
// The "Already enrolled? Get your course materials" door (Dec 20,
// 2026). Before this, download links existed only on the page a
// student landed on right after paying — close that tab and there
// was no way back to the Manual and Workbook. Now any enrolled
// student can come back any time, prove who they are with the same
// name + email + access code the exam requires, and re-download
// everything released to them: Manual + Workbook always, the
// Business Guide and their certificate once they have passed at
// 80%+. Nothing about the gating changes — this endpoint only hands
// back the same gated /api/download links, built from the name and
// email ON RECORD so a forgivingly-matched name still downloads
// cleanly.

import { readCollection, writeCollection } from "./_lib/store.mjs";
import { findMatchingCode, CODE_ERROR_MESSAGE, attemptsAllowed, json, readJsonBody } from "./_lib/util.mjs";
import { courseIdOf, courseOf, trackOf, hasTrackSelected } from "./_lib/courses.mjs";
import { evsTrackAvailable } from "./_lib/exam.mjs";
import { logEvents } from "./_lib/events.mjs";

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
    // Owner's log only (and only when the code itself exists); the
    // student still gets the one generic message.
    if (record) await logEvents([{ type: "materials_failed", code: record.code, reason }]);
    return json({ error: CODE_ERROR_MESSAGE }, 403);
  }

  // EVS first-sign-in track selection (Dec 29, 2026): the materials
  // door is where most returning students land first, so a track
  // choice offered here is persisted on the record exactly as at
  // enrollment. A track whose question bank is not installed yet
  // cannot be selected — the choice is refused, never swapped.
  if (courseIdOf(record) === "evs" && !hasTrackSelected(record) && body.track) {
    const t = String(body.track).trim().toLowerCase();
    if (t === "en" || t === "es") {
      if (!evsTrackAvailable(t)) {
        return json(
          { error: "The Spanish track is not available yet — please call 1-800-641-0027. / La versión en español aún no está disponible — llame al 1-800-641-0027." },
          400,
        );
      }
      record.track = t;
      await writeCollection("codes", codes);
    }
  }

  const [attempts, certificates] = await Promise.all([
    readCollection("attempts"),
    readCollection("certificates"),
  ]);
  const mine = attempts.filter((a) => a.code === record.code);
  const cert = certificates.find((c) => c.code === record.code) || null;
  const passing = mine.find((a) => a.passed) || null;
  const passed = Boolean(record.certificateNumber || cert || passing);
  const allowed = attemptsAllowed(record);

  await logEvents([
    { type: "materials_accessed", code: record.code },
    passed ? { type: "certificate_shown", code: record.code, via: "materials" } : null,
  ]);

  const course = courseOf(record);
  const q = `code=${encodeURIComponent(record.code)}&email=${encodeURIComponent(record.email)}&name=${encodeURIComponent(record.name)}`;
  return json({
    ok: true,
    course: course.id,
    courseTitle: course.id === "evs" && trackOf(record) === "es" ? course.titleEs : course.title,
    track: course.id === "evs" ? trackOf(record) : null,
    trackSelected: course.id === "evs" ? hasTrackSelected(record) : true,
    program: record.program || null,
    student: { name: record.name, email: record.email, code: record.code },
    passed,
    attemptsUsed: mine.length,
    attemptsAllowed: allowed,
    attemptsRemaining: Math.max(0, allowed - mine.length),
    downloads: {
      manual: `/api/download?file=manual&${q}`,
      workbook: `/api/download?file=workbook&${q}`,
      // The Business Guide is a completion release for the courier
      // course and for CTS (its Business Start-Up Guide); the PSA
      // course has none (its release is the certificate).
      guide: (course.id === "courier" || course.id === "cts") && passed ? `/api/download?file=guide&${q}` : null,
    },
    certificate: passed
      ? {
          number: record.certificateNumber || (cert && cert.number) || (passing && passing.certificateNumber),
          name: record.name,
          date: ((cert && cert.issuedAt) || (passing && passing.timestamp) || new Date().toISOString()).slice(0, 10),
          score: (cert && cert.score) ?? (passing && passing.score),
          total: (cert && cert.total) ?? (passing && passing.total) ?? course.totalQuestions,
        }
      : null,
  });
};
