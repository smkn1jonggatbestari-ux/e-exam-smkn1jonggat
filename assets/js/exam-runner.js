// ==========================================================================
// E-EXAM SMKN 1 JONGGAT - STUDENT EXAM ENGINE (TIMER SERVER, ACAK & AUTO-SAVE)
// Dikembangkan oleh Sahroni
// ==========================================================================

import { auth, db } from "./firebase-config.js";
import { openModal, closeModal } from "./ui-layout.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  updateDoc,
  onSnapshot,
  query,
  where,
  Timestamp,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

const pageName = window.location.pathname.split("/").pop();
function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ==========================================================================
// BAGIAN A: DASHBOARD SISWA (DAFTAR UJIAN & VERIFIKASI TOKEN)
// ==========================================================================
if (pageName === "dashboard-siswa.html") {
  let studentProfile = null;
  let availableExams = [];
  let subjectMap = {};
  let sessionMap = {};
  let resultMap = {};

  document.addEventListener("app:userReady", async (e) => {
    studentProfile = e.detail;
    if (studentProfile.role !== "siswa") return;
    await loadStudentExamsLobby();
  });

  async function loadStudentExamsLobby() {
    const container = document.getElementById("siswaExamList");
    if (!studentProfile.classId) {
      container.innerHTML = `
        <div class="alert-box alert-danger" style="grid-column: 1 / -1;">
          <i class="ri-error-warning-line"></i>
          <span>Akun Anda belum terhubung ke kelas manapun. Hubungi Administrator SMKN 1 Jonggat.</span>
        </div>`;
      return;
    }

    try {
      // Query sesuai aturan keamanan Firestore: status == 'aktif' dan classIds array-contains classId
      const examsQuery = query(
        collection(db, "exams"),
        where("status", "==", "aktif"),
        where("classIds", "array-contains", studentProfile.classId)
      );

      const sessionsQuery = query(
        collection(db, "exam_sessions"),
        where("studentUid", "==", studentProfile.uid)
      );

      const [examsSnap, subjectsSnap, sessionsSnap] = await Promise.all([
        getDocs(examsQuery),
        getDocs(collection(db, "subjects")),
        getDocs(sessionsQuery)
      ]);

      subjectMap = {};
      subjectsSnap.forEach((d) => {
        subjectMap[d.id] = d.data().namaMapel;
      });

      sessionMap = {};
      sessionsSnap.forEach((d) => {
        const data = d.data();
        sessionMap[data.examId] = { id: d.id, ...data };
      });

      availableExams = [];
      examsSnap.forEach((d) => {
        availableExams.push({ id: d.id, ...d.data() });
      });

      renderStudentExamCards();
      bindTokenModalForm();
    } catch (err) {
      console.error("Gagal memuat jadwal ujian siswa:", err);
      container.innerHTML = `
        <div class="alert-box alert-danger" style="grid-column: 1 / -1;">
          <i class="ri-error-warning-line"></i>
          <span>Gagal memuat daftar ujian: ${escapeHtml(err.message)}</span>
        </div>`;
    }
  }

  function renderStudentExamCards() {
    const container = document.getElementById("siswaExamList");
    if (availableExams.length === 0) {
      container.innerHTML = `
        <div class="alert-box alert-info" style="grid-column: 1 / -1; margin-bottom: 0;">
          <i class="ri-calendar-line"></i>
          <span>Belum ada jadwal ujian aktif yang ditugaskan untuk kelas Anda saat ini.</span>
        </div>`;
      return;
    }

    const nowMs = Date.now();

    container.innerHTML = availableExams
      .map((ex) => {
        const mapelName = subjectMap[ex.subjectId] || "Mata Pelajaran";
        const mulaiDate = ex.waktuMulai?.toDate ? ex.waktuMulai.toDate() : null;
        const selesaiDate = ex.waktuSelesai?.toDate ? ex.waktuSelesai.toDate() : null;
        const mulaiStr = mulaiDate ? mulaiDate.toLocaleString("id-ID") : "-";
        const selesaiStr = selesaiDate ? selesaiDate.toLocaleString("id-ID") : "-";
        const existingSession = sessionMap[ex.id];

        let statusBadge = `<span class="badge badge-blue">Siap Dikerjakan</span>`;
        let actionBtn = `
          <button type="button" class="btn btn-primary btn-block" onclick="window.prepareStartExam('${ex.id}')">
            <i class="ri-play-circle-line"></i> Mulai Ujian
          </button>`;

        if (existingSession) {
          if (existingSession.status === "submitted") {
            statusBadge = `<span class="badge badge-success">Sudah Dikumpulkan</span>`;
            actionBtn = `
              <button type="button" class="btn btn-outline btn-block" disabled style="opacity: 0.7; cursor: not-allowed;">
                <i class="ri-check-double-line"></i> Ujian Selesai
              </button>`;
          } else if (existingSession.status === "locked") {
            statusBadge = `<span class="badge badge-danger">Sesi Dikunci Pengawas</span>`;
            actionBtn = `
              <button type="button" class="btn btn-danger btn-block" disabled>
                <i class="ri-lock-2-line"></i> Hubungi Pengawas Ruang
              </button>`;
          } else if (existingSession.status === "in_progress" || existingSession.status === "flagged") {
            statusBadge = `<span class="badge badge-warning">Sedang Berlangsung</span>`;
            actionBtn = `
              <button type="button" class="btn btn-cyan btn-block" onclick="window.resumeExistingExam('${ex.id}')">
                <i class="ri-arrow-right-circle-line"></i> Lanjutkan Ujian
              </button>`;
          }
        } else {
          if (mulaiDate && nowMs < mulaiDate.getTime()) {
            statusBadge = `<span class="badge badge-warning">Belum Dimulai</span>`;
            actionBtn = `
              <button type="button" class="btn btn-outline btn-block" disabled>
                <i class="ri-time-line"></i> Menunggu Jadwal Mulai
              </button>`;
          } else if (selesaiDate && nowMs > selesaiDate.getTime()) {
            statusBadge = `<span class="badge badge-danger">Jadwal Berakhir</span>`;
            actionBtn = `
              <button type="button" class="btn btn-outline btn-block" disabled>
                <i class="ri-close-circle-line"></i> Waktu Ujian Habis
              </button>`;
          }
        }

        return `
          <div class="item-card">
            <div>
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
                <span class="badge badge-navy">${escapeHtml(mapelName)}</span>
                ${statusBadge}
              </div>
              <h4>${escapeHtml(ex.judulUjian)}</h4>
              <div class="item-card-meta">
                <div><i class="ri-file-list-3-line"></i> Jumlah Soal: <strong>${(ex.questionIds || []).length} Butir</strong></div>
                <div><i class="ri-timer-line"></i> Durasi Pengerjaan: <strong>${ex.durasiMenit} Menit</strong></div>
                <div><i class="ri-calendar-check-line"></i> Mulai: ${mulaiStr}</div>
                <div><i class="ri-calendar-close-line"></i> Selesai: ${selesaiStr}</div>
                <div><i class="ri-key-2-line"></i> Token: <strong>${ex.pakaiToken ? "Wajib Token" : "Tanpa Token"}</strong></div>
              </div>
            </div>
            <div>${actionBtn}</div>
          </div>`;
      })
      .join("");
  }

  window.prepareStartExam = (examId) => {
    const exam = availableExams.find((item) => item.id === examId);
    if (!exam) return;

    document.getElementById("selectedExamId").value = exam.id;
    document.getElementById("confirmExamTitle").textContent = `${exam.judulUjian} (${exam.durasiMenit} Menit)`;
    const tokenGroup = document.getElementById("tokenInputGroup");
    const tokenInput = document.getElementById("inputExamToken");

    if (exam.pakaiToken) {
      tokenGroup.classList.remove("hidden");
      tokenInput.required = true;
      tokenInput.value = "";
    } else {
      tokenGroup.classList.add("hidden");
      tokenInput.required = false;
      tokenInput.value = "";
    }

    openModal("tokenModal");
  };

  window.resumeExistingExam = (examId) => {
    window.location.href = `ruang-ujian.html?examId=${encodeURIComponent(examId)}`;
  };

  function bindTokenModalForm() {
    const tokenForm = document.getElementById("tokenForm");
    if (!tokenForm) return;

    tokenForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const examId = document.getElementById("selectedExamId").value;
      const exam = availableExams.find((item) => item.id === examId);
      if (!exam) return;

      if (exam.pakaiToken) {
        const enteredToken = document.getElementById("inputExamToken").value.trim().toUpperCase();
        const validToken = (exam.token || "").trim().toUpperCase();
        if (enteredToken !== validToken) {
          alert("Token ujian tidak sesuai! Periksa kembali token dari pengawas atau guru.");
          return;
        }
      }

      closeModal("tokenModal");
      window.location.href = `ruang-ujian.html?examId=${encodeURIComponent(examId)}`;
    });
  }
}

