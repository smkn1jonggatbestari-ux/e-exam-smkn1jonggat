// ==========================================================================
// E-EXAM SMKN 1 JONGGAT - GRADING, REPORTS, RECAP & EXPORT MODULE
// Dikembangkan oleh Sahroni
// ==========================================================================

import { auth, db } from "./firebase-config.js";
import { openModal, closeModal } from "./ui-layout.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  query,
  where,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

let currentUser = null;
let usersMap = {};
let classesMap = {};
let subjectsMap = {};
let examsMap = {};
let allResults = [];
let filteredResults = [];
let activeGradingResult = null;
let activeEssayQuestions = [];

document.addEventListener("app:userReady", async (e) => {
  currentUser = e.detail;

  // Normalisasi nama halaman agar tetap terbaca baik dengan atau tanpa ".html" di Netlify
  const rawPage = window.location.pathname.split("/").pop() || "";
  const page = rawPage.endsWith(".html") ? rawPage : `${rawPage}.html`;

  if (page === "laporan.html" && (currentUser.role === "admin" || currentUser.role === "guru")) {
    await initAdminGuruReportPage();
  } else if (page === "hasil-ujian.html" && currentUser.role === "siswa") {
    await initStudentResultsPage();
  }
});

// ==========================================================================
// BAGIAN A: HALAMAN LAPORAN & KOREKSI ESAI (ADMIN & GURU)
// ==========================================================================
async function initAdminGuruReportPage() {
  bindReportControls();
  await loadAllReportData();
}

function bindReportControls() {
  document.getElementById("filterReportClass").addEventListener("change", applyReportFilters);
  document.getElementById("filterReportSubject").addEventListener("change", applyReportFilters);
  document.getElementById("filterReportExam").addEventListener("change", applyReportFilters);
  document.getElementById("toggleRankingCheck").addEventListener("change", applyReportFilters);

  document.getElementById("btnExportCsv").addEventListener("click", exportReportToCsv);
  document.getElementById("btnExportExcel").addEventListener("click", exportReportToExcel);

  document.getElementById("btnCloseEssayModal").addEventListener("click", () => {
    closeModal("essayGradingModal");
  });
  document.getElementById("btnCancelEssayModal").addEventListener("click", () => {
    closeModal("essayGradingModal");
  });
  document.getElementById("btnSaveEssayGrades").addEventListener("click", saveEssayGradesAndRecalculate);
}

