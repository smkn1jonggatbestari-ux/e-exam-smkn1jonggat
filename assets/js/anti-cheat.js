// ==========================================================================
// E-EXAM SMKN 1 JONGGAT - BROWSER ANTI-CHEATING & VIOLATION MONITOR
// Dikembangkan oleh Sahroni
// ==========================================================================

import { db } from "./firebase-config.js";
import { openModal, closeModal } from "./ui-layout.js";
import {
  collection,
  doc,
  addDoc,
  updateDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

let sessionCtx = null;
let violationCount = 0;
let lastViolationAtMs = 0;
let isExamFinishedOrSubmitting = false;

const VIOLATION_COOLDOWN_MS = 2500;

document.addEventListener("exam:sessionLoaded", (e) => {
  sessionCtx = e.detail;
  violationCount = Number(sessionCtx.sessionData?.violationCount || 0);
  updateViolationBadgeUI();
  initAntiCheatListeners();
});

function initAntiCheatListeners() {
  const ackBtn = document.getElementById("btnAcknowledgeViolation");
  if (ackBtn) {
    ackBtn.addEventListener("click", () => {
      closeModal("violationModal");
    });
  }

  // Tandai jika siswa menekan tombol konfirmasi pengumpulan akhir agar tidak memicu peringatan keluar halaman
  const confirmSubmitBtn = document.getElementById("btnConfirmSubmitExam");
  if (confirmSubmitBtn) {
    confirmSubmitBtn.addEventListener("click", () => {
      isExamFinishedOrSubmitting = true;
    });
  }

  // 1. Deteksi perpindahan tab atau meminimalkan jendela browser
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      recordViolation(
        "TAB_SWITCH",
        "Berpindah tab browser atau meminimalkan layar ujian"
      );
    }
  });

  // 2. Deteksi ketika jendela halaman ujian kehilangan fokus (tidak aktif)
  window.addEventListener("blur", () => {
    // Abaikan jika modal internal sedang terbuka
    const violationModalOpen = document.getElementById("violationModal")?.classList.contains("open");
    const confirmModalOpen = document.getElementById("finishConfirmModal")?.classList.contains("open");
    if (violationModalOpen || confirmModalOpen) return;

    recordViolation(
      "WINDOW_BLUR",
      "Halaman ujian tidak aktif / membuka jendela atau aplikasi lain"
    );
  });

  // 3. Peringatan & deteksi saat siswa mencoba keluar dari halaman ujian
  window.addEventListener("beforeunload", (e) => {
    if (isExamFinishedOrSubmitting) return;
    e.preventDefault();
    e.returnValue = "Ujian sedang berlangsung. Meninggalkan halaman ini akan tercatat sebagai pelanggaran.";
  });

  window.addEventListener("pagehide", () => {
    if (isExamFinishedOrSubmitting) return;
    recordViolation(
      "PAGE_EXIT",
      "Mencoba menutup atau meninggalkan halaman ruang ujian"
    );
  });

  // 4. Mencegah & mencatat klik kanan (contextmenu)
  document.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    recordViolation(
      "RIGHT_CLICK",
      "Mencoba menggunakan klik kanan pada halaman ujian"
    );
  });

  // 5. Mencegah & mencatat pintasan keyboard (Ctrl+C, Ctrl+V, Ctrl+X, Ctrl+U, F12, DevTools)
  document.addEventListener("keydown", (e) => {
    const key = (e.key || "").toUpperCase();
    const isCtrlOrCmd = e.ctrlKey || e.metaKey;

    if (isCtrlOrCmd && ["C", "V", "X", "U", "S", "P"].includes(key)) {
      e.preventDefault();
      recordViolation(
        "KEYBOARD_SHORTCUT",
        `Mencoba menggunakan tombol pintasan terlarang (Ctrl+${key})`
      );
      return;
    }

    if (
      key === "F12" ||
      (isCtrlOrCmd && e.shiftKey && ["I", "J", "C"].includes(key))
    ) {
      e.preventDefault();
      recordViolation(
        "DEVTOOLS_ATTEMPT",
        "Mencoba membuka alat pengembang browser (Inspect / DevTools)"
      );
    }
  });

  // 6. Blokir event copy & paste langsung
  document.addEventListener("copy", (e) => {
    e.preventDefault();
  });

  document.addEventListener("paste", (e) => {
    e.preventDefault();
    recordViolation(
      "PASTE_ATTEMPT",
      "Mencoba menempelkan teks (Paste) ke dalam lembar jawaban"
    );
  });
}

