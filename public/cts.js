// Estimatixx hosted exam — Contents Specialist front-end.
// Flow: config/enroll state -> code entry -> integrity attestation ->
// timed exam (90 minutes, auto-submit at zero; questions served
// without any key) -> submit -> pass: certificate + Business
// Start-Up Guide unlock; fail: score plus the weakest modules to
// restudy. The CTS answer key is never sent to this page.
// Two enrollment tiers: Online ($295) and the Full Program ($350,
// graded practicum included); Online students can upgrade for $55
// from the materials door.

const $ = (id) => document.getElementById(id);
const state = { name: "", email: "", code: "", config: null, questions: [], timerId: null, deadline: 0 };

function show(view) {
  for (const v of ["view-landing", "view-attest", "view-exam", "view-results"]) {
    $(v).hidden = v !== view;
  }
  window.scrollTo(0, 0);
}

async function api(path, body) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function ctsConfig() {
  return (state.config && state.config.courses && state.config.courses.cts) || {};
}

// --- Landing: config + optional Stripe return -------------------------

async function init() {
  try {
    state.config = await (await fetch("/api/config")).json();
    const cts = ctsConfig();
    if (cts.stripeActive && cts.paymentLinkUrl) {
      $("enroll-text").innerHTML =
        'Enroll online — the <strong>Online course is $295</strong>; the <strong>Full Program is $350</strong> and adds the graded practicum (a complete contents file, reviewed against the course standard). You receive the course downloads and your personal exam access code as soon as your payment is verified. Prefer to talk? Call <a href="tel:+18006410027"><strong>1-800-641-0027</strong></a>.';
      const btn = $("enroll-btn");
      btn.href = cts.paymentLinkUrl;
      btn.hidden = false;
      if (cts.fullLinkUrl) {
        const full = $("enroll-full-btn");
        full.href = cts.fullLinkUrl;
        full.hidden = false;
      }
    }
  } catch { /* fail safe: phone copy already on the page */ }

  const params = new URLSearchParams(location.search);

  // Returning from the practicum upgrade payment link?
  if (params.get("upgrade_session_id")) {
    try {
      const r = await api("/api/upgrade-verify", { sessionId: params.get("upgrade_session_id") });
      if (r.ok) {
        const err = $("start-error");
        err.hidden = false;
        err.style.color = "var(--teal)";
        err.textContent =
          "Upgrade verified — your enrollment is now the Full Program, including the graded practicum. Your facilitator will assign your practicum file; your materials door shows your program standing.";
      }
    } catch (e) {
      const err = $("start-error");
      err.hidden = false;
      err.textContent = e.message;
    }
  }

  // Returning from the retake payment link?
  if (params.get("retake_session_id")) {
    try {
      const r = await api("/api/retake-verify", { sessionId: params.get("retake_session_id") });
      if (r.ok) {
        const err = $("start-error");
        err.hidden = false;
        err.style.color = "var(--teal)";
        err.textContent =
          "Retake payment verified — one additional attempt has been added to your access code. Enter your name, email and code to start.";
      }
    } catch (e) {
      const err = $("start-error");
      err.hidden = false;
      err.textContent = e.message;
    }
  }

  // Returning from Stripe enrollment checkout?
  if (params.get("session_id")) {
    try {
      const r = await api("/api/enroll-verify", { sessionId: params.get("session_id") });
      if (r.ok && r.course === "cts") {
        $("issued-code").textContent = r.code;
        $("dl-manual").href = r.downloads.manual;
        $("dl-workbook").href = r.downloads.workbook;
        $("enrolled-box").hidden = false;
        $("f-name").value = r.name;
        $("f-email").value = r.email;
        $("f-code").value = r.code;
      } else if (r.ok) {
        // An enrollment for another course that landed here — send
        // it to that course's page with its session intact.
        const dest = r.course === "psa" ? "/psa" : "/";
        location.replace(`${dest}?session_id=${encodeURIComponent(params.get("session_id"))}`);
      }
    } catch (e) {
      const err = $("start-error");
      err.hidden = false;
      err.textContent = e.message;
    }
  }
}

// --- Affiliate / referral code (optional, after enrollment) -----------
// Same rule as the courier course: the flag on the student's record
// is what the referrer's $10 commission is tracked from. First valid
// code wins; the server enforces the no-self-referral rule.

$("referral-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const msg = $("referral-msg");
  msg.hidden = true;
  try {
    const r = await api("/api/referral", {
      code: $("f-code").value.trim(),
      email: $("f-email").value.trim(),
      referralCode: $("r-code").value.trim(),
    });
    msg.textContent = r.alreadySet
      ? `This enrollment is already flagged with affiliate code ${r.affiliateCode} — thank you.`
      : `Done — affiliate code ${r.affiliateCode} is flagged on your enrollment. Thank you!`;
    msg.style.color = "var(--teal)";
    msg.hidden = false;
    $("referral-form").querySelector("button").disabled = true;
    $("r-code").disabled = true;
  } catch (e) {
    msg.textContent = e.message;
    msg.style.color = "";
    msg.hidden = false;
  }
});

