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
};

export function courseIdOf(record) {
  return record && COURSES[record.course] ? record.course : "courier";
}

export function courseOf(record) {
  return COURSES[courseIdOf(record)];
}
