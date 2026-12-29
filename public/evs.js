// Estimatixx hosted exam — Hospital Environmental Services front-end.
// Flow: config/enroll state -> code entry -> integrity attestation ->
// timed exam (90 minutes, auto-submit at zero; questions served
// without any key) -> submit -> pass: certificate; fail: score plus
// the weakest modules to restudy. The EVS answer key is never sent
// to this page.
//
// TWO LANGUAGE TRACKS (Dec 29, 2026): the student chooses English or
// Spanish once — at enrollment or first sign-in — and the manual,
// workbook, exam and certificate are all served in that track. The
// Spanish track is enrollable only when its question bank is
// installed (config.courses.evs.esAvailable); until then its picker
// option is disabled and shown as "coming soon", never broken.

const $ = (id) => document.getElementById(id);
const state = { name: "", email: "", code: "", config: null, questions: [], timerId: null, deadline: 0, lang: "en" };

const STRINGS = {
  en: {
    attestTitle: "Before you begin — integrity attestation",
    attestIntro: 'This examination is timed at <strong>90 minutes</strong> and the clock starts when you begin. Question order and answer order are randomized for every student. When time runs out, the examination submits itself with the answers you have given.',
    attestText: "I attest that I am the enrolled student named above, that I will complete this examination on my own without help from any other person, book, website or device, and that I understand my answers are graded and locked into the training records when I submit.",
    begin: "Begin the examination — start the clock",
    starting: "Starting…",
    back: "Not ready? Return to the start page",
    backNote: "— no attempt is used until you begin.",
    examTitle: "Final Examination",
    timerLabel: "Time remaining",
    examIntro: "Choose the single best answer for each question. Your answers are graded and locked into the training records when you submit — or automatically when time runs out.",
    submit: "Submit examination",
    submitting: "Submitting…",
    examStudent: (d) => `${d.student.name} — attempt ${d.attemptsUsed + 1} of ${d.attemptsAllowed} included in your enrollment. You need ${d.passScore} of ${d.totalQuestions} to pass.`,
    unanswered: (n) => `Please answer every question before submitting — ${n} remaining. (At the time limit, the examination submits with the answers you have.)`,
    passedTitle: "You passed",
    failedTitle: "Not yet — keep going",
    summary: (d) => `You scored <strong>${d.score} of ${d.total}</strong> (${Math.round((d.score / d.total) * 100)}%). The passing score is ${d.passScore} of ${d.total}.`,
    weakTitle: "Where to restudy",
    weakIntro: "Examination answers are not released. Based on this attempt, the areas that need the most work are the modules below — restudy them in your Training Manual and work the matching sections of your Student Workbook before trying again.",
    module: (m) => `Module ${m.module} — ${m.moduleName}`,
    certTitle: "Certificate of Completion",
    certCourse: "Hospital Environmental Services — Cleaning &amp; Environmental Safety",
    certIntro: "This is to certify that",
    certBody: (c) => `has completed the Hospital Environmental Services — Cleaning & Environmental Safety course and passed the final examination with a score of ${c.score} of ${c.total}.`,
    certDate: "Date",
    certNo: "Certificate No.",
    print: "Print your certificate",
    welcomeBack: (name) => `Welcome back, ${name}`,
    passedStanding: "You have <strong>passed the course</strong> — your certificate is below.",
    attemptsStanding: (d) => `You have taken ${d.attemptsUsed} of ${d.attemptsAllowed} exam attempts` +
      (d.attemptsRemaining > 0
        ? ` — ${d.attemptsRemaining} remaining. When you are ready, the examination is right below.`
        : `. Each additional attempt is a $15.00 retake fee — call <a href="tel:+18006410027">1-800-641-0027</a>.`),
    freshStanding: "Study the Manual, work through the Workbook, and when you are ready the examination is right below — your name, email and code are already filled in.",
    manualBtn: "Training Manual (PDF)",
    workbookBtn: "Student Workbook (PDF)",
    unlockNote: "Your certificate unlocks the moment you pass the final examination at 80% or higher.",
    retakeRemaining: (d) => `You have ${d.attemptsAllowed - d.attemptsUsed} attempt${d.attemptsAllowed - d.attemptsUsed === 1 ? "" : "s"} remaining in your enrollment. <a href="/evs">Return to the start page</a> to try again — each attempt is recorded separately, and retakes use a different set of questions.`,
    retakeUsed: (d, url) => `You have used all ${d.attemptsAllowed} attempts included in your enrollment. Each additional attempt is a $15.00 retake fee — ` +
      (url ? `<a href="${url}">pay the retake fee online</a> or ` : "") +
      `call <a href="tel:+18006410027">1-800-641-0027</a> to arrange your retake.`,
    wrongCourse: "That access code belongs to a different course. Start from the examination page for your course, or call 1-800-641-0027.",
    wrongCourseMaterials: "That access code belongs to a different course. Your materials are on that course's examination page, or call 1-800-641-0027.",
    retakeVerified: "Retake payment verified — one additional attempt has been added to your access code. Enter your name, email and code to start.",
  },
  es: {
    attestTitle: "Antes de comenzar — declaración de integridad",
    attestIntro: 'Este examen tiene un límite de <strong>90 minutos</strong> y el reloj comienza cuando usted empieza. El orden de las preguntas y de las respuestas es diferente para cada estudiante. Cuando el tiempo se agota, el examen se entrega solo con las respuestas que usted haya dado.',
    attestText: "Declaro que soy el estudiante inscrito indicado arriba, que completaré este examen por mi cuenta, sin ayuda de ninguna otra persona, libro, sitio web o dispositivo, y que entiendo que mis respuestas se califican y quedan registradas cuando entrego el examen.",
    begin: "Comenzar el examen — iniciar el reloj",
    starting: "Iniciando…",
    back: "¿Aún no está listo? Volver a la página de inicio",
    backNote: "— no se usa ningún intento hasta que usted comience.",
    examTitle: "Examen Final",
    timerLabel: "Tiempo restante",
    examIntro: "Elija la mejor respuesta para cada pregunta. Sus respuestas se califican y quedan registradas cuando entrega el examen — o automáticamente cuando se agota el tiempo.",
    submit: "Entregar el examen",
    submitting: "Entregando…",
    examStudent: (d) => `${d.student.name} — intento ${d.attemptsUsed + 1} de ${d.attemptsAllowed} incluidos en su inscripción. Necesita ${d.passScore} de ${d.totalQuestions} para aprobar.`,
    unanswered: (n) => `Por favor responda todas las preguntas antes de entregar — quedan ${n}. (Al llegar al límite de tiempo, el examen se entrega con las respuestas que tenga.)`,
    passedTitle: "Usted aprobó",
    failedTitle: "Todavía no — siga adelante",
    summary: (d) => `Su puntuación fue <strong>${d.score} de ${d.total}</strong> (${Math.round((d.score / d.total) * 100)}%). La puntuación para aprobar es ${d.passScore} de ${d.total}.`,
    weakTitle: "Qué debe repasar",
    weakIntro: "Las respuestas del examen no se entregan. Según este intento, las áreas que más debe trabajar son los módulos siguientes — vuelva a estudiarlos en su Manual de Capacitación y trabaje las secciones correspondientes de su Libro de Ejercicios antes de intentarlo de nuevo.",
    module: (m) => `Módulo ${m.module} — ${m.moduleName}`,
    certTitle: "Certificado de Finalización",
    certCourse: "Servicios Ambientales Hospitalarios — Limpieza y Seguridad Ambiental",
    certIntro: "Se certifica que",
    certBody: (c) => `ha completado el curso Servicios Ambientales Hospitalarios — Limpieza y Seguridad Ambiental y aprobó el examen final con una puntuación de ${c.score} de ${c.total}.`,
    certDate: "Fecha",
    certNo: "Certificado N.º",
    print: "Imprima su certificado",
    welcomeBack: (name) => `Bienvenido de nuevo, ${name}`,
    passedStanding: "Usted ha <strong>aprobado el curso</strong> — su certificado está abajo.",
    attemptsStanding: (d) => `Ha realizado ${d.attemptsUsed} de ${d.attemptsAllowed} intentos de examen` +
      (d.attemptsRemaining > 0
        ? ` — le quedan ${d.attemptsRemaining}. Cuando esté listo, el examen está justo abajo.`
        : `. Cada intento adicional tiene un costo de $15.00 — llame al <a href="tel:+18006410027">1-800-641-0027</a>.`),
    freshStanding: "Estudie el Manual, trabaje el Libro de Ejercicios y, cuando esté listo, el examen está justo abajo — su nombre, correo y código ya están completados.",
    manualBtn: "Manual de Capacitación (PDF)",
    workbookBtn: "Libro de Ejercicios (PDF)",
    unlockNote: "Su certificado se desbloquea en el momento en que apruebe el examen final con 80% o más.",
    retakeRemaining: (d) => `Le quedan ${d.attemptsAllowed - d.attemptsUsed} intento${d.attemptsAllowed - d.attemptsUsed === 1 ? "" : "s"} en su inscripción. <a href="/evs">Vuelva a la página de inicio</a> para intentarlo de nuevo — cada intento se registra por separado, y los nuevos intentos usan un conjunto diferente de preguntas.`,
    retakeUsed: (d, url) => `Ha usado todos los ${d.attemptsAllowed} intentos incluidos en su inscripción. Cada intento adicional tiene un costo de $15.00 — ` +
      (url ? `<a href="${url}">pague el costo en línea</a> o ` : "") +
      `llame al <a href="tel:+18006410027">1-800-641-0027</a> para coordinar su nuevo intento.`,
    wrongCourse: "Ese código de acceso pertenece a otro curso. Comience desde la página de examen de su curso, o llame al 1-800-641-0027.",
    wrongCourseMaterials: "Ese código de acceso pertenece a otro curso. Sus materiales están en la página de examen de ese curso, o llame al 1-800-641-0027.",
    retakeVerified: "Pago del nuevo intento verificado — se agregó un intento adicional a su código de acceso. Ingrese su nombre, correo y código para comenzar.",
  },
};

