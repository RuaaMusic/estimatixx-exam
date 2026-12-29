// Persistent store abstraction for the Estimatixx hosted exam app.
//
// Production: Netlify Blobs (store name "estimatixx-exam") — chosen over
// Netlify DB because the data model is simple key/value collections
// (codes, attempts, certificates, enrollments) at low volume; no schema
// or migrations to maintain.
//
// Local development / tests: if the Netlify Blobs environment is not
// available, falls back to a JSON file store at EXAM_LOCAL_STORE
// (default /tmp/estimatixx-exam-store.json). Same interface either way.

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

const COLLECTIONS = ["codes", "attempts", "certificates", "enrollments", "events", "meta", "affiliates", "reps", "tickets"];

let blobsStorePromise = null;

async function getBlobsStore() {
  if (!blobsStorePromise) {
    blobsStorePromise = (async () => {
      try {
        const { getStore } = await import("@netlify/blobs");
        const store = getStore({ name: "estimatixx-exam", consistency: "strong" });
        // Probe: a real Blobs environment answers get(); a bare local
        // environment throws MissingBlobsEnvironmentError.
        await store.get("__probe__");
        return store;
      } catch {
        return null;
      }
    })();
  }
  return blobsStorePromise;
}

function localPath() {
  return process.env.EXAM_LOCAL_STORE || "/tmp/estimatixx-exam-store.json";
}

async function localReadAll() {
  try {
    const raw = await readFile(localPath(), "utf8");
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

async function localWriteAll(data) {
  await mkdir(dirname(localPath()), { recursive: true });
  await writeFile(localPath(), JSON.stringify(data, null, 2), "utf8");
}

export async function readCollection(name) {
  const blobs = await getBlobsStore();
  if (blobs) {
    const data = await blobs.get(name, { type: "json" });
    return Array.isArray(data) ? data : name === "meta" ? data || {} : [];
  }
  const all = await localReadAll();
  if (name === "meta") return all.meta || {};
  return Array.isArray(all[name]) ? all[name] : [];
}

export async function writeCollection(name, value) {
  const blobs = await getBlobsStore();
  if (blobs) {
    await blobs.setJSON(name, value);
    return;
  }
  const all = await localReadAll();
  all[name] = value;
  await localWriteAll(all);
}

// Allocate the next sequential certificate number, EMC-2026-####
// (courier) or PSA-2026-#### (Patient Safety Associate, Dec 26, 2026 —
// its own counter in the same "meta" document, so the two series
// never collide). Persisted so numbers never repeat.
export async function nextCertificateNumber(courseId = "courier") {
  const meta = await readCollection("meta");
  const year = new Date().getFullYear();
  if (courseId === "psa") {
    const next = (meta.psaCertCounter || 0) + 1;
    meta.psaCertCounter = next;
    await writeCollection("meta", meta);
    return `PSA-${year}-${String(next).padStart(4, "0")}`;
  }
  if (courseId === "cts") {
    const next = (meta.ctsCertCounter || 0) + 1;
    meta.ctsCertCounter = next;
    await writeCollection("meta", meta);
    return `CTS-${year}-${String(next).padStart(4, "0")}`;
  }
  if (courseId === "evs") {
    const next = (meta.evsCertCounter || 0) + 1;
    meta.evsCertCounter = next;
    await writeCollection("meta", meta);
    return `EVS-${year}-${String(next).padStart(4, "0")}`;
  }
  const next = (meta.certCounter || 0) + 1;
  meta.certCounter = next;
  await writeCollection("meta", meta);
  return `EMC-${year}-${String(next).padStart(4, "0")}`;
}

// Allocate the next sales-activity ticket number, EST-YYYY-####
// (Dec 28, 2026 — the rep portal). Its own counter in the same "meta"
// document; numbers never repeat.
export async function nextTicketNumber() {
  const meta = await readCollection("meta");
  const year = new Date().getFullYear();
  const next = (meta.ticketCounter || 0) + 1;
  meta.ticketCounter = next;
  await writeCollection("meta", meta);
  return `EST-${year}-${String(next).padStart(4, "0")}`;
}
