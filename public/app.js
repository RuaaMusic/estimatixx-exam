// Estimatixx hosted exam — student front-end.
// Flow: config/enroll state -> start exam (questions only, no key) ->
// submit -> pass: full answer key + certificate; fail: score only, no answers sent by server.

const $ = (id) => document.getElementById(id);
const state = { name: "", email: "", code: "", config: null };

function show(view) {
  for (const v of ["view-landing", "view-exam", "view-results"]) {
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

// --- Landing: config + optional Stripe return -------------------------

async function init() {
  try {
    state.config = await (await fetch("/api/config")).json();
    if (state.config.stripeActive && state.config.paymentLinkUrl) {
      $("enroll-text").innerHTML =
        'Enroll online for $75 — you will receive the course downloads and your personal exam access code as soon as your payment is verified. Prefer to talk? Call <a href="tel:+18006410027"><strong>1-800-641-0027</strong></a>.';
      const btn = $("enroll-btn");
      btn.href = state.config.paymentLinkUrl;
      btn.hidden = false;
    }
  } catch { /* fail safe: phone copy already on the page */ }

  // Returning from the retake payment link?
  const params = new URLSearchParams(location.search);
  if (params.get("retake_session_id")) {
    try {
      const r = await api("/api/retake-verify", { sessionId: params.get("retake_session_id") });
      if (r.ok) {
        $("start-error").hidden = false;
        $("start-error").style.color = "var(--teal)";
        $("start-error").textContent =
          "Retake payment verified — one additional attempt has been added to your access code. Enter your name, email and code to start.";
      }
    } catch (e) {
      $("start-error").hidden = false;
      $("start-error").textContent = e.message;
    }
  }

  // Returning from Stripe enrollment checkout?
  if (params.get("session_id")) {
    try {
      const r = await api("/api/enroll-verify", { sessionId: params.get("session_id") });
      if (r.ok) {
        $("issued-code").textContent = r.code;
        $("dl-manual").href = r.downloads.manual;
        $("dl-workbook").href = r.downloads.workbook;
        $("enrolled-box").hidden = false;
        $("f-name").value = r.name;
        $("f-email").value = r.email;
        $("f-code").value = r.code;
      }
    } catch (e) {
      $("start-error").hidden = false;
      $("start-error").textContent = e.message;
    }
  }
}

// --- Affiliate / referral code (optional, after enrollment) -----------
// The flag on the student's record is what the referrer's $10
// commission is tracked from. First valid code wins; the server
// enforces the no-self-referral rule.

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

// --- Exam -------------------------------------------------------------

$("start-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const err = $("start-error");
  err.hidden = true;
  state.name = $("f-name").value.trim();
  state.email = $("f-email").value.trim();
  state.code = $("f-code").value.trim();
  try {
    const data = await api("/api/start-exam", state);
    renderExam(data);
    show("view-exam");
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
  }
});

function renderExam(data) {
  $("exam-student").textContent =
    `${data.student.name} — attempt ${data.attemptsUsed + 1} of ${data.attemptsAllowed} included in your enrollment. ` +
    `You need ${data.passScore} of ${data.totalQuestions} to pass.`;
  const form = $("exam-form");
  form.innerHTML = "";
  const letters = ["A", "B", "C", "D"];
  data.questions.forEach((q) => {
    const fs = document.createElement("fieldset");
    fs.className = "question";
    const legend = document.createElement("p");
    legend.textContent = `${q.index + 1}. ${q.question}`;
    fs.appendChild(legend);
    q.options.forEach((opt, i) => {
      const label = document.createElement("label");
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = `q${q.index}`;
      radio.value = letters[i];
      radio.required = true;
      label.appendChild(radio);
      label.appendChild(document.createTextNode(`${letters[i]}. ${opt}`));
      fs.appendChild(label);
    });
    form.appendChild(fs);
  });
}

$("submit-exam").addEventListener("click", async () => {
  const err = $("submit-error");
  err.hidden = true;
  const answers = [];
  for (let i = 0; i < 25; i++) {
    const picked = document.querySelector(`input[name="q${i}"]:checked`);
    answers.push(picked ? picked.value : "");
  }
  if (answers.some((a) => !a)) {
    err.textContent = "Please answer every question before submitting.";
    err.hidden = false;
    return;
  }
  try {
    const data = await api("/api/submit-exam", { ...state, answers });
    renderResults(data);
    show("view-results");
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
  }
});

// --- Results + certificate ---------------------------------------------

function certificateHtml(c) {
  const date = new Date(c.date + "T12:00:00").toLocaleDateString("en-US", {
    year: "numeric", month: "long", day: "numeric",
  });
  return `
      <div class="certificate">
        <div class="cert-org">Estimatixx Claims Solutions Training</div>
        <h2 class="cert-title">Certificate of Completion</h2>
        <div class="cert-sub">Independent Medical Courier Training</div>
        <p class="cert-meta" style="margin-top:20px">This is to certify that</p>
        <div class="cert-name">${escapeHtml(c.name)}</div>
        <p class="cert-meta">has completed the Independent Medical Courier Training course and passed the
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
  if (data.passed && data.certificate) {
    slot.innerHTML = certificateHtml(data.certificate) + `
      <div class="enroll-box" style="margin-top:18px">
        <h3>Course complete — your Business Guide is unlocked</h3>
        <p><strong>Starting Your Independent Medical Courier Business</strong> — the requirements,
           how to approach clients, and a sample Independent Medical Courier Services Agreement.
           This guide is released only to students who complete the course.</p>
        <p><a class="btn-secondary" href="/api/download?file=guide&code=${encodeURIComponent(state.code)}&email=${encodeURIComponent(state.email)}&name=${encodeURIComponent(state.name)}">Download the Business Guide (PDF)</a></p>
      </div>`;
  }

  const key = $("answer-key");
  key.innerHTML = "";
  // Server sends data.key ONLY on a pass; on a fail there are no
  // answers in the payload to show.
  $("answer-key-section").hidden = !(data.passed && Array.isArray(data.key));
  const guidance = $("study-guidance");
  guidance.hidden = data.passed || !data.studyGuidance;
  guidance.textContent = data.studyGuidance || "";
  (data.passed && Array.isArray(data.key) ? data.key : []).forEach((k) => {
    const div = document.createElement("div");
    div.className = "key-item" + (k.correct ? "" : " missed");
    div.innerHTML = `
      <p><strong>${k.index + 1}. ${escapeHtml(k.question)}</strong></p>
      <p>Correct answer: <strong>${k.correctLetter}. ${escapeHtml(k.correctText)}</strong></p>
      <p>Your answer: ${k.selected ? `${k.selected}. ${escapeHtml(k.options["ABCD".indexOf(k.selected)] || "")}` : "(no answer)"}
         — <span class="verdict ${k.correct ? "ok" : "no"}">${k.correct ? "Correct" : "Missed"}</span></p>
      <p class="muted">${escapeHtml(k.explanation)}</p>`;
    key.appendChild(div);
  });

  const note = $("retake-note");
  if (!data.passed) {
    const remaining = data.attemptsAllowed - data.attemptsUsed;
    note.hidden = false;
    note.innerHTML = remaining > 0
      ? `You have ${remaining} attempt${remaining === 1 ? "" : "s"} remaining in your enrollment. ` +
        `<a href="/">Return to the start page</a> to try again — each attempt is recorded separately.`
      : `You have used all ${data.attemptsAllowed} attempts included in your enrollment. Each additional attempt is a $15.00 retake fee — ` +
        (state.config && state.config.retakeLinkUrl
          ? `<a href="${state.config.retakeLinkUrl}${state.config.retakeLinkUrl.includes("?") ? "&" : "?"}client_reference_id=${encodeURIComponent(state.code)}">pay the retake fee online</a> or `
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


// --- Already enrolled? Get your course materials -----------------------
// The way back in, any time: same name + email + code, and the
// Manual / Workbook (plus Business Guide + certificate after a
// pass) are handed back. Links come from the server built on the
// name/email on record.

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
    // Save them retyping it for the exam below.
    $("f-name").value = d.student.name;
    $("f-email").value = d.student.email;
    $("f-code").value = d.student.code;
    const standing = d.passed
      ? "You have <strong>passed the course</strong> — everything below is unlocked."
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
        ${d.downloads.guide ? `<a class="btn-secondary" href="${d.downloads.guide}">Business Guide (PDF)</a>` : ""}
      </p>
      ${d.passed ? "" : `<p class="muted">The Business Guide and your certificate unlock the moment you pass the final examination at 80% or higher.</p>`}
      ${d.certificate ? certificateHtml(d.certificate) : ""}`;
    out.hidden = false;
    out.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
  }
});

init();
