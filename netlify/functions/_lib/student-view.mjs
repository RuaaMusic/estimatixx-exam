// Per-student owner view (Dec 20, 2026): turns the raw records
// (codes, attempts, certificates, enrollments, events) into one
// plain-language picture per student — where they are, which
// documents have been released to them, when each unlocked, and
// when they actually downloaded / saw it.
//
// Honesty about old records: students enrolled before activity
// tracking existed have no events. Their stage is inferred from the
// code / attempts / certificate records that DO exist, and their
// download history is reported as unknown ("before tracking"),
// never as a false zero. Once tracking is live, new activity for
// those same students is recorded and shown as "since tracking
// started".
//
// Gating shown here mirrors the app exactly and changes nothing:
//  - Manual (Student Edition) + Workbook: released at enrollment.
//  - Answer Key: only on an 80%+ pass (never on a fail).
//  - Business Guide + Certificate: only on an 80%+ pass.

import { attemptsAllowed } from "./util.mjs";
import { courseIdOf, COURSES } from "./courses.mjs";

export const DOCUMENTS = [
  { key: "manual", label: "Training Manual (Student Edition)", kind: "download" },
  { key: "workbook", label: "Student Workbook", kind: "download" },
  { key: "guide", label: "Business Guide", kind: "download" },
  { key: "certificate", label: "Certificate of Completion", kind: "shown" },
  { key: "answerKey", label: "Answer Key", kind: "shown" },
];

// Patient Safety Associate (Dec 26, 2026): no Business Guide and no
// answer key exists for that course — its documents are the manual,
// the workbook and the certificate.
export const PSA_DOCUMENTS = [
  { key: "manual", label: "Training Manual", kind: "download" },
  { key: "workbook", label: "Student Workbook", kind: "download" },
  { key: "certificate", label: "Certificate of Completion", kind: "shown" },
];

// Contents Specialist (Dec 28, 2026): manual + workbook at enrollment;
// the Business Start-Up Guide and the certificate unlock on a pass.
// Like PSA, its answer key is never released.
export const CTS_DOCUMENTS = [
  { key: "manual", label: "Training Manual", kind: "download" },
  { key: "workbook", label: "Student Workbook", kind: "download" },
  { key: "guide", label: "Business Start-Up Guide", kind: "download" },
  { key: "certificate", label: "Certificate of Completion", kind: "shown" },
];

// Hospital Environmental Services (Dec 29, 2026): like PSA, the
// document set is the manual, the workbook and the certificate —
// there is no guide and the answer key is never released. (The
// manual/workbook served are the student's language track's files.)
export const EVS_DOCUMENTS = [
  { key: "manual", label: "Training Manual", kind: "download" },
  { key: "workbook", label: "Student Workbook", kind: "download" },
  { key: "certificate", label: "Certificate of Completion", kind: "shown" },
];

export function documentsFor(courseId) {
  if (courseId === "psa") return PSA_DOCUMENTS;
  if (courseId === "cts") return CTS_DOCUMENTS;
  if (courseId === "evs") return EVS_DOCUMENTS;
  return DOCUMENTS;
}

const byTime = (a, b) => String(a.at || a.timestamp || "").localeCompare(String(b.at || b.timestamp || ""));

function downloadDoc({ released, unlockedAt, lockedNote, events, doc, historyKnown }) {
  const ok = events.filter((e) => e.type === "download_succeeded" && e.doc === doc).sort(byTime);
  const failed = events.filter((e) => e.type === "download_failed" && e.doc === doc);
  return {
    released,
    unlockedAt: released ? unlockedAt || null : null,
    lockedNote: released ? null : lockedNote,
    count: ok.length,
    firstAt: ok.length ? ok[0].at : null,
    lastAt: ok.length ? ok[ok.length - 1].at : null,
    failedCount: failed.length,
    // True when this student enrolled after tracking started, so a
    // zero really means "has not downloaded". False = earlier
    // history is unknown.
    historyKnown,
  };
}

