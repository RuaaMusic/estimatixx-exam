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

const FILES = {
  manual: { path: new URL("../../assets/manual.pdf", import.meta.url), name: "Estimatixx_Medical_Courier_Training_Manual.pdf" },
  workbook: { path: new URL("../../assets/workbook.pdf", import.meta.url), name: "Estimatixx_Medical_Courier_Training_Workbook.pdf" },
  guide: { path: new URL("../../assets/guide.pdf", import.meta.url), name: "Estimatixx_Independent_Courier_Business_Guide.pdf", requiresPass: true },
};

export default async (req) => {
  const url = new URL(req.url);
  const file = FILES[url.searchParams.get("file") || ""];
  if (!file) return new Response("Unknown file.", { status: 400 });
  const codes = await readCollection("codes");
  const { record, error } = findMatchingCode(codes, {
    code: url.searchParams.get("code"),
    name: url.searchParams.get("name"),
    email: url.searchParams.get("email"),
  });
  if (error) return new Response(CODE_ERROR_MESSAGE, { status: 403 });
  if (file.requiresPass && !(record && record.certificateNumber)) {
    return new Response(
      "The Business Guide unlocks when you complete the course — pass the final examination at 80% or higher and it is yours from your results page. Questions? Call 1-800-641-0027.",
      { status: 403 }
    );
  }
  const data = await readFile(file.path);
  return new Response(data, {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${file.name}"`,
    },
  });
};
