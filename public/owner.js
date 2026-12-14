// Owner records front-end. The password never leaves this page except
// to the login call; afterwards only the derived token is sent.

const $ = (id) => document.getElementById(id);
let token = sessionStorage.getItem("ownerToken") || "";

async function ownerApi(body) {
  const res = await fetch("/api/owner", {
    method: "POST",
    headers: { "content-type": "application/json", "x-owner-token": token },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

$("login-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const err = $("login-error");
  err.hidden = true;
  try {
    const data = await ownerApi({ action: "login", password: $("o-password").value });
    token = data.token;
    sessionStorage.setItem("ownerToken", token);
    await loadDashboard();
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
  }
});

$("issue-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const out = $("issue-result");
  try {
    const data = await ownerApi({
      action: "issue-code",
      name: $("i-name").value.trim(),
      email: $("i-email").value.trim(),
    });
    out.innerHTML = `Code issued: <strong>${data.record.code}</strong> for ${escapeHtml(data.record.name)} (${escapeHtml(data.record.email)}). Give the student this code with their downloads.`;
    $("i-name").value = "";
    $("i-email").value = "";
    await loadDashboard();
  } catch (e) {
    out.textContent = e.message;
  }
});

async function grantRetake(code) {
  try {
    const data = await ownerApi({ action: "grant-retake", code });
    alert(`Retake granted for ${code}: ${data.attemptsUsed} attempts used of ${data.attemptsAllowed} now allowed.`);
    await loadDashboard();
  } catch (e) {
    alert(e.message);
  }
}

function table(el, headers, rows) {
  el.innerHTML =
    "<tr>" + headers.map((h) => `<th>${h}</th>`).join("") + "</tr>" +
    (rows.length ? rows.join("") : `<tr><td colspan="${headers.length}" class="muted">None yet.</td></tr>`);
}

async function loadDashboard() {
  const d = await ownerApi({ action: "dashboard" });
  $("owner-login").hidden = true;
  $("owner-dash").hidden = false;

  table($("codes-table"),
    ["Code", "Student", "Status", "Attempts used", "Retakes credited", "Attempts allowed", "Certificate", "Source", ""],
    d.codes.map((c) => `<tr>
      <td><strong>${c.code}</strong></td>
      <td>${escapeHtml(c.name)}<br><span class="muted">${escapeHtml(c.email)}</span></td>
      <td>${c.status}</td>
      <td>${c.attemptsUsed}</td>
      <td>${c.retakeCredits}</td>
      <td>${c.attemptsAllowed}</td>
      <td>${c.certificateNumber || "—"}</td>
      <td>${c.source}</td>
      <td class="row-actions">${c.status === "active" ? `<button data-retake="${c.code}">Grant paid retake (+1)</button>` : ""}</td>
    </tr>`));
  document.querySelectorAll("[data-retake]").forEach((b) =>
    b.addEventListener("click", () => grantRetake(b.getAttribute("data-retake"))));

  table($("attempts-table"),
    ["When", "Student", "Code", "Score", "Result", "Certificate"],
    d.attempts.slice().reverse().map((a) => `<tr>
      <td>${new Date(a.timestamp).toLocaleString()}</td>
      <td>${escapeHtml(a.name)}<br><span class="muted">${escapeHtml(a.email)}</span></td>
      <td>${a.code}</td>
      <td>${a.score} / ${a.total}</td>
      <td>${a.passed ? "PASS" : "Fail"}</td>
      <td>${a.certificateNumber || "—"}</td>
    </tr>`));

  table($("certs-table"),
    ["Certificate No.", "Student", "Score", "Issued"],
    d.certificates.map((c) => `<tr>
      <td><strong>${c.number}</strong></td>
      <td>${escapeHtml(c.name)}<br><span class="muted">${escapeHtml(c.email)}</span></td>
      <td>${c.score} / ${c.total}</td>
      <td>${new Date(c.issuedAt).toLocaleString()}</td>
    </tr>`));

  table($("enrollments-table"),
    ["When", "Kind", "Student / Code", "Amount", "Via"],
    d.enrollments.slice().reverse().map((e) => `<tr>
      <td>${new Date(e.recordedAt).toLocaleString()}</td>
      <td>${e.kind || "enrollment"}</td>
      <td>${escapeHtml(e.name || "")} ${escapeHtml(e.email || "")}<br><span class="muted">${e.code || e.stripeSessionId}</span></td>
      <td>${e.amountTotal != null ? `$${(e.amountTotal / 100).toFixed(2)} ${e.currency || ""}` : "—"}</td>
      <td>${e.via}</td>
    </tr>`));
}

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[ch]));
}

if (token) loadDashboard().catch(() => { sessionStorage.removeItem("ownerToken"); });