async function loadAllReportData() {
  try {
    const examsQuery =
      currentUser.role === "guru"
        ? query(collection(db, "exams"), where("createdBy", "==", currentUser.uid))
        : collection(db, "exams");

    const [usersSnap, classesSnap, subjectsSnap, examsSnap, resultsSnap, sessionsSnap] =
      await Promise.all([
        getDocs(collection(db, "users")),
        getDocs(collection(db, "classes")),
        getDocs(collection(db, "subjects")),
        getDocs(examsQuery),
        getDocs(collection(db, "exam_results")),
        getDocs(query(collection(db, "exam_sessions"), where("status", "==", "submitted")))
      ]);

    usersMap = {};
    usersSnap.forEach((d) => (usersMap[d.id] = { uid: d.id, ...d.data() }));

    classesMap = {};
    const classList = [];
    classesSnap.forEach((d) => {
      classesMap[d.id] = { id: d.id, ...d.data() };
      classList.push({ id: d.id, ...d.data() });
    });
    classList.sort((a, b) => (a.namaKelas || "").localeCompare(b.namaKelas || ""));

    subjectsMap = {};
    const subjectList = [];
    subjectsSnap.forEach((d) => {
      subjectsMap[d.id] = { id: d.id, ...d.data() };
      subjectList.push({ id: d.id, ...d.data() });
    });
    subjectList.sort((a, b) => (a.namaMapel || "").localeCompare(b.namaMapel || ""));

    examsMap = {};
    const examList = [];
    examsSnap.forEach((d) => {
      examsMap[d.id] = { id: d.id, ...d.data() };
      examList.push({ id: d.id, ...d.data() });
    });
    examList.sort((a, b) => (a.judulUjian || "").localeCompare(b.judulUjian || ""));

    // Isi dropdown filter
    document.getElementById("filterReportClass").innerHTML =
      `<option value="all">Semua Kelas</option>` +
      classList.map((c) => `<option value="${c.id}">${escapeHtml(c.namaKelas)}</option>`).join("");

    document.getElementById("filterReportSubject").innerHTML =
      `<option value="all">Semua Mata Pelajaran</option>` +
      subjectList.map((s) => `<option value="${s.id}">${escapeHtml(s.namaMapel)}</option>`).join("");

    document.getElementById("filterReportExam").innerHTML =
      `<option value="all">Semua Nama Ujian</option>` +
      examList.map((ex) => `<option value="${ex.id}">${escapeHtml(ex.judulUjian)}</option>`).join("");

    // Sinkronkan sesi ujian berstatus 'submitted' yang belum memiliki dokumen hasil
    const existingResultIds = new Set();
    resultsSnap.forEach((d) => existingResultIds.add(d.id));

    for (const sDoc of sessionsSnap.docs) {
      const sData = sDoc.data();
      if (!examsMap[sData.examId]) continue;
      if (!existingResultIds.has(sDoc.id)) {
        await triggerGradingForSession(sData.examId, sData.studentUid);
      }
    }

    // Muat ulang koleksi hasil ujian setelah sinkronisasi
    const finalResultsSnap = await getDocs(collection(db, "exam_results"));
    allResults = [];
    finalResultsSnap.forEach((d) => {
      const r = d.data();
      if (!examsMap[r.examId]) return; // Filter kewenangan guru
      allResults.push({ id: d.id, ...r });
    });

    applyReportFilters();
  } catch (err) {
    console.error("Gagal memuat data laporan:", err);
  }
}

// Memanggil fungsi server Netlify terlebih dahulu; fallback terotorisasi Admin/Guru jika dijalankan lokal
async function triggerGradingForSession(examId, studentUid) {
  try {
    const idToken = await auth.currentUser.getIdToken();
    const res = await fetch("/.netlify/functions/grade-exam", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify({ examId, targetStudentUid: studentUid })
    });
    if (res.ok) return;
  } catch (_) { }

  // Fallback resmi khusus peran Admin/Guru saat pengujian lokal sebelum deploy Netlify
  const sessionId = `${examId}_${studentUid}`;
  const [examSnap, sessionSnap, answerSnap] = await Promise.all([
    getDoc(doc(db, "exams", examId)),
    getDoc(doc(db, "exam_sessions", sessionId)),
    getDoc(doc(db, "exam_answers", sessionId))
  ]);

  if (!examSnap.exists() || !sessionSnap.exists()) return;
  const examData = examSnap.data();
  const sessionData = sessionSnap.data();
  const studentAnswers = answerSnap.exists() ? answerSnap.data().jawaban || {} : {};
  const questionIds = examData.questionIds || [];

  let totalBobotMaksimal = 0;
  let skorObjektif = 0;
  let jawabanBenar = 0;
  let jawabanSalah = 0;
  let hasEssay = false;

  for (const qId of questionIds) {
    const [qSnap, keySnap] = await Promise.all([
      getDoc(doc(db, "questions", qId)),
      getDoc(doc(db, "questions", qId, "private", "answer_key"))
    ]);
    if (!qSnap.exists()) continue;
    const qData = qSnap.data();
    const keyData = keySnap.exists() ? keySnap.data() : {};
    const bobot = Number(qData.bobot) || 1;
    totalBobotMaksimal += bobot;

    if (qData.tipeSoal === "esai") {
      hasEssay = true;
      continue;
    }

    const ans = studentAnswers[qId];
    let isCorrect = false;

    if (qData.tipeSoal === "pg" || qData.tipeSoal === "benar_salah") {
      isCorrect = typeof ans === "string" && ans.trim() === String(keyData.kunciJawaban || "").trim();
    } else if (qData.tipeSoal === "pg_kompleks") {
      const kArr = Array.isArray(keyData.kunciJawaban) ? [...new Set(keyData.kunciJawaban)] : [];
      const aArr = Array.isArray(ans) ? [...new Set(ans)] : [];
      isCorrect = kArr.length > 0 && kArr.length === aArr.length && kArr.every((k) => aArr.includes(k));
    } else if (qData.tipeSoal === "isian_singkat") {
      const normAns = typeof ans === "string" ? ans.trim().toLowerCase() : "";
      const vars = Array.isArray(keyData.variasiIsian)
        ? keyData.variasiIsian.map((v) => String(v).trim().toLowerCase())
        : [];
      isCorrect = normAns.length > 0 && vars.includes(normAns);
    }

    if (isCorrect) {
      skorObjektif += bobot;
      jawabanBenar++;
    } else {
      jawabanSalah++;
    }
  }

  const nilaiAkhir =
    totalBobotMaksimal > 0 ? Math.round(((skorObjektif / totalBobotMaksimal) * 100) * 100) / 100 : 0;

  await setDoc(
    doc(db, "exam_results", sessionId),
    {
      examId,
      studentUid,
      classId: sessionData.classId || "",
      subjectId: examData.subjectId || "",
      jumlahSoal: questionIds.length,
      jawabanBenar,
      jawabanSalah,
      totalBobotMaksimal,
      skorObjektif,
      skorEsai: 0,
      essayScoresMap: {},
      nilaiAkhir,
      statusKoreksi: hasEssay ? "perlu_koreksi_esai" : "selesai",
      waktuMulai: sessionData.startedAt || null,
      waktuSelesai: sessionData.submittedAt || serverTimestamp(),
      jumlahPelanggaran: Number(sessionData.violationCount || 0),
      gradedAt: serverTimestamp()
    },
    { merge: true }
  );
}

