// Sales rep portal API (Dec 28, 2026 — Robbie's direction).
//
// Rep actions (headers x-rep-id + x-rep-token):
//   POST /api/reps { action: "login", code, email }        -> { token, rep }
//   POST /api/reps { action: "submit", ...ticket fields }  -> { ticket }
//   POST /api/reps { action: "my-logs" }                   -> rep's tickets
//   POST /api/reps { action: "my-followups" }              -> open follow-ups
//   POST /api/reps { action: "complete-followup", ticket } -> mark done
//   POST /api/reps { action: "all-logs" }                  -> ADMIN reps only: every ticket, read-only
//
// Owner actions (x-owner-token header, same token as /api/owner):
//   POST /api/reps { action: "issue-rep", name, email, admin? } -> { rep } (the rep's login code)
//   POST /api/reps { action: "list-reps" }                      -> all rep records
//   POST /api/reps { action: "set-rep", id, active?, admin? }   -> updated rep
//   POST /api/reps { action: "dashboard" }                      -> reps + all tickets
//   POST /api/reps { action: "export" }                         -> { csv }
//   POST /api/reps { action: "delete-ticket", ticket }          -> remove one ticket (test cleanup / mistakes)
//
// Privacy rule (Robbie): a rep sees ONLY their own activity. The full
// book is the owner's (and any rep the owner flags admin, read-only).

import { readCollection, writeCollection, nextTicketNumber } from "./_lib/store.mjs";
import {
  generateCode,
  isOwnerRequest,
  normalizeEmail,
  normalizeName,
  json,
  readJsonBody,
} from "./_lib/util.mjs";
import {
  repToken,
  repFromRequest,
  validateTicketInput,
  ticketsToCsv,
} from "./_lib/reps.mjs";
import { logEvent } from "./_lib/events.mjs";

const REP_ERROR =
  "That rep ID was not recognized for this email. Check the ID in your welcome message — or call 1-800-641-0027 for help.";

export default async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const body = await readJsonBody(req);
  const reps = await readCollection("reps");

  // --- Rep sign-in -----------------------------------------------------
  if (body.action === "login") {
    const code = String(body.code || "").trim().toUpperCase();
    const email = normalizeEmail(body.email);
    const rep = reps.find((r) => r.id === code);
    if (!rep || normalizeEmail(rep.email) !== email) {
      return json({ error: REP_ERROR }, 403);
    }
    if (!rep.active) {
      return json({ error: "This rep ID is not active. Call 1-800-641-0027 for help." }, 403);
    }
    return json({
      ok: true,
      token: repToken(rep),
      rep: { id: rep.id, name: rep.name, admin: !!rep.admin },
    });
  }

  // --- Owner actions ---------------------------------------------------
  if (isOwnerRequest(req)) {
    if (body.action === "issue-rep") {
      const name = normalizeName(body.name);
      const email = normalizeEmail(body.email);
      if (!name || !email || !email.includes("@")) {
        return json({ error: "A rep name and a valid email are required." }, 400);
      }
      let id = generateCode("REP");
      while (reps.some((r) => r.id === id)) id = generateCode("REP");
      const rep = {
        id,
        name,
        email,
        active: true,
        admin: !!body.admin,
        createdAt: new Date().toISOString(),
      };
      reps.push(rep);
      await writeCollection("reps", reps);
      await logEvent({ type: "rep_issued", code: rep.id });
      return json({ ok: true, rep });
    }

    if (body.action === "list-reps") return json({ ok: true, reps });

    if (body.action === "set-rep") {
      const rep = reps.find((r) => r.id === String(body.id || "").trim().toUpperCase());
      if (!rep) return json({ error: "Rep not found." }, 404);
      if (typeof body.active === "boolean") rep.active = body.active;
      if (typeof body.admin === "boolean") rep.admin = body.admin;
      await writeCollection("reps", reps);
      await logEvent({ type: "rep_updated", code: rep.id });
      return json({ ok: true, rep });
    }

    if (body.action === "dashboard") {
      const tickets = await readCollection("tickets");
      return json({ ok: true, reps, tickets: [...tickets].reverse() });
    }

    if (body.action === "export") {
      const tickets = await readCollection("tickets");
      return json({ ok: true, csv: ticketsToCsv(tickets) });
    }

    if (body.action === "delete-ticket") {
      const tickets = await readCollection("tickets");
      const kept = tickets.filter((t) => t.ticket !== body.ticket);
      if (kept.length === tickets.length) return json({ error: "Ticket not found." }, 404);
      await writeCollection("tickets", kept);
      await logEvent({ type: "ticket_deleted", code: String(body.ticket) });
      return json({ ok: true });
    }

    return json({ error: "Unknown owner action." }, 400);
  }

  // --- Rep actions -----------------------------------------------------
  const rep = repFromRequest(req, reps);
  if (!rep) return json({ error: "Rep sign-in required." }, 401);

  if (body.action === "submit") {
    const { fields, error } = validateTicketInput(body);
    if (error) return json({ error }, 400);
    const tickets = await readCollection("tickets");
    // Duplicate warning: same client already in ANOTHER rep's book.
    const clash = tickets.find((t) => t.clientKey === fields.clientKey && t.repId !== rep.id);
    const ticketNumber = await nextTicketNumber();
    const ticket = {
      ticket: ticketNumber,
      repId: rep.id,
      repName: rep.name,
      ...fields,
      duplicateWarning: clash ? { otherRep: clash.repName, firstTicket: clash.ticket } : null,
      followUpDone: false,
      createdAt: new Date().toISOString(),
    };
    tickets.push(ticket);
    await writeCollection("tickets", tickets);
    await logEvent({ type: "ticket_logged", code: ticket.ticket });
    return json({ ok: true, ticket });
  }

  if (body.action === "my-logs") {
    const tickets = await readCollection("tickets");
    return json({ ok: true, tickets: tickets.filter((t) => t.repId === rep.id).reverse() });
  }

  if (body.action === "my-followups") {
    const tickets = await readCollection("tickets");
    const mine = tickets.filter(
      (t) => t.repId === rep.id && t.followUpDate && !t.followUpDone
    );
    mine.sort((a, b) => a.followUpDate.localeCompare(b.followUpDate));
    return json({ ok: true, tickets: mine });
  }

  if (body.action === "complete-followup") {
    const tickets = await readCollection("tickets");
    const ticket = tickets.find((t) => t.ticket === body.ticket && t.repId === rep.id);
    if (!ticket) return json({ error: "Ticket not found in your book." }, 404);
    ticket.followUpDone = true;
    await writeCollection("tickets", tickets);
    return json({ ok: true, ticket });
  }

  if (body.action === "all-logs") {
    if (!rep.admin) return json({ error: "Owner-assigned access required." }, 403);
    const tickets = await readCollection("tickets");
    return json({ ok: true, tickets: [...tickets].reverse(), reps });
  }

  return json({ error: "Unknown action." }, 400);
};