// --- Attestation gate ---------------------------------------------------

$("start-form").addEventListener("submit", (ev) => {
  ev.preventDefault();
  $("start-error").hidden = true;
  state.name = $("f-name").value.trim();
  state.email = $("f-email").value.trim();
  state.code = $("f-code").value.trim();
  $("attest-student").textContent = `${state.name} — ${state.email}`;
  $("attest-check").checked = false;
  $("begin-exam").disabled = true;
  show("view-attest");
});

$("attest-check").addEventListener("change", () => {
  $("begin-exam").disabled = !$("attest-check").checked;
});

$("begin-exam").addEventListener("click", async () => {
  const err = $("attest-error");
  err.hidden = true;
  const btn = $("begin-exam");
  btn.disabled = true;
  btn.textContent = "Starting…";
  try {
    const data = await api("/api/start-exam", { ...state, attested: true });
    if (data.course !== "cts") throw new Error("That access code belongs to a different course. Start from the examination page for your course, or call 1-800-641-0027.");
    renderExam(data);
    show("view-exam");
    startTimer(data);
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
    btn.disabled = false;
    btn.textContent = "Begin the examination — start the clock";
  }
});

// --- Exam + timer --------------------------------------------------------

function renderExam(data) {
  state.questions = data.questions;
  $("exam-student").textContent =
    `${data.student.name} — attempt ${data.attemptsUsed + 1} of ${data.attemptsAllowed} included in your enrollment. ` +
    `You need ${data.passScore} of ${data.totalQuestions} to pass.`;
  const form = $("exam-form");
  form.innerHTML = "";
  const letters = ["A", "B", "C", "D"];
  data.questions.forEach((q, pos) => {
    const fs = document.createElement("fieldset");
    fs.className = "question";
    const legend = document.createElement("p");
    legend.textContent = `${pos + 1}. ${q.question}`;
    fs.appendChild(legend);
    q.options.forEach((opt, i) => {
      const label = document.createElement("label");
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = `q${q.id}`;
      radio.value = letters[i];
      label.appendChild(radio);
      label.appendChild(document.createTextNode(`${letters[i]}. ${opt}`));
      fs.appendChild(label);
    });
    form.appendChild(fs);
  });
}

function startTimer(data) {
  const limitMs = (data.timeLimitMinutes || 90) * 60 * 1000;
  // Anchor to the server's start time so a slow page load does not
  // hand back time the server is already counting.
  const startedAt = Date.parse(data.startedAt || "") || Date.now();
  state.deadline = startedAt + limitMs;
  const tick = () => {
    const left = Math.max(0, state.deadline - Date.now());
    const s = Math.ceil(left / 1000);
    $("timer").textContent = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
    $("timer-bar").classList.toggle("low", left <= 5 * 60 * 1000);
    if (left <= 0) {
      clearInterval(state.timerId);
      submitExam(true);
    }
  };
  tick();
  state.timerId = setInterval(tick, 500);
}

async function submitExam(auto = false) {
  if (state.timerId) { clearInterval(state.timerId); state.timerId = null; }
  const err = $("submit-error");
  err.hidden = true;
  const answers = {};
  let unanswered = 0;
  for (const q of state.questions) {
    const picked = document.querySelector(`input[name="q${q.id}"]:checked`);
    if (picked) answers[q.id] = picked.value;
    else unanswered++;
  }
  if (!auto && unanswered > 0) {
    err.textContent = `Please answer every question before submitting — ${unanswered} remaining. (At the time limit, the examination submits with the answers you have.)`;
    err.hidden = false;
    // Restart the clock display; the server deadline has not moved.
    startTimer({ timeLimitMinutes: 90, startedAt: new Date(state.deadline - 90 * 60 * 1000).toISOString() });
    return;
  }
  const btn = $("submit-exam");
  btn.disabled = true;
  btn.textContent = "Submitting…";
  try {
    const data = await api("/api/submit-exam", {
      name: state.name, email: state.email, code: state.code, answers,
    });
    renderResults(data);
    show("view-results");
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
    btn.disabled = false;
    btn.textContent = "Submit examination";
  }
}

$("submit-exam").addEventListener("click", () => submitExam(false));

// --- Results + certificate -----------------------------------------------

function certificateHtml(c) {
  const date = new Date(c.date + "T12:00:00").toLocaleDateString("en-US", {
    year: "numeric", month: "long", day: "numeric",
  });
  return `
      <div class="certificate">
        <div class="cert-org">Estimatixx Claims Solutions Training</div>
        <h2 class="cert-title">Certificate of Completion</h2>
        <div class="cert-sub">Contents Specialist Training</div>
        <p class="cert-meta" style="margin-top:20px">This is to certify that</p>
        <div class="cert-name">${escapeHtml(c.name)}</div>
        <p class="cert-meta">has completed the Contents Specialist Training course and passed the
           final examination with a score of ${c.score} of ${c.total}.</p>
        <p class="cert-meta">Date: ${date} &nbsp;&middot;&nbsp; Certificate No. ${c.number}</p>
        <div class="sig-block">
          <div class="sig-img">Robert Rodriguez</div>
          <div class="sig-line">Robert Rodriguez, Owner — Estimatixx Claims Solutions, LLC</div>
        </div>
      </div>
      <button class="btn-primary" onclick="window.print()">Print your certificate</button>`;
}

