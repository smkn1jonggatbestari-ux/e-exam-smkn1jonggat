// ==========================================================================
// E-EXAM SMKN 1 JONGGAT - EXAM PACKAGE MANAGER, SORTING & MONITORING MODULE
// Dikembangkan oleh Sahroni
// ==========================================================================

import { db } from "./firebase-config.js";
import { openModal, closeModal } from "./ui-layout.js";
import {
  collection,
  doc,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  Timestamp,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

let currentUser = null;
let cachedSubjects = [];
let cachedClasses = [];
let cachedBanks = [];
let cachedExams = [];
let selectedBankQuestionList = [];

// State untuk Monitoring Real-Time
let currentMonitoringExamId = null;
let cachedMonitoringEntries = [];

document.addEventListener("app:userReady", async (e) => {
  currentUser = e.detail;

  const rawPage = window.location.pathname.split("/").pop() || "";
  const page = rawPage.endsWith(".html") ? rawPage : `${rawPage}.html`;

  if (page === "ujian.html") {
    await initUjianPage();
  } else if (page === "dashboard-guru.html") {
    await initGuruDashboard();
  }
});

// ==========================================================================
// A. DASHBOARD GURU (ISOLASI STATISTIK & DATA PER GURU)
// ==========================================================================
async function initGuruDashboard() {
  try {
    const isGuru = currentUser.role === "guru";

    const banksQuery = isGuru
      ? query(collection(db, "question_banks"), where("createdBy", "==", currentUser.uid))
      : collection(db, "question_banks");

    const questionsQuery = isGuru
      ? query(collection(db, "questions"), where("createdBy", "==", currentUser.uid))
      : collection(db, "questions");

    const examsQuery = isGuru
      ? query(collection(db, "exams"), where("createdBy", "==", currentUser.uid))
      : collection(db, "exams");

    const [banksSnap, questionsSnap, examsSnap, subjectsSnap, classesSnap] = await Promise.all([
      getDocs(banksQuery),
      getDocs(questionsQuery),
      getDocs(examsQuery),
      getDocs(collection(db, "subjects")),
      getDocs(collection(db, "classes"))
    ]);

    const myBankIds = new Set();
    banksSnap.forEach((d) => {
      myBankIds.add(d.id);
    });

    let totalButir = 0;
    questionsSnap.forEach((d) => {
      const qData = d.data();
      if (!qData.bankId || myBankIds.has(qData.bankId)) {
        totalButir++;
      }
    });

    const subjectMap = {};
    subjectsSnap.forEach((d) => (subjectMap[d.id] = d.data().namaMapel));

    const classMap = {};
    classesSnap.forEach((d) => (classMap[d.id] = d.data().namaKelas));

    const myExamIds = [];
    const examMap = {};
    const examList = [];

    examsSnap.forEach((d) => {
      const ex = { id: d.id, ...d.data() };
      myExamIds.push(d.id);
      examMap[d.id] = ex;
      examList.push(ex);
    });

    // Urutkan daftar ujian di Dashboard Guru berdasarkan jadwal terbaru
    examList.sort((a, b) => {
      const startA = a.waktuMulai?.toMillis ? a.waktuMulai.toMillis() : 0;
      const startB = b.waktuMulai?.toMillis ? b.waktuMulai.toMillis() : 0;
      return startB - startA;
    });

    let activeExamRows = "";
    examList.forEach((ex) => {
      const kelasNames = (ex.classIds || []).map((cid) => classMap[cid] || cid).join(", ");
      const statusBadge =
        ex.status === "aktif"
          ? "badge-success"
          : ex.status === "draft"
            ? "badge-warning"
            : "badge-navy";

      activeExamRows += `
        <tr>
          <td><strong>${escapeHtml(ex.judulUjian)}</strong></td>
          <td>${escapeHtml(subjectMap[ex.subjectId] || "-")}</td>
          <td>${escapeHtml(kelasNames || "-")}</td>
          <td>${ex.durasiMenit} Menit</td>
          <td><code>${ex.pakaiToken ? escapeHtml(ex.token) : "Tanpa Token"}</code></td>
          <td><span class="badge ${statusBadge}">${escapeHtml((ex.status || "").toUpperCase())}</span></td>
        </tr>`;
    });

    document.getElementById("guruStatBankSoal").textContent = banksSnap.size;
    document.getElementById("guruStatTotalButir").textContent = totalButir;
    document.getElementById("guruStatUjian").textContent = examsSnap.size;

    const examsTbody = document.getElementById("guruActiveExamsTableBody");
    examsTbody.innerHTML =
      activeExamRows ||
      `<tr><td colspan="6" style="text-align:center;padding:20px;">Belum ada paket ujian yang dibuat.</td></tr>`;

    // Antrean Koreksi Esai
    const resultsSnap = await getDocs(
      query(collection(db, "exam_results"), where("statusKoreksi", "==", "perlu_koreksi_esai"))
    );
    const usersSnap = await getDocs(collection(db, "users"));
    const userMap = {};
    usersSnap.forEach((d) => (userMap[d.id] = d.data()));

    let queueRows = "";
    let queueCount = 0;
    resultsSnap.forEach((d) => {
      const r = d.data();
      if (isGuru && !myExamIds.includes(r.examId)) return;
      queueCount++;
      const student = userMap[r.studentUid] || {};
      const exam = examMap[r.examId] || {};
      queueRows += `
        <tr>
          <td><strong>${escapeHtml(student.namaLengkap || r.studentUid)}</strong></td>
          <td>${escapeHtml(classMap[r.classId] || "-")}</td>
          <td>${escapeHtml(subjectMap[r.subjectId] || "-")}</td>
          <td>${escapeHtml(exam.judulUjian || "-")}</td>
          <td><span class="badge badge-warning">Menunggu Koreksi Esai</span></td>
          <td><a href="laporan.html" class="btn btn-primary btn-sm">Nilai Sekarang</a></td>
        </tr>`;
    });

    document.getElementById("guruStatPerluKoreksi").textContent = queueCount;
    document.getElementById("essayQueueTableBody").innerHTML =
      queueRows ||
      `<tr><td colspan="6" style="text-align:center;padding:20px;">Tidak ada jawaban esai yang menunggu koreksi.</td></tr>`;
  } catch (err) {
    console.error("Gagal memuat Dashboard Guru:", err);
  }
}

// ==========================================================================
// B. MANAJEMEN PAKET UJIAN, PENGURUTAN & MONITORING SESI
// ==========================================================================
function setupExamSortControl() {
  const filterStatusEl = document.getElementById("filterExamStatus");
  if (!filterStatusEl || document.getElementById("sortExamBy")) return;

  // Bungkus kedua dropdown dalam satu grup horizontal agar sejajar ke samping
  const groupWrap = document.createElement("div");
  groupWrap.id = "examFilterSortGroup";
  groupWrap.style.cssText = "display: flex; flex-wrap: wrap; gap: 10px; align-items: center;";

  filterStatusEl.parentNode.insertBefore(groupWrap, filterStatusEl);
  groupWrap.appendChild(filterStatusEl);

  if (!filterStatusEl.style.width) {
    filterStatusEl.style.width = "auto";
  }

  const sortSelect = document.createElement("select");
  sortSelect.id = "sortExamBy";
  sortSelect.className = filterStatusEl.className || "form-control";
  sortSelect.style.width = "auto";
  sortSelect.style.minWidth = "215px";
  sortSelect.style.maxWidth = "100%";
  sortSelect.innerHTML = `
    <option value="jadwal_desc">Urutkan: Jadwal Terbaru</option>
    <option value="jadwal_asc">Urutkan: Jadwal Terlama (Kronologis)</option>
    <option value="dibuat_desc">Urutkan: Baru Dibuat</option>
    <option value="nama_asc">Urutkan: Nama Ujian (A - Z)</option>
    <option value="kelas_asc">Urutkan: Kelas Target (A - Z)</option>
  `;

  groupWrap.appendChild(sortSelect);
  sortSelect.addEventListener("change", renderExamsTable);
}

async function initUjianPage() {
  try {
    setupExamSortControl();

    const isGuru = currentUser.role === "guru";
    const banksQuery = isGuru
      ? query(collection(db, "question_banks"), where("createdBy", "==", currentUser.uid))
      : collection(db, "question_banks");

    const [subSnap, clsSnap, bankSnap] = await Promise.all([
      getDocs(collection(db, "subjects")),
      getDocs(collection(db, "classes")),
      getDocs(banksQuery)
    ]);

    cachedSubjects = [];
    subSnap.forEach((d) => cachedSubjects.push({ id: d.id, ...d.data() }));
    cachedSubjects.sort((a, b) => (a.namaMapel || "").localeCompare(b.namaMapel || ""));

    cachedClasses = [];
    clsSnap.forEach((d) => cachedClasses.push({ id: d.id, ...d.data() }));
    cachedClasses.sort((a, b) => (a.namaKelas || "").localeCompare(b.namaKelas || ""));

    cachedBanks = [];
    bankSnap.forEach((d) => cachedBanks.push({ id: d.id, ...d.data() }));
    cachedBanks.sort((a, b) => (a.judulBank || "").localeCompare(b.judulBank || ""));

    document.getElementById("examSubjectId").innerHTML =
      `<option value="">-- Pilih Mata Pelajaran --</option>` +
      cachedSubjects
        .map((s) => `<option value="${s.id}">${escapeHtml(s.kodeMapel)} — ${escapeHtml(s.namaMapel)}</option>`)
        .join("");

    document.getElementById("examClassIds").innerHTML = cachedClasses
      .map((c) => `<option value="${c.id}">${escapeHtml(c.namaKelas)} — ${escapeHtml(c.jurusan)}</option>`)
      .join("");

    const bankSelect = document.getElementById("examBankId");
    bankSelect.innerHTML =
      `<option value="">-- Pilih Sumber Bank Soal --</option>` +
      cachedBanks
        .map((b) => `<option value="${b.id}">${escapeHtml(b.judulBank)} (${b.jumlahSoal || 0} Soal)</option>`)
        .join("");

    bankSelect.addEventListener("change", async () => {
      await loadBankQuestionsForExamPicker(bankSelect.value, null);
    });

    const btnSelectAll = document.getElementById("btnSelectAllBankQuestions");
    if (btnSelectAll) {
      btnSelectAll.addEventListener("click", () => {
        const checks = document.querySelectorAll(".exam-q-picker");
        const allChecked = Array.from(checks).every((c) => c.checked);
        checks.forEach((c) => (c.checked = !allChecked));
      });
    }

    document.getElementById("filterExamStatus").addEventListener("change", renderExamsTable);

    const openCreateExamModal = () => {
      document.getElementById("editExamId").value = "";
      document.getElementById("examModalTitle").textContent = "Konfigurasi Paket Ujian Baru";
      document.getElementById("examForm").reset();
      document.getElementById("examDurasi").value = 90;
      document.getElementById("examToken").value = generateRandomToken();
      document.getElementById("examPakaiToken").checked = true;
      document.getElementById("examAcakSoal").checked = true;
      document.getElementById("examAcakOpsi").checked = true;
      document.getElementById("examQuestionChecklist").innerHTML =
        `<p style="font-size:12.5px;color:var(--text-muted);">Pilih Bank Soal terlebih dahulu untuk memilih butir soal.</p>`;
    };

    document.getElementById("btnOpenExamModal").addEventListener("click", openCreateExamModal);

    // Simpan Paket Ujian
    document.getElementById("examForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const editId = document.getElementById("editExamId").value;
      const judulUjian = document.getElementById("examJudul").value.trim();
      const subjectId = document.getElementById("examSubjectId").value;
      const bankId = document.getElementById("examBankId").value;
      const classIds = Array.from(document.getElementById("examClassIds").selectedOptions).map(
        (opt) => opt.value
      );
      const mulaiVal = document.getElementById("examMulai").value;
      const selesaiVal = document.getElementById("examSelesai").value;
      const durasiMenit = parseInt(document.getElementById("examDurasi").value, 10) || 60;
      const pakaiToken = document.getElementById("examPakaiToken").checked;
      let token = document.getElementById("examToken").value.trim().toUpperCase();
      if (pakaiToken && !token) {
        token = generateRandomToken();
      }

      const questionIds = Array.from(document.querySelectorAll(".exam-q-picker:checked")).map(
        (cb) => cb.value
      );

      if (classIds.length === 0) {
        alert("Pilih minimal satu kelas target ujian.");
        return;
      }
      if (questionIds.length === 0) {
        alert("Pilih minimal satu butir soal dari Bank Soal untuk ujian ini.");
        return;
      }

      const payload = {
        judulUjian,
        subjectId,
        bankId,
        classIds,
        waktuMulai: Timestamp.fromDate(new Date(mulaiVal)),
        waktuSelesai: Timestamp.fromDate(new Date(selesaiVal)),
        durasiMenit,
        token,
        pakaiToken,
        acakSoal: document.getElementById("examAcakSoal").checked,
        acakOpsi: document.getElementById("examAcakOpsi").checked,
        tampilkanNilai: document.getElementById("examTampilkanNilai").checked,
        kebijakanPelanggaran: document.getElementById("examKebijakan").value,
        status: document.getElementById("examStatus").value,
        questionIds,
        updatedAt: serverTimestamp()
      };

      try {
        if (editId) {
          await updateDoc(doc(db, "exams", editId), payload);
        } else {
          await addDoc(collection(db, "exams"), {
            ...payload,
            createdBy: currentUser.uid,
            createdAt: serverTimestamp()
          });
        }
        closeModal("examModal");
        await loadExams();
      } catch (err) {
        alert("Gagal menyimpan paket ujian: " + err.message);
      }
    });

    await loadExams();

    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get("action") === "new" || urlParams.get("new") === "1" || window.location.hash === "#new") {
      openCreateExamModal();
      openModal("examModal");
    }
  } catch (err) {
    console.error("Gagal memuat halaman Manajemen Ujian:", err);
    const tbody = document.getElementById("examsTableBody");
    if (tbody) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" style="text-align: center; padding: 24px; color: #dc2626;">
            Gagal memuat daftar paket ujian: ${escapeHtml(err.message)}
          </td>
        </tr>`;
    }
  }
}

async function loadBankQuestionsForExamPicker(bankId, preselectedIds) {
  const container = document.getElementById("examQuestionChecklist");
  if (!bankId) {
    container.innerHTML = `<p style="font-size:12.5px;color:var(--text-muted);">Pilih Bank Soal terlebih dahulu.</p>`;
    return;
  }

  container.innerHTML = `<p style="font-size:12.5px;">Memuat daftar soal...</p>`;
  const qSnap = await getDocs(query(collection(db, "questions"), where("bankId", "==", bankId)));
  selectedBankQuestionList = [];
  qSnap.forEach((d) => selectedBankQuestionList.push({ id: d.id, ...d.data() }));

  if (selectedBankQuestionList.length === 0) {
    container.innerHTML = `<p style="font-size:12.5px;color:var(--danger);">Bank soal ini belum memiliki butir soal.</p>`;
    return;
  }

  container.innerHTML = selectedBankQuestionList
    .map((q, idx) => {
      const checked = preselectedIds ? preselectedIds.includes(q.id) : true;
      return `
        <label style="display:flex;align-items:flex-start;gap:8px;padding:8px;border-bottom:1px solid #E2E8F0;cursor:pointer;font-size:13px;">
          <input type="checkbox" class="exam-q-picker" value="${q.id}" ${checked ? "checked" : ""} style="margin-top:3px;" />
          <span><strong>#${idx + 1}</strong> [${q.tipeSoal.toUpperCase()} • Bobot ${q.bobot}] ${escapeHtml(q.pertanyaan.substring(0, 110))}...</span>
        </label>`;
    })
    .join("");
}

async function loadExams() {
  const qRef =
    currentUser.role === "guru"
      ? query(collection(db, "exams"), where("createdBy", "==", currentUser.uid))
      : collection(db, "exams");

  const snap = await getDocs(qRef);
  cachedExams = [];
  snap.forEach((d) => cachedExams.push({ id: d.id, ...d.data() }));
  renderExamsTable();
}

function renderExamsTable() {
  const tbody = document.getElementById("examsTableBody");
  const filterStatus = document.getElementById("filterExamStatus").value;
  const sortMode = document.getElementById("sortExamBy")?.value || "jadwal_desc";

  const subjectMap = {};
  cachedSubjects.forEach((s) => (subjectMap[s.id] = s.namaMapel));

  const classMap = {};
  cachedClasses.forEach((c) => (classMap[c.id] = c.namaKelas));

  const filtered = cachedExams.filter(
    (ex) => filterStatus === "all" || ex.status === filterStatus
  );

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" style="text-align: center; padding: 24px;">
          Belum ada paket ujian yang ditemukan. Klik "+ Buat Paket Ujian Baru" untuk membuat jadwal.
        </td>
      </tr>`;
    return;
  }

  const sorted = [...filtered].sort((a, b) => {
    const startA = a.waktuMulai?.toMillis ? a.waktuMulai.toMillis() : 0;
    const startB = b.waktuMulai?.toMillis ? b.waktuMulai.toMillis() : 0;
    const createdA = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
    const createdB = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;

    if (sortMode === "jadwal_asc") {
      return startA - startB;
    }
    if (sortMode === "dibuat_desc") {
      return createdB - createdA;
    }
    if (sortMode === "nama_asc") {
      return (a.judulUjian || "").localeCompare(b.judulUjian || "", "id");
    }
    if (sortMode === "kelas_asc") {
      const kelasA = (a.classIds || []).map((id) => classMap[id] || id).join(", ");
      const kelasB = (b.classIds || []).map((id) => classMap[id] || id).join(", ");
      return kelasA.localeCompare(kelasB, "id");
    }
    return startB - startA;
  });

  tbody.innerHTML = sorted
    .map((ex) => {
      const kelasNames = (ex.classIds || []).map((id) => classMap[id] || id).join(", ");
      const mulaiStr = ex.waktuMulai?.toDate ? ex.waktuMulai.toDate().toLocaleString("id-ID") : "-";
      const selesaiStr = ex.waktuSelesai?.toDate ? ex.waktuSelesai.toDate().toLocaleString("id-ID") : "-";
      const statusBadge =
        ex.status === "aktif"
          ? "badge-success"
          : ex.status === "draft"
            ? "badge-warning"
            : "badge-navy";

      return `
        <tr>
          <td>
            <strong>${escapeHtml(ex.judulUjian)}</strong><br>
            <small style="color:var(--text-muted);">${(ex.questionIds || []).length} Soal • Nilai: ${ex.tampilkanNilai ? "Publik" : "Tertutup"}</small>
          </td>
          <td>${escapeHtml(subjectMap[ex.subjectId] || "-")}</td>
          <td>${escapeHtml(kelasNames)}</td>
          <td style="font-size:12px;">Mulai: ${mulaiStr}<br>Selesai: ${selesaiStr}</td>
          <td>
            ${ex.durasiMenit} Menit<br>
            <span class="badge badge-blue">${ex.pakaiToken ? escapeHtml(ex.token) : "Bebas Token"}</span>
          </td>
          <td><span class="badge ${statusBadge}">${escapeHtml((ex.status || "").toUpperCase())}</span></td>
          <td>
            <div style="display:flex;flex-wrap:wrap;gap:6px;">
              <button type="button" class="btn btn-cyan btn-sm" onclick="window.openExamMonitoring('${ex.id}')">
                <i class="ri-radar-line"></i> Pantau
              </button>
              <button type="button" class="btn btn-outline btn-sm" onclick="window.togglePublishResult('${ex.id}', ${!!ex.tampilkanNilai})">
                ${ex.tampilkanNilai ? "Sembunyikan Nilai" : "Publikasi Nilai"}
              </button>
              <button type="button" class="btn btn-outline btn-sm" onclick="window.editExamItem('${ex.id}')">
                <i class="ri-edit-line"></i>
              </button>
              <button type="button" class="btn btn-danger btn-sm" onclick="window.deleteExamItem('${ex.id}', '${escapeHtml(ex.judulUjian)}')">
                <i class="ri-delete-bin-line"></i>
              </button>
            </div>
          </td>
        </tr>`;
    })
    .join("");
}