export function buildStudentView(record, { attempts = [], certificates = [], enrollments = [], events = [] }) {
  const courseId = courseIdOf(record);
  const mine = attempts.filter((a) => a.code === record.code).sort(byTime);
  const cert =
    certificates.find((c) => c.code === record.code) ||
    (record.certificateNumber ? certificates.find((c) => c.number === record.certificateNumber) : null) ||
    null;
  const myEvents = events
    .filter((e) => e.code === record.code || (!e.code && e.email && e.email === record.email))
    .sort(byTime);
  const enrollment =
    enrollments.find((e) => e.code === record.code && e.kind !== "retake") ||
    (record.stripeSessionId ? enrollments.find((e) => e.stripeSessionId === record.stripeSessionId) : null) ||
    null;

  // Enrolled after tracking started? Then we have their code-issued
  // event and their whole download history is known.
  const historyKnown = myEvents.some((e) => e.type === "code_issued");

  const passing = mine.find((a) => a.passed) || null;
  const passed = Boolean(record.certificateNumber || cert || passing || record.status === "completed");
  const passedAt = (cert && cert.issuedAt) || (passing && passing.timestamp) || null;
  const enrolledAt = record.createdAt || (enrollment && enrollment.recordedAt) || null;
  const allowed = attemptsAllowed(record);
  const exhausted = !passed && mine.length > 0 && mine.length >= allowed;

  const docs = {
    manual: downloadDoc({ released: true, unlockedAt: enrolledAt, events: myEvents, doc: "manual", historyKnown }),
    workbook: downloadDoc({ released: true, unlockedAt: enrolledAt, events: myEvents, doc: "workbook", historyKnown }),
    guide: downloadDoc({
      released: passed,
      unlockedAt: passedAt,
      lockedNote: "Unlocks when they pass at 80% or higher",
      events: myEvents,
      doc: "guide",
      historyKnown,
    }),
    certificate: (() => {
      // The certificate is shown on the results page the moment they
      // pass, and again any time they come back through the
      // materials door — so a pass proves at least one showing,
      // even for pre-tracking students.
      const shown = myEvents.filter((e) => e.type === "certificate_shown").sort(byTime);
      const times = shown.map((e) => e.at);
      if (passed && passedAt && !times.length) times.push(passedAt);
      return {
        released: passed,
        unlockedAt: passed ? passedAt : null,
        lockedNote: passed ? null : "Unlocks when they pass at 80% or higher",
        count: times.length,
        firstAt: times.length ? times[0] : null,
        lastAt: times.length ? times[times.length - 1] : null,
        failedCount: 0,
        historyKnown: true,
        number: record.certificateNumber || (cert && cert.number) || null,
      };
    })(),
    answerKey: (() => {
      // Pass-only. Count actual showings from events; a pass with no
      // event (pre-tracking) still proves one showing at the pass.
      // Any pre-Dec-20 answer_key_shown event stays honestly counted.
      const shown = myEvents.filter((e) => e.type === "answer_key_shown").sort(byTime);
      const times = shown.map((e) => e.at);
      if (passed && passedAt && !times.length) times.push(passedAt);
      return {
        released: passed || times.length > 0,
        unlockedAt: passed ? passedAt : (times[0] || null),
        lockedNote: passed || times.length ? null : "Unlocks only when they pass at 80% or higher",
        count: times.length,
        firstAt: times.length ? times[0] : null,
        lastAt: times.length ? times[times.length - 1] : null,
        failedCount: 0,
        historyKnown: true,
      };
    })(),
  };

  const downloaded = docs.manual.count + docs.workbook.count + (docs.guide ? docs.guide.count : 0) > 0;
  const startedExam = myEvents.some((e) => e.type === "exam_started");

  let stage, stageLabel;
  if (passed) {
    stage = "passed";
    stageLabel = "Passed — course complete";
  } else if (exhausted) {
    stage = "exhausted";
    stageLabel = "Attempts used up — needs a $15 retake";
  } else if (mine.length > 0) {
    stage = "in_progress";
    stageLabel = `In progress — ${mine.length} attempt${mine.length === 1 ? "" : "s"} taken, not passed yet`;
  } else if (startedExam) {
    stage = "in_progress";
    stageLabel = "In progress — opened the exam, has not submitted yet";
  } else if (downloaded) {
    stage = "downloaded";
    stageLabel = "Downloaded materials — has not taken the exam yet";
  } else if (historyKnown) {
    stage = "enrolled";
    stageLabel = "Enrolled — has not downloaded anything yet";
  } else {
    stage = "enrolled";
    stageLabel = "Enrolled — download history unknown (enrolled before tracking)";
  }

  const sourceLabel =
    record.source === "stripe"
      ? "Enrolled and paid online (Stripe)"
      : record.source === "owner"
        ? "Code issued by owner (phone / by hand)"
        : record.source || "Not recorded";

  // Anything that smells like a student stuck at the door, surfaced
  // in plain words so a phone call can be answered at a glance.
  const flags = [];
  const failures = myEvents.filter((e) => /_failed$|_blocked$/.test(e.type));
  if (failures.length) {
    const last = failures[failures.length - 1];
    flags.push(
      `${failures.length} refused ${failures.length === 1 ? "try" : "tries"} on record — most recent: ${describeEvent(last)}`,
    );
  }
  if (!passed && historyKnown && !downloaded && !mine.length) {
    flags.push("Paid/enrolled but nothing downloaded yet — they may not have found their materials.");
  }
  if (!historyKnown && !passed && !mine.length && !downloaded) {
    flags.push("Enrolled before tracking and no exam attempt on record — we cannot see whether they ever downloaded. Safe move: re-send their instructions.");
  }

  return {
    code: record.code,
    course: courseId,
    // Language track (EVS only): "en" / "es" once the student has
    // chosen, null until then. Other courses report null.
    track: COURSES[courseId].tracks ? record.track || null : null,
    courseTitle: COURSES[courseId].title,
    // Three-letter course code (EMC / PSA) — the same code the
    // affiliate register's Sales Log uses, so the owner window's
    // "Referred by" flag names the course behind the commission.
    courseCode: COURSES[courseId].codePrefix,
    name: record.name,
    email: record.email,
    // Affiliate flag (Dec 26, 2026): the referral code this sale was
    // flagged with, or null. This flag is what the $10 commission is
    // tracked from in the affiliate register.
    affiliateCode: record.affiliateCode || null,
    status: record.status,
    stage,
    stageLabel,
    flags,
    enrolledAt,
    source: record.source || null,
    sourceLabel,
    amountTotal: enrollment && enrollment.amountTotal != null ? enrollment.amountTotal : null,
    currency: (enrollment && enrollment.currency) || null,
    historyKnown,
    passed,
    passedAt,
    certificateNumber: docs.certificate.number,
    attemptsUsed: mine.length,
    attemptsAllowed: allowed,
    attemptsRemaining: Math.max(0, allowed - mine.length),
    retakeCredits: record.retakeCredits || 0,
    attempts: mine.map((a) => ({
      at: a.timestamp,
      score: a.score,
      total: a.total,
      passed: Boolean(a.passed),
      certificateNumber: a.certificateNumber || null,
    })),
    documents: documentsFor(courseId).map((d) => ({ ...d, ...docs[d.key] })),
    // Most recent first, capped so the page stays light.
    timeline: myEvents.slice(-60).reverse().map((e) => ({ at: e.at, type: e.type, text: describeEvent(e, COURSES[courseId].codePrefix) })),
    lastActivityAt: myEvents.length ? myEvents[myEvents.length - 1].at : null,
  };
}

