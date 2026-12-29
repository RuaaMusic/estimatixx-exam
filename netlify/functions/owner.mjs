// Owner view API — password-gated, never public.
// POST /api/owner { action: "login", password }            -> { token }
// POST /api/owner { action: "issue-code", name, email }     (x-owner-token header)
// POST /api/owner { action: "dashboard" }                   (x-owner-token header)
// The dashboard returns every code with status, every attempt, and
// every certificate issued — the school's permanent records — plus
// "students": the owner visibility window (Dec 20, 2026), one
// plain-language picture per student showing their stage, which
// documents have been released to them, when each unlocked and when
// they actually downloaded/saw it, their scores, and their recent
// activity. See _lib/student-view.mjs.

import { readCollection, writeCollection } from "./_lib/store.mjs";
import {
  checkOwnerPassword,
  isOwnerRequest,
  ownerToken,
  generateCode,
  normalizeEmail,
  normalizeName,
  json,
  readJsonBody,
} from "./_lib/util.mjs";
import { logEvent } from "./_lib/events.mjs";
import { buildStudentView } from "./_lib/student-view.mjs";
import { COURSES } from "./_lib/courses.mjs";
import { evsTrackAvailable } from "./_lib/exam.mjs";
import { resolveReferralAny, loadAffiliateRegistry, AFFILIATES } from "./_lib/affiliates.mjs";

export default async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const body = await readJsonBody(req);

  if (body.action === "login") {
    if (!process.env.OWNER_PASSWORD) {
      return json({ error: "Owner access is not configured (OWNER_PASSWORD is not set)." }, 503);
    }
    if (!checkOwnerPassword(body.password)) {
      return json({ error: "Incorrect password." }, 401);
    }
    return json({ ok: true, token: ownerToken() });
  }

  if (!isOwnerRequest(req)) return json({ error: "Owner sign-in required." }, 401);

  if (body.action === "issue-code") {
    const name = normalizeName(body.name);
    const email = normalizeEmail(body.email);
    if (!name || !email || !email.includes("@")) {
      return json({ error: "A student name and a valid email are required." }, 400);
    }
    // Course choice (Dec 26, 2026): "psa" issues a Patient Safety
    // Associate code (PSA- prefix); anything else is the courier
    // course, exactly as before.
    const course = COURSES[body.course] || COURSES.courier;
    // Optional affiliate/referral code (Dec 26, 2026): a phone
    // enrollment can carry the flag too. Unknown or self-referral
    // codes are ignored — issuing the student's code never waits on
    // the affiliate program.
    const { affiliateCode } = await resolveReferralAny(body.affiliateCode, { name, email });
    const codes = await readCollection("codes");
    let code = generateCode(course.codePrefix);
    while (codes.some((c) => c.code === code)) code = generateCode(course.codePrefix);
    // EVS language track (Dec 29, 2026): a phone enrollment can set
    // the student's track up front. A track whose question bank is
    // not installed yet (Spanish, until its bank lands) is left
    // unset — the student chooses at first sign-in once it exists.
    const evsTrack =
      course.id === "evs" && (body.track === "en" || body.track === "es") && evsTrackAvailable(body.track)
        ? body.track
        : null;
    const record = {
      code,
      course: course.id,
      name,
      email,
      status: "active",
      source: body.source === "stripe" ? "stripe" : "owner",
      retakeCredits: 0,
      createdAt: new Date().toISOString(),
      certificateNumber: null,
      passedAttemptId: null,
      ...(course.id === "evs" ? { track: evsTrack } : {}),
      ...(affiliateCode ? { affiliateCode } : {}),
    };
    codes.push(record);
    await writeCollection("codes", codes);
    await logEvent({ type: "code_issued", code: record.code, source: record.source, course: course.id });
    if (affiliateCode) {
      await logEvent({ type: "referral_attached", code: record.code, affiliateCode });
    }
    return json({ ok: true, record });
  }

  if (body.action === "grant-retake") {
    // Owner manually grants one paid retake attempt (e.g. a retake fee
    // paid by phone). Adds exactly ONE attempt credit to the code.
    const codes = await readCollection("codes");
    const record = codes.find((c) => c.code === String(body.code || "").trim().toUpperCase());
    if (!record) return json({ error: "No such access code." }, 404);
    if (record.status === "completed") {
      return json({ error: "That code is already completed with a passing score." }, 400);
    }
    record.retakeCredits = (record.retakeCredits || 0) + 1;
    await writeCollection("codes", codes);
    await logEvent({ type: "retake_granted", code: record.code });
    const used = (await readCollection("attempts")).filter((a) => a.code === record.code).length;
    return json({
      ok: true,
      record,
      attemptsUsed: used,
      attemptsAllowed: 3 + record.retakeCredits,
    });
  }

  if (body.action === "dashboard") {
    const [codes, attempts, certificates, enrollments, events] = await Promise.all([
      readCollection("codes"),
      readCollection("attempts"),
      readCollection("certificates"),
      readCollection("enrollments"),
      readCollection("events"),
    ]);
    const withCounts = codes.map((c) => {
      const used = attempts.filter((a) => a.code === c.code).length;
      return {
        ...c,
        retakeCredits: c.retakeCredits || 0,
        attemptsUsed: used,
        attemptsAllowed: 3 + (c.retakeCredits || 0),
        attemptsRemaining: Math.max(0, 3 + (c.retakeCredits || 0) - used),
      };
    });
    // Newest enrollment first, so the student who just called is
    // easy to spot; the page can also search and filter.
    const students = codes
      .slice()
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
      .map((c) => buildStudentView(c, { attempts, certificates, enrollments, events }));
    // The affiliate register (Dec 26, 2026): owner-issued codes and
    // website registrations in one list, in the same shape, each with
    // the number of sales flagged to it so far — the window's mirror
    // of the paper Affiliate Register.
    const ownerIssued = new Set(AFFILIATES.map((a) => a.code));
    const affiliates = (await loadAffiliateRegistry()).map((a) => ({
      code: a.code,
      name: a.name,
      email: a.email,
      status: a.status,
      issuedAt: a.issuedAt || null,
      source: a.source || (ownerIssued.has(a.code) ? "Owner issued" : null),
      flaggedSales: codes.filter((c) => c.affiliateCode === a.code).length,
    }));
    return json({ ok: true, codes: withCounts, attempts, certificates, enrollments, students, affiliates });
  }

  return json({ error: "Unknown action." }, 400);
};