async function recordViolation(jenisPelanggaran, deskripsi) {
  if (!sessionCtx || isExamFinishedOrSubmitting) return;

  const nowMs = Date.now();
  if (nowMs - lastViolationAtMs < VIOLATION_COOLDOWN_MS) {
    return;
  }
  lastViolationAtMs = nowMs;

  violationCount += 1;
  updateViolationBadgeUI();

  const { examData, sessionId, studentProfile } = sessionCtx;
  const kebijakan = examData.kebijakanPelanggaran || "peringatan_tandai";
  const isSerious = violationCount >= 3;

  // Tentukan pembaruan status sesi sesuai kebijakan Admin/Guru
  let nextSessionStatus = "in_progress";
  if (isSerious) {
    if (kebijakan === "kunci_sesi") {
      nextSessionStatus = "locked";
    } else if (kebijakan === "peringatan_tandai") {
      nextSessionStatus = "flagged";
    } else {
      nextSessionStatus = "in_progress";
    }
  }

  // Tampilkan peringatan berjenjang kepada siswa (jika tidak langsung dikunci)
  if (nextSessionStatus !== "locked") {
    showTieredWarningModal(violationCount, deskripsi, kebijakan);
  }

  // Simpan log waktu kejadian ke Firestore (exam_violations) & perbarui jumlah di exam_sessions
  try {
    await addDoc(collection(db, "exam_violations"), {
      sessionId,
      examId: examData.id,
      studentUid: studentProfile.uid,
      studentName: studentProfile.namaLengkap || "",
      jenisPelanggaran,
      deskripsi,
      pelanggaranKe: violationCount,
      timestamp: serverTimestamp()
    });

    await updateDoc(doc(db, "exam_sessions", sessionId), {
      violationCount,
      status: nextSessionStatus,
      lastViolationAt: serverTimestamp()
    });
  } catch (err) {
    console.warn("Gagal mencatat log pelanggaran ke server:", err.message);
  }
}

function showTieredWarningModal(count, deskripsi, kebijakan) {
  const msgEl = document.getElementById("violationModalMessage");
  if (!msgEl) return;

  let tierTitle = "";
  let policyNote = "";

  if (count === 1) {
    tierTitle = "PERINGATAN PERTAMA (Pelanggaran ke-1)";
    policyNote =
      "Aktivitas Anda telah dicatat beserta waktu kejadiannya. Harap tetap berada di halaman ujian.";
  } else if (count === 2) {
    tierTitle = "PERINGATAN KEDUA (Pelanggaran ke-2)";
    policyNote =
      "Satu pelanggaran lagi akan dikategorikan sebagai pelanggaran serius dan dilaporkan ke pengawas.";
  } else {
    tierTitle = `PERINGATAN KETIGA — PELANGGARAN SERIUS (Pelanggaran ke-${count})`;
    if (kebijakan === "peringatan_tandai") {
      policyNote =
        "Sesi ujian Anda telah ditandai untuk diperiksa oleh Administrator dan Guru pengawas.";
    } else {
      policyNote =
        "Seluruh riwayat pelanggaran serius Anda telah tercatat dalam laporan pengawas ujian.";
    }
  }

  msgEl.innerHTML = `
    <span style="display:inline-block;background:#FEE2E2;color:#B91C1C;padding:4px 10px;border-radius:6px;font-size:12px;margin-bottom:8px;">
      ${tierTitle}
    </span><br>
    Terdeteksi aktivitas: <strong>${escapeHtml(deskripsi)}</strong>.<br><br>
    <span style="font-weight:400;color:var(--text-secondary);font-size:13.5px;">${policyNote}</span>
  `;

  openModal("violationModal");
}

function updateViolationBadgeUI() {
  const countEl = document.getElementById("violationCountText");
  const badgeEl = document.getElementById("violationCounterBadge");
  if (countEl) {
    countEl.textContent = String(violationCount);
  }
  if (badgeEl && violationCount >= 3) {
    badgeEl.style.background = "rgba(239, 68, 68, 0.28)";
    badgeEl.style.borderColor = "#EF4444";
    badgeEl.style.color = "#FECACA";
  }
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}