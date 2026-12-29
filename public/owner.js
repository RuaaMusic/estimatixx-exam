// Owner records front-end. The password never leaves this page except
// to the login call; afterwards only the derived token is sent.

const $ = (id) => document.getElementById(id);
let token = sessionStorage.getItem("ownerToken") || "";

// Three-letter course codes (Dec 26, 2026) — the same codes the
// affiliate register's Sales Log uses, so a "Referred by" flag names
// the course behind the $10 commission at a glance:
// EMC = Independent Medical Courier Training, PSA = Patient Safety
// Associate Training. (Matches each course's codePrefix server-side.)
const COURSE_CODES = { courier: "EMC", psa: "PSA", cts: "CTS", evs: "EVS" };
const courseCodeFor = (id) => COURSE_CODES[id] || "EMC";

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
      course: $("i-course").value,
      affiliateCode: $("i-affiliate").value.trim() || undefined,
    });
    out.innerHTML = `Code issued: <strong>${data.record.code}</strong> for ${escapeHtml(data.record.name)} (${escapeHtml(data.record.email)}). Give the student this code with their downloads.` +
      (data.record.affiliateCode ? ` Referred by: <strong>${escapeHtml(data.record.affiliateCode)}</strong> · Course: ${courseCodeFor(data.record.course)} — $10 commission flag set.` : "");
    $("i-name").value = "";
    $("i-email").value = "";
    $("i-affiliate").value = "";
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
  STUDENTS = d.students || [];
  renderStudents();

  table($("codes-table"),
    ["Code", "Course", "Student", "Status", "Attempts used", "Retakes credited", "Attempts allowed", "Certificate", "Source", "Referred by", ""],
    d.codes.map((c) => `<tr>
      <td><strong>${c.code}</strong></td>
      <td>${c.course === "psa" ? "Patient Safety Associate" : c.course === "cts" ? "Contents Specialist" : c.course === "evs" ? "Hospital Environmental Services" : "Medical Courier"}</td>
      <td>${escapeHtml(c.name)}<br><span class="muted">${escapeHtml(c.email)}</span></td>
      <td>${c.status}</td>
      <td>${c.attemptsUsed}</td>
      <td>${c.retakeCredits}</td>
      <td>${c.attemptsAllowed}</td>
      <td>${c.certificateNumber || "—"}</td>
      <td>${c.source}</td>
      <td>${c.affiliateCode ? `<strong>${escapeHtml(c.affiliateCode)}</strong> · ${courseCodeFor(c.course)}` : "—"}</td>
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

  table($("affiliates-table"),
    ["Code", "Affiliate", "Status", "Issued", "Source", "Flagged sales"],
    (d.affiliates || []).map((a) => `<tr>
      <td><strong>${escapeHtml(a.code)}</strong></td>
      <td>${escapeHtml(a.name)}<br><span class="muted">${escapeHtml(a.email)}</span></td>
      <td>${escapeHtml(a.status)}</td>
      <td>${escapeHtml(a.issuedAt || "—")}</td>
      <td>${escapeHtml(a.source || "—")}</td>
      <td>${a.flaggedSales}</td>
    </tr>`));
}

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[ch]));
}


// --- Owner visibility window -------------------------------------------
// One plain-language card per student: stage, documents released vs
// actually downloaded/seen, scores, recent activity, and a copy-ready
// re-issue message. All judgement (stage, unlocks, "before tracking"
// honesty) is done server-side in _lib/student-view.mjs; this only
// lays it out big and readable.

let STUDENTS = [];

function fmtWhen(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return isNaN(d) ? String(iso) : d.toLocaleString("en-US", {
    month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
  });
}

function docSeenText(doc) {
  if (!doc.released) return `<span class="locked">${escapeHtml(doc.lockedNote || "Locked")}</span>`;
  const verb = doc.kind === "download" ? "Downloaded" : "Shown to them";
  let text;
  if (doc.count > 0) {
    text = `<span class="yes">${verb} ${doc.count} time${doc.count === 1 ? "" : "s"}</span>` +
      (doc.historyKnown ? "" : " since tracking started (earlier unknown)") +
      `<br>First: ${fmtWhen(doc.firstAt)}` +
      (doc.count > 1 ? `<br>Most recent: ${fmtWhen(doc.lastAt)}` : "");
  } else if (doc.historyKnown) {
    text = `<strong>Not yet</strong>`;
  } else {
    text = `<strong>Unknown</strong> — enrolled before tracking started`;
  }
  if (doc.failedCount) {
    text += `<br><span class="error">Refused ${doc.failedCount} ${doc.failedCount === 1 ? "try" : "tries"} — see activity below</span>`;
  }
  return text;
}

function reissueText(st) {
  const site = location.origin;
  const q = `code=${encodeURIComponent(st.code)}&email=${encodeURIComponent(st.email)}&name=${encodeURIComponent(st.name)}`;
  const isPsa = st.course === "psa";
  const isCts = st.course === "cts";
  const isEvs = st.course === "evs";
  const courseName = isPsa
    ? "Patient Safety Associate (Patient Safety Sitter) Training"
    : isCts
      ? "Contents Specialist Training"
      : isEvs
        ? "Hospital Environmental Services — Cleaning & Environmental Safety"
        : "Independent Medical Courier Training";
  const page = isPsa ? `${site}/psa` : isCts ? `${site}/cts` : isEvs ? `${site}/evs` : site;
  const lines = [
    `Hello ${st.name},`,
    ``,
    `Here is everything you need to get back into your ${courseName} course — any time, as many times as you need it.`,
    ``,
    `1. Go to ${page}`,
    `2. Under "Already enrolled? Get your course materials", enter exactly this:`,
    `   Full name: ${st.name}`,
    `   Email: ${st.email}`,
    `   Access code: ${st.code}`,
    `3. Your Training Manual and Student Workbook will be there to download` +
      (st.passed
        ? (isPsa || isEvs
            ? `, along with your certificate (${st.certificateNumber || "on record"}).`
            : isCts
              ? `, along with your Business Start-Up Guide and your certificate (${st.certificateNumber || "on record"}).`
              : `, along with your Business Guide and your certificate (${st.certificateNumber || "on record"}).`)
        : `.`),
    ``,
    `Direct download links, if you prefer:`,
    `Training Manual: ${site}/api/download?file=manual&${q}`,
    `Student Workbook: ${site}/api/download?file=workbook&${q}`,
  ];
  if (st.passed && !isPsa && !isEvs) lines.push(`${isCts ? "Business Start-Up Guide" : "Business Guide"}: ${site}/api/download?file=guide&${q}`);
  if (!st.passed) {
    lines.push(
      ``,
      `When you are ready, the final examination is on that same page, right below your materials. ` +
        `Your enrollment includes 3 attempts (you have used ${st.attemptsUsed} of ${st.attemptsAllowed}); ` +
        (isPsa || isEvs
          ? `the examination is 50 questions, timed at 90 minutes, and a score of 80% or higher earns your Certificate of Completion. `
          : isCts
            ? `the examination is 50 questions, timed at 90 minutes, and a score of 80% or higher earns your Certificate of Completion and unlocks the Business Start-Up Guide. `
            : `a score of 80% or higher earns your Certificate of Completion and unlocks the Business Guide. `) +
        `Additional attempts beyond those included are $15.00 each.`,
    );
  }
  lines.push(``, `If anything will not open, call us at 1-800-641-0027 and we will get you in.`, ``, `Estimatixx Claims Solutions Training`);
  return lines.join("\n");
}

function studentCard(st) {
  const attempts = st.attempts.length
    ? `<ul>${st.attempts.map((a, i) =>
        `<li>Attempt ${i + 1}: <strong>${a.score} of ${a.total}</strong> — ${a.passed ? "PASS" : "not a pass"} (${fmtWhen(a.at)})${a.certificateNumber ? ` · Certificate ${escapeHtml(a.certificateNumber)}` : ""}</li>`).join("")}</ul>`
    : `<p>No exam attempts yet.</p>`;
  const timeline = st.timeline.length
    ? `<ul>${st.timeline.map((e) => `<li>${fmtWhen(e.at)} — ${escapeHtml(e.text)}</li>`).join("")}</ul>`
    : `<p>Nothing recorded yet${st.historyKnown ? "" : " — this student enrolled before tracking started, so earlier activity was never written down. Anything they do from now on will appear here"}.</p>`;
  return `
  <article class="student-card stage-${escapeHtml(st.stage)}">
    <h3>${escapeHtml(st.name)}</h3>
    <div>${escapeHtml(st.email)} · Access code <strong>${escapeHtml(st.code)}</strong></div>
    <div class="muted">${escapeHtml(st.courseTitle || (st.course === "psa" ? "Patient Safety Associate Training" : st.course === "cts" ? "Contents Specialist Training" : st.course === "evs" ? "Hospital Environmental Services" : "Independent Medical Courier Training"))}${st.track ? ` · Track: ${st.track === "es" ? "Español" : "English"}` : ""}</div>
    <p class="stage">${escapeHtml(st.stageLabel)}</p>
    ${st.flags.map((f) => `<p class="flag">${escapeHtml(f)}</p>`).join("")}
    ${st.affiliateCode ? `<p class="flag">Referred by: <strong>${escapeHtml(st.affiliateCode)}</strong> · Course: ${escapeHtml(st.courseCode || courseCodeFor(st.course))} — $10 affiliate commission flag on this sale</p>` : ""}
    <p>${escapeHtml(st.sourceLabel)}${st.enrolledAt ? ` · Enrolled ${fmtWhen(st.enrolledAt)}` : ""}` +
      `${st.amountTotal != null ? ` · Paid $${(st.amountTotal / 100).toFixed(2)}` : ""}` +
      `<br>Exam attempts: <strong>${st.attemptsUsed} used of ${st.attemptsAllowed}</strong>` +
      ` (${st.attemptsRemaining} remaining${st.retakeCredits ? `, including ${st.retakeCredits} paid retake${st.retakeCredits === 1 ? "" : "s"}` : ""})` +
      `${st.certificateNumber ? `<br>Certificate <strong>${escapeHtml(st.certificateNumber)}</strong>${st.passedAt ? ` · passed ${fmtWhen(st.passedAt)}` : ""}` : ""}` +
      `${st.lastActivityAt ? `<br>Last activity we can see: ${fmtWhen(st.lastActivityAt)}` : ""}</p>
    <div class="scroll-x"><table>
      <tr><th>Document</th><th>Released to them?</th><th>Unlocked</th><th>Did they get it?</th></tr>
      ${st.documents.map((d) => `<tr>
        <td><strong>${escapeHtml(d.label)}</strong>${d.number ? `<br>${escapeHtml(d.number)}` : ""}</td>
        <td>${d.released ? `<span class="yes">Yes</span>` : `<span class="locked">Not yet</span>`}</td>
        <td>${d.released ? fmtWhen(d.unlockedAt) : "—"}</td>
        <td>${docSeenText(d)}</td>
      </tr>`).join("")}
    </table></div>
    <details><summary>Exam attempts and scores</summary>${attempts}</details>
    <details><summary>Recent activity (newest first)</summary>${timeline}</details>
    <p>
      <button type="button" class="btn-primary" data-reissue="${escapeHtml(st.code)}">Re-send their access — show me the message</button>
      ${st.status === "active" ? `<button type="button" class="btn-secondary" data-card-retake="${escapeHtml(st.code)}">Grant paid retake (+1)</button>` : ""}
    </p>
    <div id="reissue-${escapeHtml(st.code)}" hidden>
      <p class="muted">Copy this into an email or text to ${escapeHtml(st.email)}. Nothing is sent for you — you review it and send it yourself.</p>
      <textarea readonly id="reissue-text-${escapeHtml(st.code)}"></textarea>
      <p><button type="button" class="btn-secondary" data-copy="${escapeHtml(st.code)}">Copy the message</button>
      <span id="copied-${escapeHtml(st.code)}" role="status"></span></p>
    </div>
  </article>`;
}

function renderStudents() {
  const q = ($("student-search").value || "").trim().toLowerCase();
  const stage = $("student-filter").value;
  const shown = STUDENTS.filter((st) =>
    (!stage || st.stage === stage) &&
    (!q || `${st.name} ${st.email} ${st.code} ${st.affiliateCode || ""}`.toLowerCase().includes(q)));
  const counts = {};
  for (const st of STUDENTS) counts[st.stage] = (counts[st.stage] || 0) + 1;
  $("students-summary").textContent = STUDENTS.length
    ? `${STUDENTS.length} student${STUDENTS.length === 1 ? "" : "s"} in all — ` +
      `${counts.passed || 0} passed, ${counts.in_progress || 0} in progress, ` +
      `${counts.downloaded || 0} downloaded but not tested, ` +
      `${counts.enrolled || 0} enrolled with no download we can see, ` +
      `${counts.exhausted || 0} out of attempts.` +
      (shown.length !== STUDENTS.length ? ` Showing ${shown.length}.` : "")
    : "No students yet.";
  $("students").innerHTML = shown.length
    ? shown.map(studentCard).join("")
    : `<p class="muted">No student matches that search.</p>`;
}

$("student-search").addEventListener("input", renderStudents);
$("student-filter").addEventListener("change", renderStudents);
$("students").addEventListener("click", async (ev) => {
  const reissue = ev.target.closest("[data-reissue]");
  const copy = ev.target.closest("[data-copy]");
  const retake = ev.target.closest("[data-card-retake]");
  if (reissue) {
    const st = STUDENTS.find((x) => x.code === reissue.getAttribute("data-reissue"));
    if (!st) return;
    const box = $(`reissue-${st.code}`);
    $(`reissue-text-${st.code}`).value = reissueText(st);
    box.hidden = !box.hidden;
    if (!box.hidden) box.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } else if (copy) {
    const code = copy.getAttribute("data-copy");
    const area = $(`reissue-text-${code}`);
    try {
      await navigator.clipboard.writeText(area.value);
      $(`copied-${code}`).textContent = "Copied — paste it into your email or text.";
    } catch {
      area.select();
      $(`copied-${code}`).textContent = "Selected — press Copy on your keyboard or phone.";
    }
  } else if (retake) {
    await grantRetake(retake.getAttribute("data-card-retake"));
  }
});

if (token) loadDashboard().catch(() => { sessionStorage.removeItem("ownerToken"); });
