// Sales rep portal front end (Dec 28, 2026).
// Rep session: sessionStorage estimatixx.rep = { id, token, name, admin }
// Owner session: sessionStorage estimatixx.ownerToken (same key family
// as the owner records page).

const $ = (sel) => document.querySelector(sel);
const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function api(body, headers = {}) {
  const res = await fetch("/api/reps", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

const repSession = () => {
  try { return JSON.parse(sessionStorage.getItem("estimatixx.rep") || "null"); } catch { return null; }
};
const repHeaders = () => {
  const s = repSession();
  return s ? { "x-rep-id": s.id, "x-rep-token": s.token } : {};
};
const ownerToken = () => sessionStorage.getItem("estimatixx.ownerToken") || "";
const ownerHeaders = () => ({ "x-owner-token": ownerToken() });

function show(view) {
  for (const id of ["#login-view", "#rep-view", "#owner-view"]) $(id).classList.add("hidden");
  $(view).classList.remove("hidden");
}

// ---------- Rep sign-in ----------
$("#rep-login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  $("#rep-login-error").textContent = "";
  try {
    const data = await api({ action: "login", code: f.get("code"), email: f.get("email") });
    sessionStorage.setItem("estimatixx.rep", JSON.stringify({ id: data.rep.id, token: data.token, name: data.rep.name, admin: data.rep.admin }));
    enterRepView();
  } catch (err) {
    $("#rep-login-error").textContent = err.message;
  }
});

// ---------- Owner sign-in ----------
$("#owner-login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  $("#owner-login-error").textContent = "";
  try {
    const res = await fetch("/api/owner", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "login", password: f.get("password") }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Sign-in failed.");
    sessionStorage.setItem("estimatixx.ownerToken", data.token);
    enterOwnerView();
  } catch (err) {
    $("#owner-login-error").textContent = err.message;
  }
});

// ---------- Rep view ----------
function ticketRow(t, mine = true) {
  return `<tr>
    <td><strong>${esc(t.ticket)}</strong></td>
    <td>${esc(new Date(t.createdAt).toLocaleString())}</td>
    ${mine ? "" : `<td>${esc(t.repName)}</td>`}
    <td>${esc(t.client)}${t.contactName ? `<br><span class="muted">${esc(t.contactName)}</span>` : ""}</td>
    <td>${esc(t.method)}</td>
    <td>${esc(t.outcome.replace(/_/g, " "))}</td>
    <td>${esc((t.courses || []).join(", "))}</td>
    <td>${esc(t.nextStep || "")}${t.followUpDate ? `<br><span class="muted">Follow up: ${esc(t.followUpDate)}${t.followUpDone ? " (done)" : ""}</span>` : ""}</td>
    <td>${esc(t.notes || "")}</td>
  </tr>`;
}

function ticketsTable(tickets, mine = true) {
  if (!tickets.length) return `<p class="muted">Nothing logged yet.</p>`;
  return `<div class="scroll-x"><table>
    <thead><tr><th>Ticket</th><th>When</th>${mine ? "" : "<th>Rep</th>"}<th>Client</th><th>Method</th><th>Outcome</th><th>Courses</th><th>Next step</th><th>Notes</th></tr></thead>
    <tbody>${tickets.map((t) => ticketRow(t, mine)).join("")}</tbody></table></div>`;
}

async function refreshRepLists() {
  const s = repSession();
  if (!s) return;
  const logs = await api({ action: "my-logs" }, repHeaders());
  $("#my-logs").innerHTML = ticketsTable(logs.tickets, true);
  const fus = await api({ action: "my-followups" }, repHeaders());
  const today = new Date().toISOString().slice(0, 10);
  $("#followups").innerHTML = fus.tickets.length
    ? fus.tickets.map((t) => `
      <div class="fu ${t.followUpDate < today ? "overdue" : ""}">
        <strong>${esc(t.followUpDate)}${t.followUpDate < today ? " — overdue" : ""}</strong> · ${esc(t.client)}
        ${t.contactName ? ` (${esc(t.contactName)})` : ""}<br>
        <span class="muted">Ticket ${esc(t.ticket)} · Next step: ${esc(t.nextStep || "—")}</span><br>
        <button type="button" data-complete="${esc(t.ticket)}">Mark follow-up done</button>
      </div>`).join("")
    : `<p class="muted">No open follow-ups. When a log has a follow-up date, it lands here until you mark it done.</p>`;
  for (const btn of document.querySelectorAll("[data-complete]")) {
    btn.addEventListener("click", async () => {
      await api({ action: "complete-followup", ticket: btn.dataset.complete }, repHeaders());
      refreshRepLists();
    });
  }
  if (s.admin) {
    $("#admin-card").classList.remove("hidden");
    const all = await api({ action: "all-logs" }, repHeaders());
    $("#all-logs").innerHTML = ticketsTable(all.tickets, false);
  }
}

function enterRepView() {
  const s = repSession();
  if (!s) return show("#login-view");
  $("#rep-welcome").textContent = `Welcome, ${s.name}`;
  $("#rep-id-label").textContent = s.id;
  show("#rep-view");
  refreshRepLists().catch((err) => { $("#my-logs").innerHTML = `<p class="error">${esc(err.message)}</p>`; });
}