const DOC_LABELS = { manual: "Training Manual", workbook: "Student Workbook", guide: "Business Guide" };
const REASONS = {
  name_mismatch: "the name typed did not match the enrollment",
  email_mismatch: "the email typed did not match the enrollment",
  name_and_email_mismatch: "neither the name nor the email typed matched the enrollment",
  not_unlocked_yet: "it is not unlocked yet (no pass on record)",
  already_completed: "the course is already completed",
  attempts_exhausted: "all included attempts are used up",
};

export function describeEvent(e, courseCode) {
  const doc = DOC_LABELS[e.doc] || e.doc || "a document";
  const why = REASONS[e.reason] || e.reason || "";
  switch (e.type) {
    case "code_issued":
      return e.source === "stripe" ? "Enrolled and paid online — access code issued" : "Access code issued by owner";
    case "enrollment_paid":
      return "Payment recorded by Stripe (backup record)";
    case "materials_accessed":
      return "Opened their course materials page (\"Already enrolled\" door)";
    case "materials_failed":
      return `Tried the materials door and was refused${why ? ` — ${why}` : ""}`;
    case "download_succeeded":
      return `Downloaded the ${doc}`;
    case "download_failed":
      return `Tried to download the ${doc} and was refused${why ? ` — ${why}` : ""}`;
    case "exam_started":
      return "Opened the final examination";
    case "exam_start_blocked":
      return `Tried to start the exam and was stopped${why ? ` — ${why}` : ""}`;
    case "attempt_submitted":
      return `Submitted the exam — scored ${e.score} of ${e.total} (${e.passed ? "PASS" : "not a pass"})`;
    case "answer_key_shown":
      return "Shown the answer key (released on passing)";
    case "course_passed":
      if (e.course === "psa") return "Passed the course — Certificate unlocked";
      if (e.course === "evs") return "Passed the course — Certificate unlocked";
      if (e.course === "cts")
        return "Passed the course — Business Start-Up Guide and Certificate unlocked";
      return "Passed the course — Answer Key, Business Guide and Certificate unlocked";
    case "exam_time_expired":
      return "Examination time limit passed — attempt not recorded";
    case "certificate_issued":
      return `Certificate issued${e.certificateNumber ? ` (${e.certificateNumber})` : ""}`;
    case "certificate_shown":
      return "Shown their certificate";
    case "retake_granted":
      return "Paid retake granted by owner (+1 attempt)";
    case "retake_paid":
      return "Retake paid online (+1 attempt)";
    case "referral_attached":
      return `Referred by affiliate code ${e.affiliateCode || ""}${courseCode ? ` · Course: ${courseCode}` : ""} — $10 commission flag set`;
    default:
      return e.type;
  }
}
