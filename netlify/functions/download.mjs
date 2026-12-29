// GET /api/download?file=manual|workbook|guide&code=...&email=...&name=...
// Serves the course PDFs (bundled in /assets, NOT in the published
// static folder) only to a student presenting a matching access code.
// The Business Guide is a completion release (Robbie's direction,
// Dec 14, 2026): it additionally requires a PASSING record — the code
// must carry a certificate number — so it unlocks only once the
// student has completed the course.

import { readFile } from "node:fs/promises";
import { readCollection } from "./_lib/store.mjs";
import { findMatchingCode, CODE_ERROR_MESSAGE } from "./_lib/util.mjs";
import { courseIdOf, trackOf } from "./_lib/courses.mjs";
import { logEvent } from "./_lib/events.mjs";

// Documents are per course (Dec 26, 2026): a code only ever reaches
// its own course's files. The PSA course has no Business Guide — its
// completion release is the certificate, issued by the exam itself.
// The INSTRUCTOR_ONLY exam bank, answer key and facilitator workbook
// are not in this map, not in /assets, and are never served.
const FILES = {
  courier: {
    manual: { path: new URL("../../assets/manual.pdf", import.meta.url), name: "Estimatixx_Medical_Courier_Training_Manual.pdf" },
    workbook: { path: new URL("../../assets/workbook.pdf", import.meta.url), name: "Estimatixx_Medical_Courier_Training_Workbook.pdf" },
    guide: { path: new URL("../../assets/guide.pdf", import.meta.url), name: "Estimatixx_Independent_Courier_Business_Guide.pdf", requiresPass: true },
  },
  psa: {
    manual: { path: new URL("../../assets/psa-manual.pdf", import.meta.url), name: "Estimatixx_Patient_Safety_Associate_Training_Manual.pdf" },
    workbook: { path: new URL("../../assets/psa-workbook.pdf", import.meta.url), name: "Estimatixx_Patient_Safety_Associate_Student_Workbook.pdf" },
  },
  cts: {
    manual: { path: new URL("../../assets/cts-manual.pdf", import.meta.url), name: "Estimatixx_Contents_Specialist_Training_Manual.pdf" },
    workbook: { path: new URL("../../assets/cts-workbook.pdf", import.meta.url), name: "Estimatixx_Contents_Specialist_Student_Workbook.pdf" },
    guide: { path: new URL("../../assets/cts-guide.pdf", import.meta.url), name: "Estimatixx_Contents_Specialist_Business_Start-Up_Guide.pdf", requiresPass: true },
  },
  // Hospital Environmental Services (Dec 29, 2026): documents are
  // per language track — a student only ever receives their own
  // track's manual and workbook. There is no guide for EVS; the
  // completion release is the certificate, issued by the exam.
  evs: {
    byTrack: {
      en: {
        manual: { path: new URL("../../assets/evs-manual-en.pdf", import.meta.url), name: "Estimatixx_Hospital_Environmental_Services_Training_Manual.pdf" },
        workbook: { path: new URL("../../assets/evs-workbook-en.pdf", import.meta.url), name: "Estimatixx_Hospital_Environmental_Services_Student_Workbook.pdf" },
      },
      es: {
        manual: { path: new URL("../../assets/evs-manual-es.pdf", import.meta.url), name: "Estimatixx_Servicios_Ambientales_Hospitalarios_Manual_de_Capacitacion.pdf" },
        workbook: { path: new URL("../../assets/evs-workbook-es.pdf", import.meta.url), name: "Estimatixx_Servicios_Ambientales_Hospitalarios_Libro_de_Ejercicios.pdf" },
      },
    },
  },
};

export default async (req) => {
  const url = new URL(req.url);
  const doc = url.searchParams.get("file") || "";
  const codes = await readCollection("codes");
  const { record, error, reason } = findMatchingCode(codes, {
    code: url.searchParams.get("code"),
    name: url.searchParams.get("name"),
    email: url.searchParams.get("email"),
  });
  if (error) {
    // Owner's log only, and only when the code itself exists.
    if (record) await logEvent({ type: "download_failed", code: record.code, doc, reason });
    return new Response(CODE_ERROR_MESSAGE, { status: 403 });
  }
  const entry = FILES[courseIdOf(record)] || {};
  const file = entry.byTrack
    ? (entry.byTrack[trackOf(record)] || {})[doc]
    : entry[doc];
  if (!file) return new Response("That document is not part of this course.", { status: 400 });
  if (file.requiresPass && !(record && record.certificateNumber)) {
    await logEvent({ type: "download_failed", code: record.code, doc, reason: "not_unlocked_yet" });
    return new Response(
      "The Business Guide unlocks when you complete the course — pass the final examination at 80% or higher and it is yours from your results page. Questions? Call 1-800-641-0027.",
      { status: 403 }
    );
  }
  const data = await readFile(file.path);
  await logEvent({ type: "download_succeeded", code: record.code, doc });
  return new Response(data, {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${file.name}"`,
    },
  });
};