$("#log-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  $("#log-error").textContent = "";
  $("#log-result").innerHTML = "";
  const payload = {
    action: "submit",
    client: f.get("client"),
    contactName: f.get("contactName"),
    method: f.get("method"),
    outcome: f.get("outcome"),
    courses: f.getAll("courses"),
    nextStep: f.get("nextStep"),
    followUpDate: f.get("followUpDate") || null,
    notes: f.get("notes"),
  };
  try {
    const data = await api(payload, repHeaders());
    const t = data.ticket;
    let html = `<div class="ticket-ok"><strong>Saved — ticket ${esc(t.ticket)}</strong><br>${esc(t.client)} · ${esc(t.outcome.replace(/_/g, " "))} · ${esc(new Date(t.createdAt).toLocaleString())}</div>`;
    if (t.duplicateWarning) {
      html += `<div class="ticket-warn"><strong>Heads up:</strong> ${esc(t.client)} is already in ${esc(t.duplicateWarning.otherRep)}'s book (first logged as ${esc(t.duplicateWarning.firstTicket)}). Your log is saved — check with the office before working this client further so you don't step on each other.</div>`;
    }
    $("#log-result").innerHTML = html;
    e.target.reset();
    refreshRepLists();
  } catch (err) {
    $("#log-error").textContent = err.message;
  }
});

$("#rep-signout").addEventListener("click", (e) => {
  e.preventDefault();
  sessionStorage.removeItem("estimatixx.rep");
  show("#login-view");
});

// ---------- Owner view ----------
async function refreshOwner() {
  const data = await api({ action: "dashboard" }, ownerHeaders());
  $("#reps-table").innerHTML = data.reps.length
    ? `<div class="scroll-x"><table><thead><tr><th>Rep</th><th>Rep ID (login)</th><th>Email</th><th>Status</th><th>Admin</th><th></th></tr></thead><tbody>
      ${data.reps.map((r) => `<tr>
        <td>${esc(r.name)}</td><td><strong>${esc(r.id)}</strong></td><td>${esc(r.email)}</td>
        <td>${r.active ? "Active" : "Off"}</td><td>${r.admin ? "Yes" : "—"}</td>
        <td class="row-actions">
          <button type="button" data-toggle-active="${esc(r.id)}" data-active="${r.active ? "0" : "1"}">${r.active ? "Deactivate" : "Reactivate"}</button>
          <button type="button" data-toggle-admin="${esc(r.id)}" data-admin="${r.admin ? "0" : "1"}">${r.admin ? "Remove admin" : "Make admin"}</button>
        </td></tr>`).join("")}
      </tbody></table></div>`
    : `<p class="muted">No reps yet. Issue the first Rep ID above.</p>`;
  $("#owner-tickets").innerHTML = data.tickets.length
    ? `<div class="scroll-x"><table><thead><tr><th>Ticket</th><th>When</th><th>Rep</th><th>Client</th><th>Method</th><th>Outcome</th><th>Courses</th><th>Next step</th><th>Notes</th><th></th></tr></thead><tbody>
      ${data.tickets.map((t) => ticketRow(t, false).replace("</tr>", `<td class="row-actions"><button type="button" data-delete-ticket="${esc(t.ticket)}">Delete</button></td></tr>`)).join("")}
      </tbody></table></div>`
    : `<p class="muted">No activity logged yet.</p>`;

  for (const btn of document.querySelectorAll("[data-toggle-active]")) {
    btn.addEventListener("click", async () => {
      await api({ action: "set-rep", id: btn.dataset.toggleActive, active: btn.dataset.active === "1" }, ownerHeaders());
      refreshOwner();
    });
  }
  for (const btn of document.querySelectorAll("[data-toggle-admin]")) {
    btn.addEventListener("click", async () => {
      await api({ action: "set-rep", id: btn.dataset.toggleAdmin, admin: btn.dataset.admin === "1" }, ownerHeaders());
      refreshOwner();
    });
  }
  for (const btn of document.querySelectorAll("[data-delete-ticket]")) {
    btn.addEventListener("click", async () => {
      if (!confirm(`Delete ticket ${btn.dataset.deleteTicket}? This cannot be undone.`)) return;
      await api({ action: "delete-ticket", ticket: btn.dataset.deleteTicket }, ownerHeaders());
      refreshOwner();
    });
  }
}

function enterOwnerView() {
  if (!ownerToken()) return show("#login-view");
  show("#owner-view");
  refreshOwner().catch((err) => { $("#reps-table").innerHTML = `<p class="error">${esc(err.message)}</p>`; });
}

$("#issue-rep-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  $("#issue-result").textContent = "";
  try {
    const data = await api({ action: "issue-rep", name: f.get("name"), email: f.get("email"), admin: f.get("admin") === "on" }, ownerHeaders());
    $("#issue-result").innerHTML = `<strong>${esc(data.rep.name)}</strong> — Rep ID: <strong>${esc(data.rep.id)}</strong><br><span class="muted">Send the rep this ID with the portal address (exam.estimatixxtraining.com/reps). They sign in with the ID and their email.</span>`;
    e.target.reset();
    refreshOwner();
  } catch (err) {
    $("#issue-result").innerHTML = `<span class="error">${esc(err.message)}</span>`;
  }
});

$("#export-btn").addEventListener("click", async () => {
  const data = await api({ action: "export" }, ownerHeaders());
  const blob = new Blob([data.csv], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "estimatixx-sales-activity.csv";
  a.click();
  URL.revokeObjectURL(a.href);
});

$("#owner-signout").addEventListener("click", (e) => {
  e.preventDefault();
  sessionStorage.removeItem("estimatixx.ownerToken");
  show("#login-view");
});

// ---------- Boot ----------
if (ownerToken()) enterOwnerView();
else if (repSession()) enterRepView();
else show("#login-view");