function applyReportFilters() {
  const classVal = document.getElementById("filterReportClass").value;
  const subjectVal = document.getElementById("filterReportSubject").value;
  const examVal = document.getElementById("filterReportExam").value;
  const useRanking = document.getElementById("toggleRankingCheck").checked;

  filteredResults = allResults.filter((r) => {
    const matchClass = classVal === "all" || r.classId === classVal;
    const matchSubject = subjectVal === "all" || r.subjectId === subjectVal;
    const matchExam = examVal === "all" || r.examId === examVal;
    return matchClass && matchSubject && matchExam;
  });

  if (useRanking) {
    filteredResults.sort((a, b) => (Number(b.nilaiAkhir) || 0) - (Number(a.nilaiAkhir) || 0));
  } else {
    filteredResults.sort((a, b) => {
      const nameA = usersMap[a.studentUid]?.namaLengkap || "";
      const nameB = usersMap[b.studentUid]?.namaLengkap || "";
      return nameA.localeCompare(nameB);
    });
  }

  updateSummaryStats();
  renderMainReportTable(useRanking);
  renderClassRecapTable();
  renderSubjectRecapTable();
}

function updateSummaryStats() {
  const count = filteredResults.length;
  document.getElementById("repTotalParticipants").textContent = count;

  if (count === 0) {
    document.getElementById("repAvgScore").textContent = "0";
    document.getElementById("repMaxScore").textContent = "0";
    document.getElementById("repMinScore").textContent = "0";
    return;
  }

  const scores = filteredResults.map((r) => Number(r.nilaiAkhir) || 0);
  const sum = scores.reduce((acc, v) => acc + v, 0);
  const avg = (sum / count).toFixed(2);
  const max = Math.max(...scores).toFixed(2);
  const min = Math.min(...scores).toFixed(2);

  document.getElementById("repAvgScore").textContent = avg;
  document.getElementById("repMaxScore").textContent = max;
  document.getElementById("repMinScore").textContent = min;
}