function renderResults(data) {
  $("result-title").textContent = data.passed ? "You passed" : "Not yet — keep going";
  $("result-summary").innerHTML =
    `You scored <strong>${data.score} of ${data.total}</strong> ` +
    `(${Math.round((data.score / data.total) * 100)}%). The passing score is ${data.passScore} of ${data.total}.`;

  const slot = $("certificate-slot");
  slot.innerHTML = "";
  if (data.passed && data.certificate) slot.innerHTML = certificateHtml(data.certificate);

  const weak = $("weak-box");
  if (!data.passed && Array.isArray(data.weakestModules) && data.weakestModules.length) {
    $("weak-list").innerHTML = data.weakestModules
      .map((m) => `<li><strong>Module ${m.module} — ${escapeHtml(m.moduleName)}</strong></li>`)
      .join("");
    weak.hidden = false;
  } else {
    weak.hidden = true;
  }

  const guidance = $("study-guidance");
  guidance.hidden = data.passed || !data.studyGuidance;
  guidance.textContent = data.studyGuidance || "";

  const note = $("retake-note");
  if (!data.passed) {
    const remaining = data.attemptsAllowed - data.attemptsUsed;
    const retakeUrl = ctsConfig().retakeLinkUrl;
    note.hidden = false;
    note.innerHTML = remaining > 0
      ? `You have ${remaining} attempt${remaining === 1 ? "" : "s"} remaining in your enrollment. ` +
        `<a href="/cts">Return to the start page</a> to try again — each attempt is recorded separately, and retakes use a different set of questions.`
      : `You have used all ${data.attemptsAllowed} attempts included in your enrollment. Each additional attempt is a $15.00 retake fee — ` +
        (retakeUrl
          ? `<a href="${retakeUrl}${retakeUrl.includes("?") ? "&" : "?"}client_reference_id=${encodeURIComponent(state.code)}">pay the retake fee online</a> or `
          : "") +
        `call <a href="tel:+18006410027">1-800-641-0027</a> to arrange your retake.`;
  } else {
    note.hidden = true;
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[ch]));
}

// --- Already enrolled? Get your course materials --------------------------

$("materials-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const err = $("materials-error");
  const out = $("materials-result");
  err.hidden = true;
  out.hidden = true;
  try {
    const d = await api("/api/materials", {
      name: $("m-name").value.trim(),
      email: $("m-email").value.trim(),
      code: $("m-code").value.trim(),
    });
    if (d.course !== "cts") throw new Error("That access code belongs to a different course. Your materials are on that course's examination page, or call 1-800-641-0027.");
    $("f-name").value = d.student.name;
    $("f-email").value = d.student.email;
    $("f-code").value = d.student.code;
    const standing = d.passed
      ? "You have <strong>passed the course</strong> — your certificate is below."
      : d.attemptsUsed > 0
        ? `You have taken ${d.attemptsUsed} of ${d.attemptsAllowed} exam attempts` +
          (d.attemptsRemaining > 0
            ? ` — ${d.attemptsRemaining} remaining. When you are ready, the examination is right below.`
            : `. Each additional attempt is a $15.00 retake fee — call <a href="tel:+18006410027">1-800-641-0027</a>.`)
        : "Study the Manual, work through the Workbook, and when you are ready the examination is right below — your name, email and code are already filled in.";
    out.innerHTML = `
      <h3>Welcome back, ${escapeHtml(d.student.name)}</h3>
      <p>${standing}</p>
      <p>
        <a class="btn-secondary" href="${d.downloads.manual}">Training Manual (PDF)</a>
        <a class="btn-secondary" href="${d.downloads.workbook}">Student Workbook (PDF)</a>
      </p>
      ${d.downloads.guide ? `<p><a class="btn-secondary" href="${d.downloads.guide}">Business Start-Up Guide (PDF)</a></p>` : ""}
      ${!d.passed && d.program === "online" && ctsConfig().upgradeLinkUrl ? `<p><a class="btn-secondary" href="${ctsConfig().upgradeLinkUrl}?client_reference_id=${encodeURIComponent(d.student.code)}">Upgrade to the Full Program — add the graded practicum for $55</a></p>` : ""}
      ${!d.passed && d.program === "full" ? `<p class="muted">You are enrolled in the <strong>Full Program</strong> — your graded practicum is part of your course. Your facilitator assigns your practicum file.</p>` : ""}
      ${d.passed ? "" : `<p class="muted">Your certificate — and your Business Start-Up Guide — unlock the moment you pass the final examination at 80% or higher.</p>`}
      ${d.certificate ? certificateHtml(d.certificate) : ""}`;
    out.hidden = false;
    out.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
  }
});

init();