window.editExamItem = async (examId) => {
  const ex = cachedExams.find((item) => item.id === examId);
  if (!ex) return;

  document.getElementById("editExamId").value = ex.id;
  document.getElementById("examModalTitle").textContent = "Edit Konfigurasi Paket Ujian";
  document.getElementById("examJudul").value = ex.judulUjian;
  document.getElementById("examSubjectId").value = ex.subjectId;
  document.getElementById("examBankId").value = ex.bankId || "";

  const classSelect = document.getElementById("examClassIds");
  Array.from(classSelect.options).forEach((opt) => {
    opt.selected = (ex.classIds || []).includes(opt.value);
  });

  if (ex.waktuMulai?.toDate) {
    document.getElementById("examMulai").value = toLocalDatetimeInput(ex.waktuMulai.toDate());
  }
  if (ex.waktuSelesai?.toDate) {
    document.getElementById("examSelesai").value = toLocalDatetimeInput(ex.waktuSelesai.toDate());
  }

  document.getElementById("examDurasi").value = ex.durasiMenit || 90;
  document.getElementById("examToken").value = ex.token || "";
  document.getElementById("examKebijakan").value = ex.kebijakanPelanggaran || "peringatan_tandai";
  document.getElementById("examStatus").value = ex.status || "aktif";
  document.getElementById("examPakaiToken").checked = !!ex.pakaiToken;
  document.getElementById("examAcakSoal").checked = !!ex.acakSoal;
  document.getElementById("examAcakOpsi").checked = !!ex.acakOpsi;
  document.getElementById("examTampilkanNilai").checked = !!ex.tampilkanNilai;

  await loadBankQuestionsForExamPicker(ex.bankId, ex.questionIds || []);
  openModal("examModal");
};