function renderMainReportTable(useRanking) {
  const tbody = document.getElementById("reportsTableBody");
  if (filteredResults.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="14" style="text-align: center; padding: 24px;">
          Belum ada data hasil ujian yang sesuai dengan filter pilihan Anda.
        </td>
      </tr>`;
    return;
  }

  tbody.innerHTML = filteredResults
    .map((r, idx) => {
      const student = usersMap[r.studentUid] || {};
      const cls = classesMap[r.classId] || {};
      const subj = subjectsMap[r.subjectId] || {};
      const exam = examsMap[r.examId] || {};

      const rankDisplay = useRanking ? `<span class="badge badge-navy">#${idx + 1}</span>` : "-";
      const startStr = r.waktuMulai?.toDate ? r.waktuMulai.toDate().toLocaleString("id-ID") : "-";
      const endStr = r.waktuSelesai?.toDate ? r.waktuSelesai.toDate().toLocaleString("id-ID") : "-";
      const violCount = Number(r.jumlahPelanggaran || 0);
      const violBadge =
        violCount >= 3
          ? `<span class="badge badge-danger">${violCount}x (Serius)</span>`
          : violCount > 0
            ? `<span class="badge badge-warning">${violCount}x</span>`
            : `<span class="badge badge-success">0x</span>`;

      const scoreVal = Number(r.nilaiAkhir || 0).toFixed(2);
      const statusBadge =
        r.statusKoreksi === "perlu_koreksi_esai"
          ? `<br><span class="badge badge-warning" style="margin-top:4px;">Perlu Koreksi Esai</span>`
          : "";

      return `
        <tr>
          <td>${rankDisplay}</td>
          <td><strong>${escapeHtml(student.namaLengkap || r.studentUid)}</strong></td>
          <td>${escapeHtml(student.nomorInduk || "-")}</td>
          <td>${escapeHtml(cls.namaKelas || "-")}</td>
          <td>${escapeHtml(subj.namaMapel || "-")}</td>
          <td>${escapeHtml(exam.judulUjian || "-")}</td>
          <td>${r.jumlahSoal || 0}</td>
          <td style="color:#047857;font-weight:700;">${r.jawabanBenar || 0}</td>
          <td style="color:#B91C1C;font-weight:700;">${r.jawabanSalah || 0}</td>
          <td>
            <strong style="font-size:15px;color:var(--navy-900);">${scoreVal}</strong>
            ${statusBadge}
          </td>
          <td style="font-size:12px;">${startStr}</td>
          <td style="font-size:12px;">${endStr}</td>
          <td>${violBadge}</td>
          <td class="no-print">
            <button type="button" class="btn btn-primary btn-sm" onclick="window.openEssayGradingModal('${r.id}')">
              <i class="ri-edit-2-line"></i> Koreksi / Detail
            </button>
          </td>
        </tr>`;
    })
    .join("");
}