const T = () => STRINGS[state.lang] || STRINGS.en;

function setLang(lang) {
  state.lang = lang === "es" ? "es" : "en";
  const t = T();
  $("attest-title").textContent = t.attestTitle;
  $("attest-intro").innerHTML = t.attestIntro;
  $("attest-text").textContent = t.attestText;
  $("begin-exam").textContent = t.begin;
  $("attest-back").textContent = t.back;
  $("attest-back-note").textContent = t.backNote;
  $("exam-title").textContent = t.examTitle;
  $("timer-label").textContent = t.timerLabel;
  $("exam-intro").textContent = t.examIntro;
  $("submit-exam").textContent = t.submit;
  $("weak-title").textContent = t.weakTitle;
  $("weak-intro").textContent = t.weakIntro;
}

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

function evsConfig() {
  return (state.config && state.config.courses && state.config.courses.evs) || {};
}

function pickedTrack() {
  const el = document.querySelector('input[name="track"]:checked');
  return el ? el.value : localStorage.getItem("evs-track") || "en";
}

// --- Landing: config + optional Stripe return -------------------------

async function init() {
  // Restore a previously chosen track into the picker.
  const saved = localStorage.getItem("evs-track");
  if (saved === "es" || saved === "en") {
    const el = document.querySelector(`input[name="track"][value="${saved}"]`);
    if (el) el.checked = true;
  }
  document.querySelectorAll('input[name="track"]').forEach((el) =>
    el.addEventListener("change", () => localStorage.setItem("evs-track", el.value)),
  );

  try {
    state.config = await (await fetch("/api/config")).json();
    const evs = evsConfig();
    // The Spanish track is offered only when its bank is installed.
    if (!evs.esAvailable) {
      $("track-es").disabled = true;
      $("track-es-note").hidden = false;
      if (pickedTrack() === "es") {
        document.querySelector('input[name="track"][value="en"]').checked = true;
        localStorage.setItem("evs-track", "en");
      }
    }
    if (evs.stripeActive && evs.paymentLinkUrl) {
      $("enroll-text").innerHTML =
        'Enroll online for <strong>$95</strong> — English or Spanish track. You receive the course downloads and your personal exam access code as soon as your payment is verified. Prefer to talk? Call <a href="tel:+18006410027"><strong>1-800-641-0027</strong></a>.';
      const btn = $("enroll-btn");
      btn.href = evs.paymentLinkUrl;
      btn.hidden = false;
    }
  } catch { /* fail safe: phone copy already on the page */ }

  const params = new URLSearchParams(location.search);

  // Returning from the retake payment link?
  if (params.get("retake_session_id")) {
    try {
      const r = await api("/api/retake-verify", { sessionId: params.get("retake_session_id") });
      if (r.ok) {
        const err = $("start-error");
        err.hidden = false;
        err.style.color = "var(--teal)";
        err.textContent = T().retakeVerified;
      }
    } catch (e) {
      const err = $("start-error");
      err.hidden = false;
      err.textContent = e.message;
    }
  }

  // Returning from Stripe enrollment checkout? The track chosen on
  // this page before paying rides along so the record is created in
  // the student's language from the start.
  if (params.get("session_id")) {
    try {
      const r = await api("/api/enroll-verify", {
        sessionId: params.get("session_id"),
        course: "evs",
        track: pickedTrack(),
      });
      if (r.ok && r.course === "evs") {
        if (r.track) {
          localStorage.setItem("evs-track", r.track);
          setLang(r.track);
        }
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
        const dest = r.course === "psa" ? "/psa" : r.course === "cts" ? "/cts" : "/";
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
  btn.textContent = T().starting;
  try {
    const data = await api("/api/start-exam", { ...state, attested: true, track: pickedTrack() });
    if (data.course !== "evs") throw new Error(T().wrongCourse);
    if (data.track) setLang(data.track);
    renderExam(data);
    show("view-exam");
    startTimer(data);
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
    btn.disabled = false;
    btn.textContent = T().begin;
  }
});

// --- Exam + timer --------------------------------------------------------

function renderExam(data) {
  state.questions = data.questions;
  $("exam-student").textContent = T().examStudent(data);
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
    err.textContent = T().unanswered(unanswered);
    err.hidden = false;
    // Restart the clock display; the server deadline has not moved.
    startTimer({ timeLimitMinutes: 90, startedAt: new Date(state.deadline - 90 * 60 * 1000).toISOString() });
    return;
  }
  const btn = $("submit-exam");
  btn.disabled = true;
  btn.textContent = T().submitting;
  try {
    const data = await api("/api/submit-exam", {
      name: state.name, email: state.email, code: state.code, answers,
    });
    if (data.track) setLang(data.track);
    renderResults(data);
    show("view-results");
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
    btn.disabled = false;
    btn.textContent = T().submit;
  }
}

$("submit-exam").addEventListener("click", () => submitExam(false));

// --- Results + certificate -----------------------------------------------

function certificateHtml(c) {
  const t = T();
  const date = new Date(c.date + "T12:00:00").toLocaleDateString(state.lang === "es" ? "es" : "en-US", {
    year: "numeric", month: "long", day: "numeric",
  });
  return `
      <div class="certificate">
        <div class="cert-org">Estimatixx Claims Solutions Training</div>
        <h2 class="cert-title">${t.certTitle}</h2>
        <div class="cert-sub">${t.certCourse}</div>
        <p class="cert-meta" style="margin-top:20px">${t.certIntro}</p>
        <div class="cert-name">${escapeHtml(c.name)}</div>
        <p class="cert-meta">${t.certBody(c)}</p>
        <p class="cert-meta">${t.certDate}: ${date} &nbsp;&middot;&nbsp; ${t.certNo} ${c.number}</p>
        <div class="sig-block">
          <div class="sig-img">Robert Rodriguez</div>
          <div class="sig-line">Robert Rodriguez, Owner — Estimatixx Claims Solutions, LLC</div>
        </div>
      </div>
      <button class="btn-primary" onclick="window.print()">${t.print}</button>`;
}

function renderResults(data) {
  const t = T();
  $("result-title").textContent = data.passed ? t.passedTitle : t.failedTitle;
  $("result-summary").innerHTML = t.summary(data);

  const slot = $("certificate-slot");
  slot.innerHTML = "";
  if (data.passed && data.certificate) slot.innerHTML = certificateHtml(data.certificate);

  const weak = $("weak-box");
  if (!data.passed && Array.isArray(data.weakestModules) && data.weakestModules.length) {
    $("weak-list").innerHTML = data.weakestModules
      .map((m) => `<li><strong>${escapeHtml(t.module(m))}</strong></li>`)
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
    const retakeUrl = evsConfig().retakeLinkUrl;
    note.hidden = false;
    note.innerHTML = remaining > 0
      ? t.retakeRemaining(data)
      : t.retakeUsed(data, retakeUrl ? `${retakeUrl}${retakeUrl.includes("?") ? "&" : "?"}client_reference_id=${encodeURIComponent(state.code)}` : null);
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
      track: pickedTrack(),
    });
    if (d.course !== "evs") throw new Error(T().wrongCourseMaterials);
    if (d.track) {
      localStorage.setItem("evs-track", d.track);
      setLang(d.track);
    }
    const t = T();
    $("f-name").value = d.student.name;
    $("f-email").value = d.student.email;
    $("f-code").value = d.student.code;
    const standing = d.passed
      ? t.passedStanding
      : d.attemptsUsed > 0
        ? t.attemptsStanding(d)
        : t.freshStanding;
    out.innerHTML = `
      <h3>${escapeHtml(t.welcomeBack(d.student.name))}</h3>
      <p>${standing}</p>
      <p>
        <a class="btn-secondary" href="${d.downloads.manual}">${t.manualBtn}</a>
        <a class="btn-secondary" href="${d.downloads.workbook}">${t.workbookBtn}</a>
      </p>
      ${d.passed ? "" : `<p class="muted">${t.unlockNote}</p>`}
      ${d.certificate ? certificateHtml(d.certificate) : ""}`;
    out.hidden = false;
    out.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
  }
});

init();