window.togglePublishResult = async (examId, currentPublish) => {
  try {
    await updateDoc(doc(db, "exams", examId), {
      tampilkanNilai: !currentPublish
    });
    await loadExams();
  } catch (err) {
    alert("Gagal mengubah status publikasi nilai: " + err.message);
  }
};

window.deleteExamItem = async (examId, judul) => {
  if (!confirm(`Hapus paket ujian "${judul}"?`)) return;
  try {
    await deleteDoc(doc(db, "exams", examId));
    await loadExams();
  } catch (err) {
    alert("Gagal menghapus paket ujian: " + err.message);
  }
};

// ==========================================================================
// C. MONITORING SESI PESERTA UJIAN REAL-TIME (PENCARIAN & STATISTIK LOGIN)
// ==========================================================================
function ensureMonitoringControls(tbody) {
  if (!tbody || document.getElementById("monitoringControlBar")) return;

  const tableEl = tbody.closest("table");
  if (!tableEl) return;

  const insertTarget =
    tableEl.parentElement && tableEl.parentElement.classList.contains("table-responsive")
      ? tableEl.parentElement
      : tableEl;

  const controlBar = document.createElement("div");
  controlBar.id = "monitoringControlBar";
  controlBar.style.cssText =
    "display:flex;flex-direction:column;gap:12px;margin-bottom:14px;padding:12px 14px;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;";

  controlBar.innerHTML = `
    <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(140px, 1fr));gap:10px;">
      <div style="background:#FFFFFF;border:1px solid #DBEAFE;border-left:4px solid #2563EB;border-radius:8px;padding:8px 12px;">
        <div style="font-size:11.5px;color:#64748B;font-weight:600;">Sudah Login</div>
        <div id="monStatTotalLogin" style="font-size:20px;font-weight:700;color:#1E3A8A;line-height:1.25;">0</div>
      </div>
      <div style="background:#FFFFFF;border:1px solid #FEF3C7;border-left:4px solid #D97706;border-radius:8px;padding:8px 12px;">
        <div style="font-size:11.5px;color:#64748B;font-weight:600;">Sedang Mengerjakan</div>
        <div id="monStatInProgress" style="font-size:20px;font-weight:700;color:#B45309;line-height:1.25;">0</div>
      </div>
      <div style="background:#FFFFFF;border:1px solid #D1FAE5;border-left:4px solid #059669;border-radius:8px;padding:8px 12px;">
        <div style="font-size:11.5px;color:#64748B;font-weight:600;">Selesai (Submitted)</div>
        <div id="monStatSubmitted" style="font-size:20px;font-weight:700;color:#047857;line-height:1.25;">0</div>
      </div>
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
      <input
        type="text"
        id="monitoringSearchInput"
        class="form-control"
        placeholder="Cari nama siswa atau NISN..."
        style="flex:1 1 220px;min-width:190px;margin:0;"
      />
      <select
        id="monitoringStatusFilter"
        class="form-control"
        style="width:auto;min-width:185px;margin:0;"
      >
        <option value="all">Semua Status Peserta</option>
        <option value="submitted">Selesai (Submitted)</option>
        <option value="in_progress">Sedang Mengerjakan</option>
        <option value="locked">Terkunci / Pelanggaran</option>
      </select>
      <button
        type="button"
        id="btnRefreshMonitoring"
        class="btn btn-outline btn-sm"
        style="white-space:nowrap;height:38px;"
        title="Muat ulang jumlah peserta terbaru"
      >
        <i class="ri-refresh-line"></i> Refresh
      </button>
    </div>
  `;

  insertTarget.parentNode.insertBefore(controlBar, insertTarget);

  document
    .getElementById("monitoringSearchInput")
    .addEventListener("input", renderMonitoringTable);
  document
    .getElementById("monitoringStatusFilter")
    .addEventListener("change", renderMonitoringTable);
  document.getElementById("btnRefreshMonitoring").addEventListener("click", () => {
    if (currentMonitoringExamId) {
      window.openExamMonitoring(currentMonitoringExamId);
    }
  });
}