// Rekap Nilai Per Kelas
function renderClassRecapTable() {
  const tbody = document.getElementById("recapByClassTableBody");
  if (!tbody) return;

  const grouped = {};
  filteredResults.forEach((r) => {
    const cid = r.classId || "unknown";
    if (!grouped[cid]) grouped[cid] = [];
    grouped[cid].push(Number(r.nilaiAkhir) || 0);
  });

  const keys = Object.keys(grouped);
  if (keys.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:18px;">Belum ada data rekap kelas.</td></tr>`;
    return;
  }

  tbody.innerHTML = keys
    .map((cid) => {
      const scores = grouped[cid];
      const cls = classesMap[cid] || {};
      const avg = (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(2);
      const max = Math.max(...scores).toFixed(2);
      const min = Math.min(...scores).toFixed(2);
      return `
        <tr>
          <td><strong>${escapeHtml(cls.namaKelas || cid)}</strong></td>
          <td>${escapeHtml(cls.jurusan || "-")}</td>
          <td>${scores.length} Siswa</td>
          <td><strong>${avg}</strong></td>
          <td style="color:#047857;font-weight:700;">${max}</td>
          <td style="color:#B91C1C;font-weight:700;">${min}</td>
        </tr>`;
    })
    .join("");
}

// Rekap Nilai Per Mata Pelajaran
function renderSubjectRecapTable() {
  const tbody = document.getElementById("recapBySubjectTableBody");
  if (!tbody) return;

  const grouped = {};
  filteredResults.forEach((r) => {
    const sid = r.subjectId || "unknown";
    if (!grouped[sid]) grouped[sid] = [];
    grouped[sid].push(Number(r.nilaiAkhir) || 0);
  });

  const keys = Object.keys(grouped);
  if (keys.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:18px;">Belum ada data rekap mata pelajaran.</td></tr>`;
    return;
  }

  tbody.innerHTML = keys
    .map((sid) => {
      const scores = grouped[sid];
      const subj = subjectsMap[sid] || {};
      const avg = (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(2);
      const max = Math.max(...scores).toFixed(2);
      const min = Math.min(...scores).toFixed(2);
      return `
        <tr>
          <td><span class="badge badge-blue">${escapeHtml(subj.kodeMapel || "-")}</span></td>
          <td><strong>${escapeHtml(subj.namaMapel || sid)}</strong></td>
          <td>${scores.length} Peserta</td>
          <td><strong>${avg}</strong></td>
          <td style="color:#047857;font-weight:700;">${max}</td>
          <td style="color:#B91C1C;font-weight:700;">${min}</td>
        </tr>`;
    })
    .join("");
}

// ==========================================================================
// KOREKSI JAWABAN ESAI GURU & HITUNG ULANG NILAI AKHIR
// ==========================================================================
window.openEssayGradingModal = async (resultId) => {
  const resObj = allResults.find((r) => r.id === resultId);
  if (!resObj) return;
  activeGradingResult = resObj;
  activeEssayQuestions = [];

  const bodyEl = document.getElementById("essayGradingBody");
  bodyEl.innerHTML = `<div class="alert-box alert-info">Memuat lembar jawaban peserta didik...</div>`;
  openModal("essayGradingModal");

  try {
    const exam = examsMap[resObj.examId] || {};
    const ansSnap = await getDoc(doc(db, "exam_answers", resultId));
    const studentAnswers = ansSnap.exists() ? ansSnap.data().jawaban || {} : {};
    const existingEssayScores = resObj.essayScoresMap || {};

    for (const qId of exam.questionIds || []) {
      const qSnap = await getDoc(doc(db, "questions", qId));
      if (!qSnap.exists()) continue;
      const qData = qSnap.data();
      if (qData.tipeSoal === "esai") {
        const keySnap = await getDoc(doc(db, "questions", qId, "private", "answer_key"));
        activeEssayQuestions.push({
          id: qId,
          ...qData,
          pembahasan: keySnap.exists() ? keySnap.data().pembahasan || "" : "",
          studentAnswer: studentAnswers[qId] || "(Tidak dijawab)",
          givenScore: existingEssayScores[qId] !== undefined ? existingEssayScores[qId] : 0
        });
      }
    }

    const student = usersMap[resObj.studentUid] || {};
    let html = `
      <div class="alert-box alert-info">
        <div>
          <strong>Peserta:</strong> ${escapeHtml(student.namaLengkap || "-")} (${escapeHtml(student.nomorInduk || "-")})<br>
          <strong>Skor Soal Objektif:</strong> ${resObj.skorObjektif || 0} poin • <strong>Bobot Maksimal Ujian:</strong> ${resObj.totalBobotMaksimal || 0} poin
        </div>
      </div>`;

    if (activeEssayQuestions.length === 0) {
      html += `<p style="font-size:14px;color:var(--text-secondary);">Paket ujian ini tidak memiliki soal bertipe Esai. Klik tombol di bawah jika ingin menghitung ulang nilai berdasarkan bobot terbaru.</p>`;
    } else {
      html += activeEssayQuestions
        .map(
          (eq, i) => `
          <div style="border:1px solid var(--border-color);border-radius:12px;padding:16px;margin-bottom:14px;background:#F8FAFC;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <span class="badge badge-navy">Soal Esai #${i + 1}</span>
              <span class="badge badge-blue">Bobot Maksimal: ${eq.bobot}</span>
            </div>
            <p style="font-weight:700;color:var(--navy-900);margin-bottom:10px;white-space:pre-line;">${escapeHtml(eq.pertanyaan)}</p>
            <div style="background:#FFFFFF;border:1px solid #CBD5E1;border-radius:8px;padding:12px;margin-bottom:10px;">
              <small style="color:var(--text-muted);font-weight:700;">JAWABAN SISWA:</small>
              <p style="margin-top:4px;white-space:pre-line;color:var(--text-primary);">${escapeHtml(eq.studentAnswer)}</p>
            </div>
            ${eq.pembahasan
              ? `<p style="font-size:12.5px;color:#065F46;margin-bottom:10px;"><strong>Pedoman Penskoran Guru:</strong> ${escapeHtml(eq.pembahasan)}</p>`
              : ""
            }
            <div class="form-group" style="margin-bottom:0;max-width:240px;">
              <label>Input Skor Esai (0 s.d. ${eq.bobot})</label>
              <input type="number" class="form-control essay-score-input" data-qid="${eq.id}" min="0" max="${eq.bobot}" step="0.5" value="${eq.givenScore}" required />
            </div>
          </div>`
        )
        .join("");
    }

    bodyEl.innerHTML = html;
  } catch (err) {
    bodyEl.innerHTML = `<div class="alert-box alert-danger">Gagal memuat detail jawaban: ${escapeHtml(err.message)}</div>`;
  }
};

async function saveEssayGradesAndRecalculate() {
  if (!activeGradingResult) return;
  const btn = document.getElementById("btnSaveEssayGrades");
  btn.disabled = true;
  btn.textContent = "Menyimpan & Menghitung...";

  try {
    const essayScoresMap = {};
    let skorEsai = 0;
    let essayBenar = 0;
    let essaySalah = 0;

    document.querySelectorAll(".essay-score-input").forEach((inp) => {
      const qId = inp.dataset.qid;
      const maxBobot = parseFloat(inp.max) || 0;
      let val = parseFloat(inp.value);
      if (isNaN(val) || val < 0) val = 0;
      if (val > maxBobot) val = maxBobot;

      essayScoresMap[qId] = val;
      skorEsai += val;
      if (val >= maxBobot * 0.5 && val > 0) essayBenar++;
      else essaySalah++;
    });

    // Hitung ulang bagian objektif berdasarkan bobot terbaru soal
    const exam = examsMap[activeGradingResult.examId] || {};
    const ansSnap = await getDoc(doc(db, "exam_answers", activeGradingResult.id));
    const studentAnswers = ansSnap.exists() ? ansSnap.data().jawaban || {} : {};

    let totalBobotMaksimal = 0;
    let skorObjektif = 0;
    let objBenar = 0;
    let objSalah = 0;

    for (const qId of exam.questionIds || []) {
      const [qSnap, keySnap] = await Promise.all([
        getDoc(doc(db, "questions", qId)),
        getDoc(doc(db, "questions", qId, "private", "answer_key"))
      ]);
      if (!qSnap.exists()) continue;
      const qData = qSnap.data();
      const keyData = keySnap.exists() ? keySnap.data() : {};
      const bobot = Number(qData.bobot) || 1;
      totalBobotMaksimal += bobot;

      if (qData.tipeSoal === "esai") continue;

      const ans = studentAnswers[qId];
      let isCorrect = false;
      if (qData.tipeSoal === "pg" || qData.tipeSoal === "benar_salah") {
        isCorrect = typeof ans === "string" && ans.trim() === String(keyData.kunciJawaban || "").trim();
      } else if (qData.tipeSoal === "pg_kompleks") {
        const kArr = Array.isArray(keyData.kunciJawaban) ? [...new Set(keyData.kunciJawaban)] : [];
        const aArr = Array.isArray(ans) ? [...new Set(ans)] : [];
        isCorrect = kArr.length > 0 && kArr.length === aArr.length && kArr.every((k) => aArr.includes(k));
      } else if (qData.tipeSoal === "isian_singkat") {
        const normAns = typeof ans === "string" ? ans.trim().toLowerCase() : "";
        const vars = Array.isArray(keyData.variasiIsian)
          ? keyData.variasiIsian.map((v) => String(v).trim().toLowerCase())
          : [];
        isCorrect = normAns.length > 0 && vars.includes(normAns);
      }

      if (isCorrect) {
        skorObjektif += bobot;
        objBenar++;
      } else {
        objSalah++;
      }
    }

    const totalSkor = skorObjektif + skorEsai;
    const nilaiAkhir =
      totalBobotMaksimal > 0 ? Math.round(((totalSkor / totalBobotMaksimal) * 100) * 100) / 100 : 0;

    await updateDoc(doc(db, "exam_results", activeGradingResult.id), {
      totalBobotMaksimal,
      skorObjektif,
      skorEsai,
      essayScoresMap,
      jawabanBenar: objBenar + essayBenar,
      jawabanSalah: objSalah + essaySalah,
      nilaiAkhir,
      statusKoreksi: "selesai",
      gradedAt: serverTimestamp()
    });

    closeModal("essayGradingModal");
    await loadAllReportData();
  } catch (err) {
    alert("Gagal menyimpan nilai koreksi: " + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "Simpan Skor Esai & Hitung Ulang Nilai";
  }
}

// ==========================================================================
// EKSPOR LAPORAN KE CSV & EXCEL (.XLSX)
// ==========================================================================
function buildExportRows() {
  const useRanking = document.getElementById("toggleRankingCheck").checked;
  return filteredResults.map((r, idx) => {
    const student = usersMap[r.studentUid] || {};
    const cls = classesMap[r.classId] || {};
    const subj = subjectsMap[r.subjectId] || {};
    const exam = examsMap[r.examId] || {};
    return {
      Peringkat: useRanking ? idx + 1 : "-",
      "Nama Siswa": student.namaLengkap || r.studentUid,
      "NIS/NISN": student.nomorInduk || "-",
      Kelas: cls.namaKelas || "-",
      "Mata Pelajaran": subj.namaMapel || "-",
      "Nama Ujian": exam.judulUjian || "-",
      "Jumlah Soal": r.jumlahSoal || 0,
      "Jawaban Benar": r.jawabanBenar || 0,
      "Jawaban Salah": r.jawabanSalah || 0,
      "Nilai Akhir": Number(r.nilaiAkhir || 0),
      "Waktu Mulai": r.waktuMulai?.toDate ? r.waktuMulai.toDate().toLocaleString("id-ID") : "-",
      "Waktu Selesai": r.waktuSelesai?.toDate ? r.waktuSelesai.toDate().toLocaleString("id-ID") : "-",
      "Jumlah Pelanggaran": Number(r.jumlahPelanggaran || 0),
      "Status Koreksi": r.statusKoreksi === "selesai" ? "Selesai" : "Perlu Koreksi Esai"
    };
  });
}

function exportReportToCsv() {
  const rows = buildExportRows();
  if (rows.length === 0) {
    alert("Tidak ada data laporan untuk diunduh.");
    return;
  }

  const headers = Object.keys(rows[0]);
  const csvLines = [
    headers.join(","),
    ...rows.map((row) =>
      headers.map((h) => `"${String(row[h] ?? "").replace(/"/g, '""')}"`).join(",")
    )
  ];

  const bom = "\uFEFF";
  const blob = new Blob([bom + csvLines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `Laporan_Nilai_E-EXAM_SMKN1Jonggat_${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
}

function exportReportToExcel() {
  const rows = buildExportRows();
  if (rows.length === 0) {
    alert("Tidak ada data laporan untuk diunduh.");
    return;
  }

  if (typeof window.XLSX === "undefined") {
    alert("Pustaka Excel sedang dimuat, silakan coba beberapa detik lagi atau gunakan Unduh CSV.");
    return;
  }

  const wb = window.XLSX.utils.book_new();
  const wsMain = window.XLSX.utils.json_to_sheet(rows);
  window.XLSX.utils.book_append_sheet(wb, wsMain, "Hasil Ujian Siswa");

  window.XLSX.writeFile(
    wb,
    `Laporan_Nilai_E-EXAM_SMKN1Jonggat_${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}

// ==========================================================================
// BAGIAN B: HALAMAN HASIL UJIAN SISWA (HASIL-UJIAN.HTML)
// ==========================================================================
async function initStudentResultsPage() {
  const tbody = document.getElementById("studentResultsTableBody");
  if (!tbody) return;

  try {
    if (!currentUser.classId) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:24px;">Data kelas Anda belum diatur.</td></tr>`;
      return;
    }

    // Ambil ujian kelas siswa berstatus aktif & selesai secara terpisah agar lolos aturan Firestore
    const [aktifExamsSnap, selesaiExamsSnap, subjectsSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, "exams"),
          where("status", "==", "aktif"),
          where("classIds", "array-contains", currentUser.classId)
        )
      ),
      getDocs(
        query(
          collection(db, "exams"),
          where("status", "==", "selesai"),
          where("classIds", "array-contains", currentUser.classId)
        )
      ).catch(() => ({ forEach: () => { } })),
      getDocs(collection(db, "subjects"))
    ]);

    const subMap = {};
    subjectsSnap.forEach((d) => (subMap[d.id] = d.data().namaMapel));

    const publishedExams = [];
    const addIfPublished = (d) => {
      const data = d.data();
      if (data.tampilkanNilai === true) {
        publishedExams.push({ id: d.id, ...data });
      }
    };
    aktifExamsSnap.forEach(addIfPublished);
    selesaiExamsSnap.forEach(addIfPublished);

    if (publishedExams.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6" style="text-align: center; padding: 24px; color: var(--text-muted);">
            Belum ada hasil ujian yang dipublikasikan oleh Guru atau Administrator.
          </td>
        </tr>`;
      return;
    }

    let rowsHtml = "";
    let readErrors = [];
    for (const ex of publishedExams) {
      const resultDocId = `${ex.id}_${currentUser.uid}`;
      try {
        const resSnap = await getDoc(doc(db, "exam_results", resultDocId));
        if (!resSnap.exists()) continue;
        const r = resSnap.data();
        const dateStr = r.waktuSelesai?.toDate
          ? r.waktuSelesai.toDate().toLocaleDateString("id-ID", {
            day: "2-digit",
            month: "long",
            year: "numeric"
          })
          : "-";

        const isPendingEssay = r.statusKoreksi === "perlu_koreksi_esai";
        const statusBadge = isPendingEssay
          ? `<span class="badge badge-warning">Menunggu Koreksi Esai</span>`
          : `<span class="badge badge-success">Nilai Final</span>`;

        rowsHtml += `
          <tr>
            <td><strong>${escapeHtml(subMap[ex.subjectId] || "-")}</strong></td>
            <td>${escapeHtml(ex.judulUjian)}</td>
            <td>${dateStr}</td>
            <td>
              <span style="color:#047857;font-weight:700;">${r.jawabanBenar || 0} Benar</span> /
              <span style="color:#B91C1C;font-weight:700;">${r.jawabanSalah || 0} Salah</span>
            </td>
            <td>${statusBadge}</td>
            <td><strong style="font-size:17px;color:var(--navy-900);">${Number(r.nilaiAkhir || 0).toFixed(2)}</strong></td>
          </tr>`;
      } catch (readErr) {
        console.error("Gagal membaca dokumen hasil ujian:", resultDocId, readErr);
        readErrors.push(readErr.message);
      }
    }

    if (!rowsHtml && readErrors.length > 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6" style="text-align: center; padding: 24px; color: var(--danger);">
            Gagal membaca data nilai dari server: ${escapeHtml(readErrors[0])}
          </td>
        </tr>`;
      return;
    }

    tbody.innerHTML =
      rowsHtml ||
      `<tr><td colspan="6" style="text-align:center;padding:24px;color:var(--text-muted);">Belum ada riwayat nilai ujian yang tersedia untuk ditampilkan.</td></tr>`;
  } catch (err) {
    console.error("Gagal memuat hasil ujian siswa:", err);
    tbody.innerHTML = `<tr><td colspan="6" style="color:var(--danger);padding:24px;">Gagal memuat data: ${escapeHtml(err.message)}</td></tr>`;
  }
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}