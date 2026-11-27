// ==========================================================================
// E-EXAM SMKN 1 JONGGAT - IMPORT BUTIR SOAL DARI EXCEL (.XLSX / .XLS / .CSV)
// Dikembangkan oleh Sahroni
// ==========================================================================

import { db } from "./firebase-config.js";
import { openModal, closeModal } from "./ui-layout.js";
import {
  collection,
  doc,
  getDocs,
  setDoc,
  query,
  where,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

let currentUser = null;
let banksList = [];
let parsedValidQuestions = [];

document.addEventListener("app:userReady", async (e) => {
  currentUser = e.detail;
  if (currentUser.role !== "admin" && currentUser.role !== "guru") return;

  injectImportExcelUI();
  await loadAvailableBanks();
});

function injectImportExcelUI() {
  // 1. Sisipkan tombol Import Soal Excel di halaman bank-soal.html
  const actionTarget =
    document.querySelector(".card-header .filter-group") ||
    document.querySelector(".toolbar-row .filter-group") ||
    document.querySelector(".card-header");

  if (actionTarget && !document.getElementById("btnOpenImportExcelModal")) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "btnOpenImportExcelModal";
    btn.className = "btn btn-cyan btn-sm";
    btn.innerHTML = `<i class="ri-file-excel-2-line"></i> Import Soal Excel`;
    btn.addEventListener("click", async () => {
      await loadAvailableBanks();
      resetImportModal();
      openModal("importExcelSoalModal");
    });
    actionTarget.appendChild(btn);
  }

  // 2. Sisipkan Modal Import Excel ke halaman
  if (!document.getElementById("importExcelSoalModal")) {
    const modalWrapper = document.createElement("div");
    modalWrapper.innerHTML = `
      <div class="modal-backdrop" id="importExcelSoalModal">
        <div class="modal-box modal-lg">
          <div class="modal-header">
            <h3><i class="ri-file-excel-2-line"></i> Import Butir Soal dari Excel</h3>
            <button type="button" class="modal-close-btn" id="btnCloseImportExcel">&times;</button>
          </div>
          <div class="modal-body">
            <div class="alert-box alert-info" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
              <span>Gunakan format kolom standar Excel agar seluruh tipe soal terbaca otomatis.</span>
              <button type="button" class="btn btn-outline btn-sm" id="btnDownloadTemplateSoal">
                <i class="ri-download-2-line"></i> Unduh Template Excel (.xlsx)
              </button>
            </div>

            <div class="form-group">
              <label for="importTargetBankSelect">1. Pilih Bank Soal Tujuan *</label>
              <select id="importTargetBankSelect" class="form-control" required>
                <option value="">-- Memuat daftar bank soal... --</option>
              </select>
            </div>

            <div class="form-group">
              <label for="importExcelFileInput">2. Pilih File Excel (.xlsx, .xls, atau .csv) *</label>
              <input type="file" id="importExcelFileInput" class="form-control" accept=".xlsx,.xls,.csv" />
            </div>

            <div id="importPreviewSummary" class="hidden" style="margin-bottom:10px;"></div>

            <div class="table-responsive" id="importPreviewTableWrap" style="display:none;max-height:280px;overflow:auto;border:1px solid var(--border-color);border-radius:8px;">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Baris</th>
                    <th>Tipe</th>
                    <th>Pertanyaan</th>
                    <th>Kunci</th>
                    <th>Bobot</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody id="importPreviewTableBody"></tbody>
              </table>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" id="btnCancelImportExcel">Batal</button>
            <button type="button" class="btn btn-primary" id="btnExecuteImportExcel" disabled>
              <i class="ri-upload-cloud-2-line"></i> Simpan Semua Soal Valid
            </button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(modalWrapper.firstElementChild);

    document.getElementById("btnCloseImportExcel").addEventListener("click", () => {
      closeModal("importExcelSoalModal");
    });
    document.getElementById("btnCancelImportExcel").addEventListener("click", () => {
      closeModal("importExcelSoalModal");
    });
    document.getElementById("btnDownloadTemplateSoal").addEventListener("click", downloadExcelTemplate);
    document.getElementById("importExcelFileInput").addEventListener("change", handleExcelFileSelected);
    document.getElementById("btnExecuteImportExcel").addEventListener("click", executeImportToFirestore);
  }
}

async function loadAvailableBanks() {
  const selectEl = document.getElementById("importTargetBankSelect");
  if (!selectEl) return;

  try {
    const banksQuery =
      currentUser.role === "guru"
        ? query(collection(db, "question_banks"), where("createdBy", "==", currentUser.uid))
        : collection(db, "question_banks");

    const snap = await getDocs(banksQuery);
    banksList = [];
    snap.forEach((d) => banksList.push({ id: d.id, ...d.data() }));
    banksList.sort((a, b) => (a.namaBank || "").localeCompare(b.namaBank || ""));

    if (banksList.length === 0) {
      selectEl.innerHTML = `<option value="">-- Belum ada Bank Soal. Buat Bank Soal dulu --</option>`;
      return;
    }

    selectEl.innerHTML =
      `<option value="">-- Pilih Bank Soal Tujuan --</option>` +
      banksList
        .map((b) => `<option value="${b.id}">${escapeHtml(b.namaBank || b.judulBank || b.id)}</option>`)
        .join("");

    // Otomatis pilih bank soal jika di halaman utama sedang ada bank soal yang dipilih
    const activeBankInput =
      document.getElementById("activeBankId") ||
      document.getElementById("selectedBankId") ||
      document.getElementById("filterBankSoal");
    if (activeBankInput && activeBankInput.value) {
      selectEl.value = activeBankInput.value;
    }
  } catch (err) {
    console.error("Gagal memuat bank soal untuk import:", err);
  }
}

function resetImportModal() {
  parsedValidQuestions = [];
  const fileInp = document.getElementById("importExcelFileInput");
  const summaryEl = document.getElementById("importPreviewSummary");
  const tableWrap = document.getElementById("importPreviewTableWrap");
  const execBtn = document.getElementById("btnExecuteImportExcel");

  if (fileInp) fileInp.value = "";
  if (summaryEl) {
    summaryEl.classList.add("hidden");
    summaryEl.innerHTML = "";
  }
  if (tableWrap) tableWrap.style.display = "none";
  if (execBtn) {
    execBtn.disabled = true;
    execBtn.innerHTML = `<i class="ri-upload-cloud-2-line"></i> Simpan Semua Soal Valid`;
  }
}

function downloadExcelTemplate() {
  if (typeof window.XLSX === "undefined") {
    alert("Pustaka Excel belum termuat. Pastikan koneksi internet aktif lalu muat ulang halaman.");
    return;
  }

  const templateRows = [
    {
      TIPE_SOAL: "pg",
      PERTANYAAN: "Perangkat jaringan yang berfungsi menghubungkan dua jaringan berbeda segmen IP adalah...",
      OPSI_A: "Switch",
      OPSI_B: "Router",
      OPSI_C: "Access Point",
      OPSI_D: "Repeater",
      OPSI_E: "Hub",
      KUNCI_JAWABAN: "B",
      BOBOT: 2,
      PEMBAHASAN: "Router bekerja pada layer 3 OSI untuk merutekan paket antar jaringan berbeda.",
      GAMBAR_URL: ""
    },
    {
      TIPE_SOAL: "pg_kompleks",
      PERTANYAAN: "Manakah yang termasuk sistem operasi berbasis Linux? (Pilih lebih dari satu)",
      OPSI_A: "Ubuntu Server",
      OPSI_B: "Windows 11",
      OPSI_C: "Debian",
      OPSI_D: "macOS",
      OPSI_E: "CentOS",
      KUNCI_JAWABAN: "A, C, E",
      BOBOT: 3,
      PEMBAHASAN: "Ubuntu, Debian, dan CentOS merupakan distribusi Linux.",
      GAMBAR_URL: ""
    },
    {
      TIPE_SOAL: "benar_salah",
      PERTANYAAN: "Alamat IP 192.168.1.1 termasuk dalam kategori IP Private kelas C.",
      OPSI_A: "",
      OPSI_B: "",
      OPSI_C: "",
      OPSI_D: "",
      OPSI_E: "",
      KUNCI_JAWABAN: "BENAR",
      BOBOT: 1,
      PEMBAHASAN: "Rentang 192.168.0.0 - 192.168.255.255 adalah IP Private kelas C.",
      GAMBAR_URL: ""
    },
    {
      TIPE_SOAL: "isian_singkat",
      PERTANYAAN: "Protokol standar yang digunakan untuk mengamankan lalu lintas web dengan enkripsi SSL/TLS adalah...",
      OPSI_A: "",
      OPSI_B: "",
      OPSI_C: "",
      OPSI_D: "",
      OPSI_E: "",
      KUNCI_JAWABAN: "HTTPS; Hypertext Transfer Protocol Secure",
      BOBOT: 2,
      PEMBAHASAN: "Pisahkan variasi jawaban benar dengan tanda titik koma (;).",
      GAMBAR_URL: ""
    },
    {
      TIPE_SOAL: "esai",
      PERTANYAAN: "Jelaskan perbedaan utama antara topologi Star dan topologi Mesh pada jaringan komputer!",
      OPSI_A: "",
      OPSI_B: "",
      OPSI_C: "",
      OPSI_D: "",
      OPSI_E: "",
      KUNCI_JAWABAN: "",
      BOBOT: 5,
      PEMBAHASAN: "Pedoman skor: Penjelasan pusat kendali Star (2.5 poin) dan redundansi koneksi Mesh (2.5 poin).",
      GAMBAR_URL: ""
    }
  ];

  const wb = window.XLSX.utils.book_new();
  const ws = window.XLSX.utils.json_to_sheet(templateRows);
  window.XLSX.utils.book_append_sheet(wb, ws, "Template_Soal");
  window.XLSX.writeFile(wb, "Template_Import_Soal_E-EXAM.xlsx");
}

async function handleExcelFileSelected(e) {
  const file = e.target.files?.[0];
  if (!file) return;

  if (typeof window.XLSX === "undefined") {
    alert("Pustaka pembaca Excel belum siap. Silakan muat ulang halaman.");
    return;
  }

  try {
    const buffer = await file.arrayBuffer();
    const workbook = window.XLSX.read(buffer, { type: "array" });
    const firstSheetName = workbook.SheetNames[0];
    const worksheet = workbook.Sheets[firstSheetName];
    const rawRows = window.XLSX.utils.sheet_to_json(worksheet, { defval: "" });

    if (rawRows.length === 0) {
      alert("File Excel kosong atau tidak memiliki baris soal.");
      return;
    }

    parsedValidQuestions = [];
    const previewHtmlRows = [];

    rawRows.forEach((rawRow, idx) => {
      const rowNum = idx + 2; // Baris ke-1 adalah header Excel
      const norm = normalizeRowKeys(rawRow);
      const result = validateAndTransformRow(norm, rowNum);

      if (result.valid) {
        parsedValidQuestions.push(result.data);
      }

      previewHtmlRows.push(`
        <tr>
          <td>${rowNum}</td>
          <td><span class="badge badge-blue">${escapeHtml(result.tipeLabel)}</span></td>
          <td style="max-width:260px;">${escapeHtml(result.pertanyaanPreview)}</td>
          <td><strong>${escapeHtml(result.kunciPreview)}</strong></td>
          <td>${result.bobot}</td>
          <td>
            ${
              result.valid
                ? `<span class="badge badge-success">Valid</span>`
                : `<span class="badge badge-danger">${escapeHtml(result.error)}</span>`
            }
          </td>
        </tr>
      `);
    });

    const summaryEl = document.getElementById("importPreviewSummary");
    const invalidCount = rawRows.length - parsedValidQuestions.length;
    summaryEl.className = parsedValidQuestions.length > 0 ? "alert-box alert-info" : "alert-box alert-danger";
    summaryEl.innerHTML = `
      <i class="ri-information-line"></i>
      <span>Ditemukan <strong>${rawRows.length}</strong> baris: <strong>${parsedValidQuestions.length} soal valid</strong> siap diimpor, <strong>${invalidCount} baris dilewati</strong>.</span>
    `;

    document.getElementById("importPreviewTableBody").innerHTML = previewHtmlRows.join("");
    document.getElementById("importPreviewTableWrap").style.display = "block";

    const execBtn = document.getElementById("btnExecuteImportExcel");
    execBtn.disabled = parsedValidQuestions.length === 0;
    execBtn.innerHTML = `<i class="ri-upload-cloud-2-line"></i> Simpan ${parsedValidQuestions.length} Soal Valid`;
  } catch (err) {
    alert("Gagal membaca file Excel: " + err.message);
  }
}

function normalizeRowKeys(row) {
  const out = {};
  Object.keys(row).forEach((k) => {
    const cleanKey = String(k).trim().toUpperCase().replace(/\s+/g, "_");
    out[cleanKey] = String(row[k] ?? "").trim();
  });
  return out;
}

function validateAndTransformRow(row, rowNum) {
  const rawTipe = (row.TIPE_SOAL || row.JENIS_SOAL || "pg").toLowerCase();
  const tipeMap = {
    pg: "pg",
    "pilihan ganda": "pg",
    pilihan_ganda: "pg",
    pg_kompleks: "pg_kompleks",
    "pg kompleks": "pg_kompleks",
    "pilihan ganda kompleks": "pg_kompleks",
    benar_salah: "benar_salah",
    "benar salah": "benar_salah",
    "benar/salah": "benar_salah",
    isian_singkat: "isian_singkat",
    "isian singkat": "isian_singkat",
    esai: "esai",
    essay: "esai",
    uraian: "esai"
  };

  const tipeSoal = tipeMap[rawTipe];
  const pertanyaan = row.PERTANYAAN || row.SOAL || "";
  const bobotNum = parseFloat(row.BOBOT);
  const bobot = !isNaN(bobotNum) && bobotNum > 0 ? bobotNum : 1;
  const pembahasan = row.PEMBAHASAN || "";
  const gambarUrl = row.GAMBAR_URL || row.URL_GAMBAR || "";
  const rawKunci = row.KUNCI_JAWABAN || row.KUNCI || "";

  const previewText = pertanyaan.length > 65 ? pertanyaan.slice(0, 65) + "..." : pertanyaan || "(Kosong)";

  if (!tipeSoal) {
    return {
      valid: false,
      tipeLabel: rawTipe,
      pertanyaanPreview: previewText,
      kunciPreview: rawKunci || "-",
      bobot,
      error: `Tipe soal "${rawTipe}" tidak dikenal`
    };
  }

  if (!pertanyaan) {
    return {
      valid: false,
      tipeLabel: tipeSoal,
      pertanyaanPreview: "(Kosong)",
      kunciPreview: rawKunci || "-",
      bobot,
      error: "Teks pertanyaan wajib diisi"
    };
  }

  let pilihan = [];
  let kunciJawaban = "";
  let variasiIsian = [];
  let kunciPreview = rawKunci || "-";

  if (tipeSoal === "pg" || tipeSoal === "pg_kompleks") {
    const letters = ["A", "B", "C", "D", "E"];
    letters.forEach((L) => {
      const optText = row[`OPSI_${L}`] || row[`PILIHAN_${L}`] || "";
      if (optText) {
        pilihan.push({ id: L, teks: optText });
      }
    });

    if (pilihan.length < 2) {
      return {
        valid: false,
        tipeLabel: tipeSoal,
        pertanyaanPreview: previewText,
        kunciPreview,
        bobot,
        error: "Minimal isi OPSI_A dan OPSI_B"
      };
    }

    const validIds = pilihan.map((p) => p.id);
    if (tipeSoal === "pg") {
      const k = rawKunci.toUpperCase();
      if (!validIds.includes(k)) {
        return {
          valid: false,
          tipeLabel: tipeSoal,
          pertanyaanPreview: previewText,
          kunciPreview,
          bobot,
          error: "Kunci PG harus huruf opsi yang terisi (A-E)"
        };
      }
      kunciJawaban = k;
      kunciPreview = k;
    } else {
      const arr = rawKunci
        .split(/[,;]+/)
        .map((s) => s.trim().toUpperCase())
        .filter((s) => validIds.includes(s));
      const uniqueArr = [...new Set(arr)];
      if (uniqueArr.length === 0) {
        return {
          valid: false,
          tipeLabel: tipeSoal,
          pertanyaanPreview: previewText,
          kunciPreview,
          bobot,
          error: "Kunci PG Kompleks tidak valid (contoh: A, C)"
        };
      }
      kunciJawaban = uniqueArr;
      kunciPreview = uniqueArr.join(", ");
    }
  } else if (tipeSoal === "benar_salah") {
    const kUp = rawKunci.toUpperCase();
    if (kUp === "BENAR" || kUp === "B" || kUp === "TRUE") {
      kunciJawaban = "BENAR";
    } else if (kUp === "SALAH" || kUp === "S" || kUp === "FALSE") {
      kunciJawaban = "SALAH";
    } else {
      return {
        valid: false,
        tipeLabel: tipeSoal,
        pertanyaanPreview: previewText,
        kunciPreview,
        bobot,
        error: "Kunci harus BENAR atau SALAH"
      };
    }
    kunciPreview = kunciJawaban;
  } else if (tipeSoal === "isian_singkat") {
    variasiIsian = rawKunci
      .split(/[;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (variasiIsian.length === 0) {
      return {
        valid: false,
        tipeLabel: tipeSoal,
        pertanyaanPreview: previewText,
        kunciPreview: "-",
        bobot,
        error: "Kunci isian singkat wajib diisi"
      };
    }
    kunciJawaban = variasiIsian[0];
    kunciPreview = variasiIsian.join(" / ");
  } else if (tipeSoal === "esai") {
    kunciJawaban = "";
    kunciPreview = pembahasan ? "Ada Pedoman" : "Koreksi Manual";
  }

  return {
    valid: true,
    tipeLabel: tipeSoal,
    pertanyaanPreview: previewText,
    kunciPreview,
    bobot,
    data: {
      tipeSoal,
      pertanyaan,
      gambarUrl,
      pilihan,
      bobot,
      kunciJawaban,
      variasiIsian,
      pembahasan: pembahasan || (tipeSoal === "esai" ? rawKunci : "")
    }
  };
}

async function executeImportToFirestore() {
  const bankId = document.getElementById("importTargetBankSelect").value;
  if (!bankId) {
    alert("Pilih Bank Soal Tujuan terlebih dahulu!");
    return;
  }
  if (parsedValidQuestions.length === 0) {
    alert("Tidak ada soal valid untuk disimpan.");
    return;
  }

  const selectedBank = banksList.find((b) => b.id === bankId) || {};
  const execBtn = document.getElementById("btnExecuteImportExcel");
  execBtn.disabled = true;

  try {
    let savedCount = 0;
    for (const item of parsedValidQuestions) {
      savedCount++;
      execBtn.textContent = `Menyimpan ${savedCount} / ${parsedValidQuestions.length} soal...`;

      const qRef = doc(collection(db, "questions"));
      await setDoc(qRef, {
        bankId,
        subjectId: selectedBank.subjectId || "",
        tipeSoal: item.tipeSoal,
        pertanyaan: item.pertanyaan,
        gambarUrl: item.gambarUrl,
        pilihan: item.pilihan,
        bobot: item.bobot,
        createdBy: currentUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      await setDoc(doc(db, "questions", qRef.id, "private", "answer_key"), {
        kunciJawaban: item.kunciJawaban,
        variasiIsian: item.variasiIsian,
        pembahasan: item.pembahasan,
        updatedAt: serverTimestamp()
      });
    }

    closeModal("importExcelSoalModal");
    alert(`Berhasil mengimpor ${savedCount} butir soal ke Bank Soal!`);
    window.location.reload();
  } catch (err) {
    alert("Gagal menyimpan soal impor: " + err.message);
    execBtn.disabled = false;
    execBtn.innerHTML = `<i class="ri-upload-cloud-2-line"></i> Simpan ${parsedValidQuestions.length} Soal Valid`;
  }
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}