function renderMonitoringTable() {
  const tbody = document.getElementById("monitoringTableBody");
  if (!tbody) return;

  const keyword = (document.getElementById("monitoringSearchInput")?.value || "")
    .trim()
    .toLowerCase();
  const statusFilter = document.getElementById("monitoringStatusFilter")?.value || "all";

  if (cachedMonitoringEntries.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;padding:20px;">Belum ada siswa yang memulai sesi pada ujian ini.</td></tr>`;
    return;
  }

  const filtered = cachedMonitoringEntries.filter((item) => {
    const matchText =
      !keyword ||
      item.studentName.toLowerCase().includes(keyword) ||
      item.nomorInduk.toLowerCase().includes(keyword);

    let matchStatus = true;
    if (statusFilter === "submitted") {
      matchStatus = item.status === "submitted";
    } else if (statusFilter === "in_progress") {
      matchStatus = item.status === "in_progress";
    } else if (statusFilter === "locked") {
      matchStatus = item.status === "locked" || item.status === "flagged";
    }

    return matchText && matchStatus;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;padding:20px;color:var(--text-muted);">Tidak ada peserta yang cocok dengan pencarian "${escapeHtml(keyword)}".</td></tr>`;
    return;
  }

  const isAdmin = currentUser?.role === "admin";
  let rows = "";

  filtered.forEach((item) => {
    const encodedName = encodeURIComponent(item.studentName);
    const statusBadge =
      item.status === "submitted"
        ? "badge-success"
        : item.status === "locked" || item.status === "flagged"
          ? "badge-danger"
          : "badge-blue";

    const isSubmitted = item.status === "submitted";
    const isLockedSession = item.status === "locked" || item.status === "flagged";

    const deviceInfoText = isSubmitted
      ? ""
      : item.hasDeviceLock
        ? `<br><small style="color:var(--text-muted);"><i class="ri-smartphone-line"></i> Terkunci di 1 perangkat</small>`
        : `<br><small style="color:#047857;"><i class="ri-check-line"></i> Bebas pindah HP</small>`;

    let actionButtons = "";
    if (isSubmitted) {
      actionButtons = isAdmin
        ? `<div style="display:flex;align-items:center;flex-wrap:wrap;gap:6px;">
            <span style="font-size:12px;color:#047857;font-weight:600;">Selesai</span>
            <button type="button" class="btn btn-outline btn-sm" style="border-color:#0284c7;color:#0369a1;"
              onclick="window.reopenStudentExam('${item.sessionId}', '${item.examId}', '${item.studentUid}', '${encodedName}')"
              title="Buka kembali sesi agar siswa dapat melanjutkan nomor yang belum dijawab">
              <i class="ri-play-circle-line"></i> Buka Lagi Ujian
            </button>
          </div>`
        : `<span style="font-size:12px;color:#047857;font-weight:600;">Selesai</span>`;
    } else {
      const unlockBtn = isLockedSession
        ? `<button type="button" class="btn btn-primary btn-sm" onclick="window.unlockStudentSession('${item.sessionId}', '${item.examId}')">
            <i class="ri-lock-unlock-line"></i> Buka Kunci Sesi
           </button>`
        : "";

      const resetDeviceBtn = `
        <button type="button" class="btn btn-outline btn-sm" style="border-color:#d97706;color:#b45309;"
          onclick="window.resetStudentDevice('${item.sessionId}', '${item.examId}', '${encodedName}')"
          title="Lepas kunci HP lama agar siswa bisa lanjut di HP/browser lain">
          <i class="ri-smartphone-line"></i> Reset Perangkat
        </button>`;

      actionButtons = `<div style="display:flex;flex-wrap:wrap;gap:6px;">${unlockBtn}${resetDeviceBtn}</div>`;
    }

    rows += `
      <tr>
        <td><strong>${escapeHtml(item.studentName)}</strong><br><small>${escapeHtml(item.nomorInduk)}</small></td>
        <td>${item.startStr}</td>
        <td>
          <span class="badge ${statusBadge}">${escapeHtml(item.status.toUpperCase())}</span>
          ${deviceInfoText}
        </td>
        <td><strong>${item.violationCount}x</strong></td>
        <td>${actionButtons}</td>
      </tr>`;
  });

  tbody.innerHTML = rows;
}

window.openExamMonitoring = async (examId) => {
  const tbody = document.getElementById("monitoringTableBody");
  ensureMonitoringControls(tbody);

  const isSwitchingExam = currentMonitoringExamId !== examId;
  currentMonitoringExamId = examId;

  if (isSwitchingExam) {
    const searchInput = document.getElementById("monitoringSearchInput");
    const statusFilter = document.getElementById("monitoringStatusFilter");
    if (searchInput) searchInput.value = "";
    if (statusFilter) statusFilter.value = "all";
  }

  tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;padding:20px;">Memuat sesi peserta ujian...</td></tr>`;
  openModal("monitoringModal");

  try {
    const [sessionsSnap, usersSnap] = await Promise.all([
      getDocs(query(collection(db, "exam_sessions"), where("examId", "==", examId))),
      getDocs(collection(db, "users"))
    ]);

    const userMap = {};
    usersSnap.forEach((d) => (userMap[d.id] = d.data()));

    let totalLogin = 0;
    let totalSubmitted = 0;
    let totalInProgress = 0;
    const entries = [];

    sessionsSnap.forEach((d) => {
      const s = d.data();
      const student = userMap[s.studentUid] || {};
      const status = s.status || "in_progress";

      totalLogin++;
      if (status === "submitted") {
        totalSubmitted++;
      } else {
        totalInProgress++;
      }

      entries.push({
        sessionId: d.id,
        examId,
        studentUid: s.studentUid || "",
        studentName: student.namaLengkap || s.studentUid || "-",
        nomorInduk: String(student.nomorInduk || ""),
        startStr: s.startedAt?.toDate ? s.startedAt.toDate().toLocaleTimeString("id-ID") : "-",
        status,
        hasDeviceLock: Boolean(s.deviceLockId),
        violationCount: s.violationCount || 0
      });
    });

    // Urutkan nama peserta A - Z agar lebih rapi saat dicari
    entries.sort((a, b) => a.studentName.localeCompare(b.studentName, "id"));
    cachedMonitoringEntries = entries;

    const elTotal = document.getElementById("monStatTotalLogin");
    const elProgress = document.getElementById("monStatInProgress");
    const elSubmitted = document.getElementById("monStatSubmitted");
    if (elTotal) elTotal.textContent = totalLogin;
    if (elProgress) elProgress.textContent = totalInProgress;
    if (elSubmitted) elSubmitted.textContent = totalSubmitted;

    renderMonitoringTable();
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="5" style="color:var(--danger);padding:20px;">Error: ${err.message}</td></tr>`;
  }
};

window.unlockStudentSession = async (sessionId, examId) => {
  try {
    await updateDoc(doc(db, "exam_sessions", sessionId), {
      status: "in_progress",
      deviceLockId: null,
      activeTabToken: null
    });
    await window.openExamMonitoring(examId);
  } catch (err) {
    alert("Gagal membuka kunci sesi: " + err.message);
  }
};

window.resetStudentDevice = async (sessionId, examId, encodedName) => {
  const studentName = decodeURIComponent(encodedName || "Siswa");
  if (
    !confirm(
      `Reset kunci perangkat untuk "${studentName}"?\n\nJawaban yang sudah dikerjakan tetap tersimpan dan siswa dapat langsung menekan "Lanjutkan Ujian" di HP atau browser baru.`
    )
  ) {
    return;
  }

  try {
    await updateDoc(doc(db, "exam_sessions", sessionId), {
      deviceLockId: null,
      activeTabToken: null
    });
    await window.openExamMonitoring(examId);
    alert(
      `Kunci perangkat "${studentName}" berhasil dilepas. Minta siswa login di HP baru lalu tekan tombol "Lanjutkan Ujian".`
    );
  } catch (err) {
    alert("Gagal mereset kunci perangkat: " + err.message);
  }
};

// Khusus Admin: Buka kembali ujian yang sudah dikumpulkan tanpa menghapus jawaban lama
window.reopenStudentExam = async (sessionId, examId, studentUid, encodedName) => {
  if (currentUser?.role !== "admin") {
    alert("Fitur membuka kembali ujian yang sudah dikumpulkan hanya dapat dilakukan oleh Admin.");
    return;
  }

  const studentName = decodeURIComponent(encodedName || "Siswa");
  if (
    !confirm(
      `Buka kembali ujian untuk "${studentName}"?\n\nJawaban yang sudah dikerjakan TETAP TERSIMPAN. Siswa dapat login kembali dan menekan "Lanjutkan Ujian" untuk mengisi nomor yang belum dijawab.`
    )
  ) {
    return;
  }

  try {
    // 1. Hapus rekaman nilai sementara di exam_results agar tidak ganda saat dikumpulkan ulang
    const resSnap = await getDocs(
      query(collection(db, "exam_results"), where("examId", "==", examId))
    );

    const tasks = [];
    resSnap.forEach((d) => {
      if (d.data().studentUid === studentUid) {
        tasks.push(deleteDoc(doc(db, "exam_results", d.id)));
      }
    });

    // 2. Kembalikan status sesi ke in_progress tanpa menghapus jawaban tersimpan
    tasks.push(
      updateDoc(doc(db, "exam_sessions", sessionId), {
        status: "in_progress",
        submittedAt: null,
        deviceLockId: null,
        activeTabToken: null
      })
    );

    await Promise.all(tasks);
    await window.openExamMonitoring(examId);
    alert(
      `Ujian "${studentName}" berhasil dibuka kembali. Minta siswa memuat ulang halaman ujian lalu menekan tombol "Lanjutkan Ujian".`
    );
  } catch (err) {
    alert("Gagal membuka kembali ujian siswa: " + err.message);
  }
};

function generateRandomToken() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let res = "";
  for (let i = 0; i < 6; i++) {
    res += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return res;
}

function toLocalDatetimeInput(dateObj) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${dateObj.getFullYear()}-${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())}T${pad(
    dateObj.getHours()
  )}:${pad(dateObj.getMinutes())}`;
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}