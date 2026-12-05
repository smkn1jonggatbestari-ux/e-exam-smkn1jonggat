// ==========================================================================
// E-EXAM SMKN 1 JONGGAT - IMPORT BUTIR SOAL DARI EXCEL (.XLSX / .XLS / .CSV)
// Mendukung Gambar Soal Utama & Gambar Opsi Jawaban A-E
// Dikembangkan oleh Sahroni
// ==========================================================================

import { db } from "./firebase-config.js";
import { openModal, closeModal } from "./ui-layout.js";
import {
  collection,
  doc,
  getDocs,
  setDoc,
  updateDoc,
  increment,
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
              <span>Gunakan format kolom standar Excel agar seluruh tipe soal &amp; gambar opsi terbaca otomatis.</span>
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
                    <th>Gambar</th>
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
    banksList.sort((a, b) =>
      (a.namaBank || a.judulBank || "").localeCompare(b.namaBank || b.judulBank || "")
    );

    if (banksList.length === 0) {
      selectEl.innerHTML = `<option value="">-- Belum ada Bank Soal. Buat Bank Soal dulu --</option>`;
      return;
    }

    selectEl.innerHTML =
      `<option value="">-- Pilih Bank Soal Tujuan --</option>` +
      banksList
        .map((b) => `<option value="${b.id}">${escapeHtml(b.namaBank || b.judulBank || b.id)}</option>`)
        .join("");

    // Otomatis pilih bank soal jika di halaman utama sedang ada bank soal yang dibuka
    const activeBankInput =
      document.getElementById("activeBankId") ||
      document.getElementById("selectedBankId") ||
      document.getElementById("filterBankSoal");
    if (activeBankInput && activeBankInput.value) {
      selectEl.value = activeBankInput.value;
    } else {
      const selectedTitleEl = document.getElementById("selectedBankTitle");
      const selectedSection = document.getElementById("selectedBankSection");
      if (selectedTitleEl && selectedSection && !selectedSection.classList.contains("hidden")) {
        const titleText = selectedTitleEl.textContent || "";
        const matchedBank = banksList.find((b) =>
          titleText.startsWith(b.judulBank || b.namaBank || "___")
        );
        if (matchedBank) selectEl.value = matchedBank.id;
      }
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
      No: 1,
      Tipe_Soal: "pg",
      Pertanyaan:
        "Perhatikan topologi jaringan pada gambar lampiran. Perangkat yang berfungsi menghubungkan dua jaringan berbeda segmen IP adalah...",
      Opsi_A: "Switch Unmanaged",
      Opsi_A_Gambar: "",
      Opsi_B: "Router",
      Opsi_B_Gambar: "",
      Opsi_C: "Access Point",
      Opsi_C_Gambar: "",
      Opsi_D: "Repeater",
      Opsi_D_Gambar: "",
      Opsi_E: "Hub",
      Opsi_E_Gambar: "",
      Kunci_Jawaban: "B",
      Bobot: 2,
      Pembahasan: "Router bekerja pada layer 3 OSI untuk merutekan paket antar jaringan berbeda.",
      Gambar_URL: "https://i.ibb.co/contoh/topologi-jaringan.png"
    },
    {
      No: 2,
      Tipe_Soal: "pg",
      Pertanyaan:
        "Manakah di antara simbol komponen elektronika berikut yang merupakan simbol Dioda Zener?",
      Opsi_A: "Simbol A",
      Opsi_A_Gambar: "https://i.ibb.co/contoh/opsi-a.png",
      Opsi_B: "Simbol B",
      Opsi_B_Gambar: "https://i.ibb.co/contoh/opsi-b-zener.png",
      Opsi_C: "Simbol C",
      Opsi_C_Gambar: "https://i.ibb.co/contoh/opsi-c.png",
      Opsi_D: "Simbol D",
      Opsi_D_Gambar: "https://i.ibb.co/contoh/opsi-d.png",
      Opsi_E: "Simbol E",
      Opsi_E_Gambar: "https://i.ibb.co/contoh/opsi-e.png",
      Kunci_Jawaban: "B",
      Bobot: 2,
      Pembahasan: "Dioda Zener memiliki garis katoda berbentuk menyerupai huruf Z.",
      Gambar_URL: ""
    },
    {
      No: 3,
      Tipe_Soal: "pg_kompleks",
      Pertanyaan: "Manakah yang termasuk sistem operasi berbasis Linux? (Pilih lebih dari satu)",
      Opsi_A: "Ubuntu Server",
      Opsi_A_Gambar: "",
      Opsi_B: "Windows 11",
      Opsi_B_Gambar: "",
      Opsi_C: "Debian",
      Opsi_C_Gambar: "",
      Opsi_D: "macOS",
      Opsi_D_Gambar: "",
      Opsi_E: "CentOS",
      Opsi_E_Gambar: "",
      Kunci_Jawaban: "A, C, E",
      Bobot: 3,
      Pembahasan: "Ubuntu, Debian, dan CentOS merupakan distribusi Linux.",
      Gambar_URL: ""
    },
    {
      No: 4,
      Tipe_Soal: "benar_salah",
      Pertanyaan: "Alamat IP 192.168.1.1 termasuk dalam kategori IP Private kelas C.",
      Opsi_A: "",
      Opsi_A_Gambar: "",
      Opsi_B: "",
      Opsi_B_Gambar: "",
      Opsi_C: "",
      Opsi_C_Gambar: "",
      Opsi_D: "",
      Opsi_D_Gambar: "",
      Opsi_E: "",
      Opsi_E_Gambar: "",
      Kunci_Jawaban: "BENAR",
      Bobot: 1,
      Pembahasan: "Rentang 192.168.0.0 - 192.168.255.255 adalah IP Private kelas C.",
      Gambar_URL: ""
    },
    {
      No: 5,
      Tipe_Soal: "isian_singkat",
      Pertanyaan:
        "Protokol standar yang digunakan untuk mengamankan lalu lintas web dengan enkripsi SSL/TLS adalah...",
      Opsi_A: "",
      Opsi_A_Gambar: "",
      Opsi_B: "",
      Opsi_B_Gambar: "",
      Opsi_C: "",
      Opsi_C_Gambar: "",
      Opsi_D: "",
      Opsi_D_Gambar: "",
      Opsi_E: "",
      Opsi_E_Gambar: "",
      Kunci_Jawaban: "HTTPS; Hypertext Transfer Protocol Secure",
      Bobot: 2,
      Pembahasan: "Pisahkan variasi jawaban benar dengan tanda titik koma (;).",
      Gambar_URL: ""
    },
    {
      No: 6,
      Tipe_Soal: "esai",
      Pertanyaan:
        "Jelaskan perbedaan utama antara topologi Star dan topologi Mesh pada jaringan komputer!",
      Opsi_A: "",
      Opsi_A_Gambar: "",
      Opsi_B: "",
      Opsi_B_Gambar: "",
      Opsi_C: "",
      Opsi_C_Gambar: "",
      Opsi_D: "",
      Opsi_D_Gambar: "",
      Opsi_E: "",
      Opsi_E_Gambar: "",
      Kunci_Jawaban: "",
      Bobot: 5,
      Pembahasan:
        "Pedoman skor: Penjelasan pusat kendali Star (2.5 poin) dan redundansi koneksi Mesh (2.5 poin).",
      Gambar_URL: ""
    }
  ];

  const guideRows = [
    {
      Nama_Kolom: "No",
      Status: "Opsional",
      Aturan_Pengisian: "Nomor urut soal (1, 2, 3, ...)."
    },
    {
      Nama_Kolom: "Tipe_Soal",
      Status: "Wajib",
      Aturan_Pengisian: "Isi salah satu: pg | pg_kompleks | benar_salah | isian_singkat | esai"
    },
    {
      Nama_Kolom: "Pertanyaan",
      Status: "Wajib",
      Aturan_Pengisian: "Teks butir pertanyaan soal."
    },
    {
      Nama_Kolom: "Opsi_A s.d. Opsi_E",
      Status: "Wajib untuk PG",
      Aturan_Pengisian:
        "Teks pilihan jawaban A sampai E. Boleh dikosongkan jika opsi hanya menggunakan gambar."
    },
    {
      Nama_Kolom: "Opsi_A_Gambar s.d. Opsi_E_Gambar",
      Status: "Opsional",
      Aturan_Pengisian:
        "Direct link gambar (.jpg/.png/.webp atau link Google Drive) untuk masing-masing pilihan A sampai E."
    },
    {
      Nama_Kolom: "Kunci_Jawaban",
      Status: "Wajib (kecuali Esai)",
      Aturan_Pengisian:
        "PG: huruf tunggal (A-E) | PG Kompleks: pisah koma (A, C) | Benar/Salah: BENAR atau SALAH | Isian: pisah titik koma (;)."
    },
    {
      Nama_Kolom: "Bobot",
      Status: "Wajib",
      Aturan_Pengisian: "Angka bobot nilai per butir soal (contoh: 1, 2, atau 5)."
    },
    {
      Nama_Kolom: "Pembahasan",
      Status: "Opsional",
      Aturan_Pengisian: "Catatan pembahasan atau pedoman penskoran (tersimpan terproteksi)."
    },
    {
      Nama_Kolom: "Gambar_URL",
      Status: "Opsional",
      Aturan_Pengisian:
        "Direct link gambar utama di atas pertanyaan (mendukung tautan hosting gambar maupun Google Drive)."
    }
  ];

  const wb = window.XLSX.utils.book_new();
  const wsSoal = window.XLSX.utils.json_to_sheet(templateRows);
  wsSoal["!cols"] = [
    { wch: 6 },  // No
    { wch: 15 }, // Tipe_Soal
    { wch: 48 }, // Pertanyaan
    { wch: 22 }, // Opsi_A
    { wch: 28 }, // Opsi_A_Gambar
    { wch: 22 }, // Opsi_B
    { wch: 28 }, // Opsi_B_Gambar
    { wch: 22 }, // Opsi_C
    { wch: 28 }, // Opsi_C_Gambar
    { wch: 22 }, // Opsi_D
    { wch: 28 }, // Opsi_D_Gambar
    { wch: 22 }, // Opsi_E
    { wch: 28 }, // Opsi_E_Gambar
    { wch: 16 }, // Kunci_Jawaban
    { wch: 8 },  // Bobot
    { wch: 36 }, // Pembahasan
    { wch: 30 }  // Gambar_URL
  ];
  window.XLSX.utils.book_append_sheet(wb, wsSoal, "Template_Soal");

  const wsGuide = window.XLSX.utils.json_to_sheet(guideRows);
  wsGuide["!cols"] = [{ wch: 32 }, { wch: 20 }, { wch: 76 }];
  window.XLSX.utils.book_append_sheet(wb, wsGuide, "Petunjuk_Pengisian");

  window.XLSX.writeFile(wb, "Template_Import_Soal_Bergambar_SMKN1Jonggat.xlsx");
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
          <td style="max-width:240px;">${escapeHtml(result.pertanyaanPreview)}</td>
          <td>${escapeHtml(result.gambarPreview)}</td>
          <td><strong>${escapeHtml(result.kunciPreview)}</strong></td>
          <td>${result.bobot}</td>
          <td>
            ${result.valid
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

function normalizeDirectImageUrl(rawUrl) {
  const url = String(rawUrl || "").trim();
  if (!url) return "";

  const driveFileMatch = url.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i);
  if (driveFileMatch) {
    return `https://lh3.googleusercontent.com/d/${driveFileMatch[1]}`;
  }
  const driveOpenMatch = url.match(/drive\.google\.com\/open\?id=([a-zA-Z0-9_-]+)/i);
  if (driveOpenMatch) {
    return `https://lh3.googleusercontent.com/d/${driveOpenMatch[1]}`;
  }
  return url;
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
  const gambarUrl = normalizeDirectImageUrl(row.GAMBAR_URL || row.URL_GAMBAR || "");
  const rawKunci = row.KUNCI_JAWABAN || row.KUNCI || "";

  const previewText = pertanyaan.length > 60 ? pertanyaan.slice(0, 60) + "..." : pertanyaan || "(Kosong)";

  if (!tipeSoal) {
    return {
      valid: false,
      tipeLabel: rawTipe,
      pertanyaanPreview: previewText,
      gambarPreview: "-",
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
      gambarPreview: "-",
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
      let optText = row[`OPSI_${L}`] || row[`PILIHAN_${L}`] || "";
      let optImg = normalizeDirectImageUrl(
        row[`OPSI_${L}_GAMBAR`] || row[`GAMBAR_OPSI_${L}`] || ""
      );

      // Otomatis deteksi jika link gambar ditempel langsung pada kolom teks OPSI_A..OPSI_E
      if (
        !optImg &&
        (/^https?:\/\/\S+\.(png|jpe?g|gif|webp|svg)(\?\S*)?$/i.test(optText) ||
          /^https:\/\/(drive\.google\.com|lh3\.googleusercontent\.com)\/\S+$/i.test(optText))
      ) {
        optImg = normalizeDirectImageUrl(optText);
        optText = "";
      }

      if (optText || optImg) {
        pilihan.push({
          id: L,
          teks: optText,
          gambarUrl: optImg || null
        });
      }
    });

    if (pilihan.length < 2) {
      return {
        valid: false,
        tipeLabel: tipeSoal,
        pertanyaanPreview: previewText,
        gambarPreview: "-",
        kunciPreview,
        bobot,
        error: "Minimal isi OPSI_A dan OPSI_B (teks atau gambar)"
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
          gambarPreview: "-",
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
          gambarPreview: "-",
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
        gambarPreview: "-",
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
        gambarPreview: "-",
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

  const optImgCount = pilihan.filter((p) => !!p.gambarUrl).length;
  const imgBadges = [];
  if (gambarUrl) imgBadges.push("Soal");
  if (optImgCount > 0) imgBadges.push(`${optImgCount} Opsi`);

  return {
    valid: true,
    tipeLabel: tipeSoal,
    pertanyaanPreview: previewText,
    gambarPreview: imgBadges.length > 0 ? imgBadges.join(" + ") : "-",
    kunciPreview,
    bobot,
    data: {
      tipeSoal,
      pertanyaan,
      gambarUrl: gambarUrl || null,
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

    await updateDoc(doc(db, "question_banks", bankId), {
      jumlahSoal: increment(savedCount)
    }).catch(() => { });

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