// ==========================================================================
// BAGIAN B: RUANG PELAKSANAAN UJIAN SISWA (RUANG-UJIAN.HTML)
// ==========================================================================
if (pageName === "ruang-ujian.html") {
  const urlParams = new URLSearchParams(window.location.search);
  const examId = urlParams.get("examId");

  let currentUser = null;
  let studentProfile = null;
  let examData = null;
  let sessionData = null;
  let sessionId = null;
  let orderedQuestions = [];
  let currentQuestionIndex = 0;

  let answersMap = {}; // { questionId: string | string[] }
  let flagsMap = {};   // { questionId: boolean }

  let serverTimeOffsetMs = 0;
  let timerInterval = null;
  let autoSaveDebounceTimer = null;
  let isSubmittingExam = false;
  let unsubscribeSessionListener = null;

  const deviceId = getOrCreateDeviceId();
  const tabInstanceId = generateUniqueId();

  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      window.location.href = "index.html";
      return;
    }
    if (!examId) {
      alert("Parameter ujian tidak ditemukan.");
      window.location.href = "dashboard-siswa.html";
      return;
    }

    currentUser = user;
    await bootstrapExamRoom();
  });

  async function bootstrapExamRoom() {
    try {
      // 1. Verifikasi Profil Siswa
      const userSnap = await getDoc(doc(db, "users", currentUser.uid));
      if (!userSnap.exists() || userSnap.data().role !== "siswa" || userSnap.data().isActive === false) {
        await signOut(auth);
        window.location.href = "index.html";
        return;
      }
      studentProfile = { uid: currentUser.uid, ...userSnap.data() };

      // 2. Muat Dokumen Paket Ujian
      const examSnap = await getDoc(doc(db, "exams", examId));
      if (!examSnap.exists()) {
        alert("Paket ujian tidak ditemukan atau tidak tersedia untuk kelas Anda.");
        window.location.href = "dashboard-siswa.html";
        return;
      }
      examData = { id: examSnap.id, ...examSnap.data() };

      if (examData.status !== "aktif" || !(examData.classIds || []).includes(studentProfile.classId)) {
        alert("Anda tidak memiliki akses ke ujian ini.");
        window.location.href = "dashboard-siswa.html";
        return;
      }

      document.getElementById("examTitleHeader").textContent = examData.judulUjian;
      document.getElementById("studentInfoHeader").textContent =
        `${studentProfile.namaLengkap} (${studentProfile.nomorInduk || "-"}) • ${studentProfile.namaKelas || ""}`;

      // 3. Cek Sesi Ujian Siswa (Gunakan query studentUid agar aman dari rule resource == null)
      sessionId = `${examId}_${studentProfile.uid}`;
      const existingSessionsSnap = await getDocs(
        query(
          collection(db, "exam_sessions"),
          where("studentUid", "==", studentProfile.uid),
          where("examId", "==", examId)
        )
      );

      const sessionRef = doc(db, "exam_sessions", sessionId);

      if (existingSessionsSnap.empty) {
        // --- INISIALISASI SESI BARU ---
        const rawQuestionIds = [...(examData.questionIds || [])];
        if (rawQuestionIds.length === 0) {
          alert("Paket ujian ini belum memiliki butir soal.");
          window.location.href = "dashboard-siswa.html";
          return;
        }

        // Ambil soal publik untuk menentukan urutan opsi jika acakOpsi aktif
        const questionDocsMap = await fetchPublicQuestions(rawQuestionIds);
        const urutanSoal = examData.acakSoal ? fisherYatesShuffle(rawQuestionIds) : rawQuestionIds;

        const urutanOpsi = {};
        urutanSoal.forEach((qId) => {
          const qObj = questionDocsMap[qId];
          if (qObj && (qObj.tipeSoal === "pg" || qObj.tipeSoal === "pg_kompleks") && Array.isArray(qObj.pilihan)) {
            const optIds = qObj.pilihan.map((o) => o.id);
            urutanOpsi[qId] = examData.acakOpsi ? fisherYatesShuffle(optIds) : optIds;
          }
        });

        // Tulis sesi dengan serverTimestamp() untuk kalibrasi waktu server yang tepercaya
        await setDoc(sessionRef, {
          examId,
          studentUid: studentProfile.uid,
          classId: studentProfile.classId,
          deviceLockId: deviceId,
          activeTabToken: tabInstanceId,
          urutanSoal,
          urutanOpsi,
          startedAt: serverTimestamp(),
          pingAt: serverTimestamp(),
          status: "in_progress",
          violationCount: 0
        });

        // Baca langsung dari server untuk memperoleh stempel waktu server akurat
        const createdServerSnap = await getDocFromServer(sessionRef);
        const createdData = createdServerSnap.data();
        const serverStartedMs = createdData.startedAt.toMillis();
        serverTimeOffsetMs = serverStartedMs - Date.now();

        // Validasi jadwal server
        const examStartMs = examData.waktuMulai?.toMillis ? examData.waktuMulai.toMillis() : 0;
        const examEndMs = examData.waktuSelesai?.toMillis ? examData.waktuSelesai.toMillis() : Infinity;

        if (serverStartedMs < examStartMs) {
          alert("Ujian belum dimulai menurut waktu server.");
          window.location.href = "dashboard-siswa.html";
          return;
        }
        if (serverStartedMs > examEndMs) {
          alert("Waktu pelaksanaan ujian telah berakhir.");
          window.location.href = "dashboard-siswa.html";
          return;
        }

        // Batas waktu sesi = waktu mulai server + durasi menit (tidak melebihi waktuSelesai ujian)
        const durationEndMs = serverStartedMs + (examData.durasiMenit || 60) * 60 * 1000;
        const finalExpiresMs = Math.min(durationEndMs, examEndMs);

        await updateDoc(sessionRef, {
          expiresAt: Timestamp.fromMillis(finalExpiresMs)
        });

        sessionData = {
          ...createdData,
          expiresAt: Timestamp.fromMillis(finalExpiresMs)
        };

        // Inisialisasi dokumen jawaban kosong
        await setDoc(doc(db, "exam_answers", sessionId), {
          examId,
          studentUid: studentProfile.uid,
          jawaban: {},
          raguRagu: {},
          updatedAt: serverTimestamp()
        });
      } else {
        // --- LANJUTKAN SESI YANG SUDAH ADA ---
        const existingDoc = existingSessionsSnap.docs[0].data();

        if (existingDoc.status === "submitted") {
          alert("Anda sudah mengumpulkan ujian ini. Tidak dapat mengerjakan ulang.");
          window.location.href = "dashboard-siswa.html";
          return;
        }

        if (existingDoc.status === "locked") {
          alert("Sesi ujian Anda sedang dikunci oleh pengawas karena pelanggaran. Hubungi pengawas ruang.");
          window.location.href = "dashboard-siswa.html";
          return;
        }

        // Cegah pembukaan sesi pada perangkat berbeda
        if (existingDoc.deviceLockId && existingDoc.deviceLockId !== deviceId) {
          alert(
            "Sesi ujian ini sedang aktif pada perangkat atau browser lain! Setiap peserta hanya diizinkan memiliki satu sesi aktif."
          );
          window.location.href = "dashboard-siswa.html";
          return;
        }

        // Kalibrasi ulang waktu server saat melanjutkan sesi
        await updateDoc(sessionRef, {
          deviceLockId: deviceId,
          activeTabToken: tabInstanceId,
          pingAt: serverTimestamp()
        });

        const refreshedSnap = await getDocFromServer(sessionRef);
        sessionData = refreshedSnap.data();
        const serverPingMs = sessionData.pingAt.toMillis();
        serverTimeOffsetMs = serverPingMs - Date.now();
      }

      // 4. Muat Seluruh Soal Sesuai Urutan Sesi Siswa
      const questionDocsMap = await fetchPublicQuestions(sessionData.urutanSoal || []);
      orderedQuestions = (sessionData.urutanSoal || [])
        .map((qId) => {
          const q = questionDocsMap[qId];
          if (!q) return null;
          const customOrder = sessionData.urutanOpsi?.[qId];
          let displayedOptions = q.pilihan || [];
          if (Array.isArray(customOrder) && customOrder.length > 0) {
            displayedOptions = customOrder
              .map((optId) => q.pilihan.find((o) => o.id === optId))
              .filter(Boolean);
          }
          return { ...q, displayedOptions };
        })
        .filter(Boolean);

      // 5. Pulihkan Jawaban Tersimpan (Gabungan Cloud Firestore & Backup Lokal Offline)
      await restoreSavedAnswers();

      // 6. Aktifkan Pantauan Sesi Real-Time (Deteksi tab ganda / penguncian oleh pengawas)
      startSessionRealtimeGuard(sessionRef);

      // 7. Jalankan Timer Mundur Berbasis Waktu Server
      startServerTrustedTimer();

      // 8. Render Soal Pertama & Navigasi
      renderNavigationGrid();
      renderCurrentQuestion();
      bindExamControls();
      bindOfflineSyncListeners();

      // Ekspor konteks sesi untuk modul Anti-Cheating (Tahap 6)
      window.EExamSessionContext = {
        examData,
        sessionData,
        sessionId,
        studentProfile,
        forceSubmitExam: () => finalizeAndSubmitExam(true)
      };
      document.dispatchEvent(new CustomEvent("exam:sessionLoaded", { detail: window.EExamSessionContext }));
    } catch (err) {
      console.error("Kesalahan fatal inisialisasi ruang ujian:", err);
      alert("Terjadi kesalahan saat memuat ruang ujian: " + err.message);
    }
  }

  async function fetchPublicQuestions(questionIds) {
    const map = {};
    const promises = questionIds.map(async (qId) => {
      const snap = await getDoc(doc(db, "questions", qId));
      if (snap.exists()) {
        map[qId] = { id: snap.id, ...snap.data() };
      }
    });
    await Promise.all(promises);
    return map;
  }

  async function restoreSavedAnswers() {
    const localKey = `eexam_backup_${sessionId}`;
    let localBackup = null;
    try {
      const raw = localStorage.getItem(localKey);
      if (raw) localBackup = JSON.parse(raw);
    } catch (_) {}

    let cloudAnswers = {};
    let cloudFlags = {};
    try {
      const ansSnap = await getDoc(doc(db, "exam_answers", sessionId));
      if (ansSnap.exists()) {
        cloudAnswers = ansSnap.data().jawaban || {};
        cloudFlags = ansSnap.data().raguRagu || {};
      }
    } catch (err) {
      console.warn("Memuat dari cadangan lokal karena koneksi terbatas:", err.message);
    }

    // Gabungkan jawaban cloud dengan cadangan lokal jika ada yang belum sempat tersinkron
    answersMap = { ...cloudAnswers, ...(localBackup?.jawaban || {}) };
    flagsMap = { ...cloudFlags, ...(localBackup?.raguRagu || {}) };

    if (localBackup && Object.keys(localBackup.jawaban || {}).length > 0) {
      await syncAnswersToFirestore();
    }
  }

  function startSessionRealtimeGuard(sessionRef) {
    unsubscribeSessionListener = onSnapshot(sessionRef, (snap) => {
      if (!snap.exists() || isSubmittingExam) return;
      const latest = snap.data();

      // Jika tab lain di perangkat yang sama membuka ujian ini, hentikan tab lama
      if (latest.activeTabToken && latest.activeTabToken !== tabInstanceId) {
        clearInterval(timerInterval);
        alert("Ujian ini telah dibuka pada tab browser lain. Sesi pada tab ini dihentikan.");
        window.location.href = "dashboard-siswa.html";
        return;
      }

      if (latest.status === "locked") {
        clearInterval(timerInterval);
        alert("Sesi ujian Anda dikunci sementara oleh pengawas karena pelanggaran tata tertib.");
        window.location.href = "dashboard-siswa.html";
      } else if (latest.status === "submitted") {
        clearInterval(timerInterval);
        window.location.href = "dashboard-siswa.html";
      }
    });
  }

  function startServerTrustedTimer() {
    const timerDisplay = document.getElementById("examTimerDisplay");
    const timerBox = document.getElementById("examTimerBox");
    const expiresAtMs = sessionData.expiresAt?.toMillis
      ? sessionData.expiresAt.toMillis()
      : Date.now() + (examData.durasiMenit || 60) * 60 * 1000;

    const updateTick = () => {
      // Waktu sekarang yang tepercaya = jam lokal + offset kalibrasi server
      const trustedNowMs = Date.now() + serverTimeOffsetMs;
      const remainingMs = expiresAtMs - trustedNowMs;

      if (remainingMs <= 0) {
        timerDisplay.textContent = "00:00:00";
        clearInterval(timerInterval);
        finalizeAndSubmitExam(true);
        return;
      }

      if (remainingMs <= 5 * 60 * 1000) {
        timerBox.classList.add("warning");
      }

      const totalSec = Math.floor(remainingMs / 1000);
      const hrs = String(Math.floor(totalSec / 3600)).padStart(2, "0");
      const mins = String(Math.floor((totalSec % 3600) / 60)).padStart(2, "0");
      const secs = String(totalSec % 60).padStart(2, "0");
      timerDisplay.textContent = `${hrs}:${mins}:${secs}`;
    };

    updateTick();
    timerInterval = setInterval(updateTick, 1000);
  }

  // ==========================================================================
  // RENDER SOAL SATU PER SATU & INTERAKSI JAWABAN
  // ==========================================================================
  function renderCurrentQuestion() {
    const q = orderedQuestions[currentQuestionIndex];
    if (!q) return;

    document.getElementById("questionNumberBadge").textContent =
      `SOAL NO. ${currentQuestionIndex + 1} DARI ${orderedQuestions.length}`;
    document.getElementById("questionTypeBadge").textContent = formatQuestionTypeLabel(q.tipeSoal);
    document.getElementById("questionTextDisplay").textContent = q.pertanyaan || "";

    const imgEl = document.getElementById("questionImageDisplay");
    if (q.gambarUrl) {
      imgEl.src = q.gambarUrl;
      imgEl.classList.remove("hidden");
    } else {
      imgEl.src = "";
      imgEl.classList.add("hidden");
    }

    const container = document.getElementById("answerOptionsContainer");
    const currentAns = answersMap[q.id];

    if (q.tipeSoal === "pg") {
      const displayLetters = ["A", "B", "C", "D", "E"];
      container.innerHTML = q.displayedOptions
        .map((opt, idx) => {
          const isSelected = currentAns === opt.id;
          const badgeLetter = displayLetters[idx] || opt.id;
          return `
            <div class="option-choice-card ${isSelected ? "selected" : ""}" data-opt-id="${opt.id}">
              <div class="option-letter-badge">${badgeLetter}</div>
              <div style="flex: 1; font-size: 15px; line-height: 1.55;">${escapeHtml(opt.teks)}</div>
            </div>`;
        })
        .join("");

      container.querySelectorAll(".option-choice-card").forEach((card) => {
        card.addEventListener("click", () => {
          const chosenId = card.dataset.optId;
          saveAnswerForQuestion(q.id, chosenId, true);
        });
      });
    } else if (q.tipeSoal === "pg_kompleks") {
      const displayLetters = ["A", "B", "C", "D", "E"];
      const selectedArr = Array.isArray(currentAns) ? currentAns : [];

      container.innerHTML =
        `<p style="font-size: 12.5px; color: var(--blue-600); font-weight: 700;">*Pilih lebih dari satu jawaban yang benar:</p>` +
        q.displayedOptions
          .map((opt, idx) => {
            const isSelected = selectedArr.includes(opt.id);
            const badgeLetter = displayLetters[idx] || opt.id;
            return `
              <div class="option-choice-card ${isSelected ? "selected" : ""}" data-opt-id="${opt.id}">
                <div class="option-letter-badge">${isSelected ? "✓" : badgeLetter}</div>
                <div style="flex: 1; font-size: 15px; line-height: 1.55;">${escapeHtml(opt.teks)}</div>
              </div>`;
          })
          .join("");

      container.querySelectorAll(".option-choice-card").forEach((card) => {
        card.addEventListener("click", () => {
          const chosenId = card.dataset.optId;
          const updated = Array.isArray(answersMap[q.id]) ? [...answersMap[q.id]] : [];
          const existIdx = updated.indexOf(chosenId);
          if (existIdx >= 0) updated.splice(existIdx, 1);
          else updated.push(chosenId);
          saveAnswerForQuestion(q.id, updated, true);
        });
      });
    } else if (q.tipeSoal === "benar_salah") {
      const choices = [
        { id: "BENAR", label: "BENAR" },
        { id: "SALAH", label: "SALAH" }
      ];
      container.innerHTML = choices
        .map((c) => {
          const isSelected = currentAns === c.id;
          return `
            <div class="option-choice-card ${isSelected ? "selected" : ""}" data-opt-id="${c.id}">
              <div class="option-letter-badge">${c.id === "BENAR" ? "B" : "S"}</div>
              <div style="flex: 1; font-size: 15px; font-weight: 700;">${c.label}</div>
            </div>`;
        })
        .join("");

      container.querySelectorAll(".option-choice-card").forEach((card) => {
        card.addEventListener("click", () => {
          saveAnswerForQuestion(q.id, card.dataset.optId, true);
        });
      });
    } else if (q.tipeSoal === "isian_singkat") {
      const val = typeof currentAns === "string" ? currentAns : "";
      container.innerHTML = `
        <div class="form-group">
          <label for="shortAnswerInput">Ketik Jawaban Singkat Anda:</label>
          <input type="text" id="shortAnswerInput" class="form-control" value="${escapeHtml(val)}" placeholder="Tuliskan jawaban singkat di sini..." autocomplete="off" />
        </div>`;

      const inputEl = document.getElementById("shortAnswerInput");
      inputEl.addEventListener("input", () => {
        saveAnswerForQuestion(q.id, inputEl.value, false);
      });
      inputEl.addEventListener("blur", () => {
        syncAnswersToFirestore();
      });
    } else if (q.tipeSoal === "esai") {
      const val = typeof currentAns === "string" ? currentAns : "";
      container.innerHTML = `
        <div class="form-group">
          <label for="essayAnswerInput">Tuliskan Jawaban Uraian / Esai Anda:</label>
          <textarea id="essayAnswerInput" class="form-control" rows="6" placeholder="Jelaskan jawaban Anda secara lengkap...">${escapeHtml(val)}</textarea>
        </div>`;

      const textareaEl = document.getElementById("essayAnswerInput");
      textareaEl.addEventListener("input", () => {
        saveAnswerForQuestion(q.id, textareaEl.value, false);
      });
      textareaEl.addEventListener("blur", () => {
        syncAnswersToFirestore();
      });
    }

    // Perbarui tombol Ragu-Ragu & Navigasi
    const flagBtn = document.getElementById("btnFlagQuestion");
    const isFlagged = !!flagsMap[q.id];
    flagBtn.classList.toggle("flagged", isFlagged);
    flagBtn.innerHTML = isFlagged
      ? `<i class="ri-flag-fill"></i> Ditandai Ragu-Ragu`
      : `<i class="ri-flag-2-line"></i> Ragu-Ragu`;

    document.getElementById("btnPrevQuestion").disabled = currentQuestionIndex === 0;
    const nextBtn = document.getElementById("btnNextQuestion");
    if (currentQuestionIndex === orderedQuestions.length - 1) {
      nextBtn.innerHTML = `<i class="ri-checkbox-circle-line"></i> Selesai Ujian`;
    } else {
      nextBtn.innerHTML = `Berikutnya <i class="ri-arrow-right-line"></i>`;
    }

    renderNavigationGrid();
  }

  function renderNavigationGrid() {
    const grid = document.getElementById("questionNavGrid");
    grid.innerHTML = orderedQuestions
      .map((q, idx) => {
        const isCurrent = idx === currentQuestionIndex ? "current" : "";
        const isFlagged = flagsMap[q.id] ? "flagged" : "";
        const hasAnswer = isQuestionAnswered(q.id) ? "answered" : "";
        return `<button type="button" class="q-num-btn ${hasAnswer} ${isFlagged} ${isCurrent}" data-q-idx="${idx}">${idx + 1}</button>`;
      })
      .join("");

    grid.querySelectorAll(".q-num-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        currentQuestionIndex = parseInt(btn.dataset.qIdx, 10);
        renderCurrentQuestion();
      });
    });
  }

  function isQuestionAnswered(qId) {
    const ans = answersMap[qId];
    if (ans === undefined || ans === null) return false;
    if (Array.isArray(ans)) return ans.length > 0;
    if (typeof ans === "string") return ans.trim().length > 0;
    return true;
  }

  // ==========================================================================
  // PENYIMPANAN OTOMATIS (AUTO-SAVE LOCAL + CLOUD FIRESTORE)
  // ==========================================================================
  function saveAnswerForQuestion(qId, value, shouldReRender) {
    answersMap[qId] = value;
    persistLocalBackup();

    if (shouldReRender) {
      renderCurrentQuestion();
    } else {
      renderNavigationGrid();
    }

    scheduleCloudAutoSave();
  }

  function persistLocalBackup() {
    try {
      localStorage.setItem(
        `eexam_backup_${sessionId}`,
        JSON.stringify({
          jawaban: answersMap,
          raguRagu: flagsMap,
          savedAt: Date.now()
        })
      );
    } catch (_) {}
  }

  function scheduleCloudAutoSave() {
    updateSyncStatusBadge("saving");
    clearTimeout(autoSaveDebounceTimer);
    autoSaveDebounceTimer = setTimeout(() => {
      syncAnswersToFirestore();
    }, 550);
  }

  async function syncAnswersToFirestore() {
    if (!sessionId || isSubmittingExam) return;
    if (!navigator.onLine) {
      updateSyncStatusBadge("offline");
      return;
    }

    try {
      await setDoc(
        doc(db, "exam_answers", sessionId),
        {
          examId,
          studentUid: studentProfile.uid,
          jawaban: answersMap,
          raguRagu: flagsMap,
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );
      updateSyncStatusBadge("saved");
    } catch (err) {
      console.warn("Auto-save tertunda (menunggu koneksi):", err.message);
      updateSyncStatusBadge("offline");
    }
  }

  function updateSyncStatusBadge(state) {
    const badgeEl = document.getElementById("autoSaveStatusBadge");
    if (!badgeEl) return;

    if (state === "saving") {
      badgeEl.innerHTML = `<i class="ri-loader-4-line"></i> Menyimpan...`;
      badgeEl.style.borderColor = "#38BDF8";
      badgeEl.style.color = "#E0F2FE";
    } else if (state === "offline") {
      badgeEl.innerHTML = `<i class="ri-wifi-off-line"></i> Tersimpan Lokal (Offline)`;
      badgeEl.style.borderColor = "#F59E0B";
      badgeEl.style.color = "#FDE68A";
    } else {
      badgeEl.innerHTML = `<i class="ri-cloud-line"></i> Tersimpan Otomatis`;
      badgeEl.style.borderColor = "#10B981";
      badgeEl.style.color = "#A7F3D0";
    }
  }

  function bindOfflineSyncListeners() {
    window.addEventListener("online", () => {
      syncAnswersToFirestore();
    });
    window.addEventListener("offline", () => {
      updateSyncStatusBadge("offline");
    });
  }

  // ==========================================================================
  // TOMBOL NAVIGASI, KONFIRMASI & PENGIRIMAN AKHIR UJIAN
  // ==========================================================================
  function bindExamControls() {
    document.getElementById("btnPrevQuestion").addEventListener("click", () => {
      if (currentQuestionIndex > 0) {
        currentQuestionIndex--;
        renderCurrentQuestion();
      }
    });

    document.getElementById("btnNextQuestion").addEventListener("click", () => {
      if (currentQuestionIndex < orderedQuestions.length - 1) {
        currentQuestionIndex++;
        renderCurrentQuestion();
      } else {
        openFinishConfirmationModal();
      }
    });

    document.getElementById("btnFlagQuestion").addEventListener("click", () => {
      const q = orderedQuestions[currentQuestionIndex];
      if (!q) return;
      flagsMap[q.id] = !flagsMap[q.id];
      persistLocalBackup();
      renderCurrentQuestion();
      scheduleCloudAutoSave();
    });

    document.getElementById("btnFinishExam").addEventListener("click", openFinishConfirmationModal);

    document.getElementById("btnCancelFinish").addEventListener("click", () => {
      closeModal("finishConfirmModal");
    });
    document.getElementById("btnCancelFinishFooter").addEventListener("click", () => {
      closeModal("finishConfirmModal");
    });

    document.getElementById("btnConfirmSubmitExam").addEventListener("click", () => {
      finalizeAndSubmitExam(false);
    });
  }

  function openFinishConfirmationModal() {
    const total = orderedQuestions.length;
    const answeredCount = orderedQuestions.filter((q) => isQuestionAnswered(q.id)).length;
    const unansweredCount = total - answeredCount;
    const flaggedCount = orderedQuestions.filter((q) => !!flagsMap[q.id]).length;

    const summaryEl = document.getElementById("unansweredSummaryAlert");
    summaryEl.innerHTML = `
      <i class="ri-information-line"></i>
      <span>
        Dijawab: <strong>${answeredCount}/${total}</strong> soal •
        Belum dijawab: <strong>${unansweredCount}</strong> •
        Ditandai ragu-ragu: <strong>${flaggedCount}</strong>
      </span>`;

    openModal("finishConfirmModal");
  }

  async function finalizeAndSubmitExam(isAutoTimeout) {
    if (isSubmittingExam) return;
    isSubmittingExam = true;
    clearInterval(timerInterval);
    clearTimeout(autoSaveDebounceTimer);

    const submitBtn = document.getElementById("btnConfirmSubmitExam");
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Mengumpulkan Jawaban...";
    }

    try {
      // 1. Pastikan jawaban terakhir tersimpan ke Firestore sebelum sesi dikunci
      await setDoc(
        doc(db, "exam_answers", sessionId),
        {
          examId,
          studentUid: studentProfile.uid,
          jawaban: answersMap,
          raguRagu: flagsMap,
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );

      // 2. Ubah status sesi menjadi 'submitted' (mencegah pengiriman ganda & pengeditan ulang)
      await updateDoc(doc(db, "exam_sessions", sessionId), {
        status: "submitted",
        submittedAt: serverTimestamp()
      });

      // 3. Hapus cadangan lokal karena sudah tersimpan final di server
      try {
        localStorage.removeItem(`eexam_backup_${sessionId}`);
      } catch (_) {}

      // 4. Panggil fungsi server aman untuk menghitung nilai (Netlify Function)
      try {
        const idToken = await currentUser.getIdToken();
        await fetch("/.netlify/functions/grade-exam", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${idToken}`
          },
          body: JSON.stringify({ examId })
        });
      } catch (serverErr) {
        console.warn("Fungsi penilaian server belum aktif (akan diproses saat deploy Netlify):", serverErr);
      }

      if (unsubscribeSessionListener) unsubscribeSessionListener();
      closeModal("finishConfirmModal");

      alert(
        isAutoTimeout
          ? "Waktu ujian telah habis! Seluruh jawaban Anda telah dikumpulkan secara otomatis."
          : "Terima kasih! Jawaban ujian Anda berhasil dikumpulkan."
      );
      window.location.href = "dashboard-siswa.html";
    } catch (err) {
      isSubmittingExam = false;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = "Ya, Kumpulkan Sekarang";
      }
      alert("Gagal mengumpulkan ujian. Periksa koneksi internet Anda lalu coba lagi: " + err.message);
    }
  }

  // ==========================================================================
  // FUNGSI PEMBANTU (SHUFFLE, DEVICE ID & FORMATTER)
  // ==========================================================================
  function fisherYatesShuffle(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function getOrCreateDeviceId() {
    const key = "eexam_smkn1jonggat_device_id";
    let id = localStorage.getItem(key);
    if (!id) {
      id = generateUniqueId();
      localStorage.setItem(key, id);
    }
    return id;
  }

  function generateUniqueId() {
    return `${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 10)}`;
  }

  function formatQuestionTypeLabel(tipe) {
    const labels = {
      pg: "Pilihan Ganda",
      pg_kompleks: "Pilihan Ganda Kompleks",
      benar_salah: "Benar atau Salah",
      isian_singkat: "Isian Singkat",
      esai: "Esai / Uraian"
    };
    return labels[tipe] || tipe;
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
}