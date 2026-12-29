// Course registry (Dec 26, 2026): the app now runs TWO courses —
// the original Independent Medical Courier Training and the new
// Patient Safety Associate (Patient Safety Sitter) Training.
//
// Records created before the second course existed carry no `course`
// field and are the courier course. courseIdOf() is the single place
// that default lives; every handler asks it (or courseOf) instead of
// guessing from code prefixes or amounts.

export const COURSES = {
  courier: {
    id: "courier",
    codePrefix: "EMC",
    certPrefix: "EMC",
    title: "Independent Medical Courier Training",
    priceCents: 7500,
    priceLabel: "$75.00",
    totalQuestions: 25,
    passScore: 20,
    examMinutes: null, // untimed
    homePath: "/",
  },
  cts: {
    id: "cts",
    codePrefix: "CTS",
    certPrefix: "CTS",
    title: "Contents Specialist Training",
    priceCents: 29500,
    fullPriceCents: 35000,
    priceLabel: "$295.00",
    totalQuestions: 50,
    passScore: 40,
    examMinutes: 90, // enforced timer
    homePath: "/cts",
  },
  psa: {
    id: "psa",
    codePrefix: "PSA",
    certPrefix: "PSA",
    title: "Patient Safety Associate (Patient Safety Sitter) Training",
    priceCents: 9500,
    priceLabel: "$95.00",
    totalQuestions: 50,
    passScore: 40,
    examMinutes: 90, // enforced timer
    homePath: "/psa",
  },
  evs: {
    id: "evs",
    codePrefix: "EVS",
    certPrefix: "EVS",
    title: "Hospital Environmental Services — Cleaning & Environmental Safety",
    titleEs: "Servicios Ambientales Hospitalarios — Limpieza y Seguridad Ambiental",
    priceCents: 9500,
    priceLabel: "$95.00",
    totalQuestions: 50,
    passScore: 40,
    examMinutes: 90, // enforced timer
    homePath: "/evs",
    // Two language tracks (Dec 29, 2026): the student selects the
    // track at enrollment or first sign-in; the manual, workbook,
    // exam and certificate are then served in that track's language.
    // A track is enrollable only when its question bank exists (see
    // EVS_ES_AVAILABLE in exam.mjs) — until the Spanish bank lands,
    // the Spanish track is offered as "coming soon", never broken.
    tracks: ["en", "es"],
    defaultTrack: "en",
  },
};

export function courseIdOf(record) {
  return record && COURSES[record.course] ? record.course : "courier";
}

export function courseOf(record) {
  return COURSES[courseIdOf(record)];
}

// Language track of a record (EVS only; every other course is
// English-only and always resolves to "en"). A record with no track
// stored has not chosen yet — callers treat that as the default
// track for serving, and the track pickers persist the student's
// explicit choice the first time they make one.
export function trackOf(record) {
  const course = COURSES[courseIdOf(record)];
  if (!course || !course.tracks) return "en";
  return course.tracks.includes(record && record.track)
    ? record.track
    : course.defaultTrack;
}

export function hasTrackSelected(record) {
  const course = COURSES[courseIdOf(record)];
  if (!course || !course.tracks) return true;
  return course.tracks.includes(record && record.track);
}
