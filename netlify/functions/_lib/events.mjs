// Activity tracking for the owner visibility window (Dec 20, 2026).
//
// Every meaningful student moment is appended to the "events"
// collection in Netlify Blobs: code issued, materials door used,
// downloads (worked or refused, and why), exam started, attempt
// submitted, answer key shown, pass + unlocks, certificate issued,
// retake granted/paid. This is what lets the owner page answer
// "where is this student, and what have they actually received?"
//
// Rules of the road:
//  - Tracking is BEST-EFFORT. A tracking failure must never block a
//    student from their materials or their exam, so every write is
//    wrapped and swallowed.
//  - Failed attempts are only logged when the access code itself
//    exists, and only with a plain reason category (e.g.
//    "email_mismatch") — never the name/email that was typed, and
//    never anything that would help someone guess their way in.
//    The student-facing error messages are unchanged and still do
//    not say which field was wrong.
//  - Students enrolled before tracking existed simply have no
//    events. The owner view says "before tracking / unknown" for
//    their download history instead of pretending it was zero.

import { randomUUID } from "node:crypto";
import { readCollection, writeCollection } from "./store.mjs";

// Log one event, or several at once (one store write either way).
// Event shape: { id, at, type, code, doc?, reason?, ...small details }
export async function logEvents(list) {
  const items = (Array.isArray(list) ? list : [list]).filter(Boolean);
  if (!items.length) return;
  try {
    const events = await readCollection("events");
    const now = new Date().toISOString();
    for (const item of items) {
      events.push({ id: randomUUID(), at: now, code: null, ...item });
    }
    await writeCollection("events", events);
  } catch {
    // Best-effort only — see header. The student's request goes on.
  }
}

export const logEvent = (event) => logEvents([event]);
