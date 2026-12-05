// ==========================================================================
// E-EXAM SMKN 1 JONGGAT - QUESTION BANK (ISOLASI PER GURU), EXPORT & IMAGE PREVIEW
// Dikembangkan oleh Sahroni
// ==========================================================================

import { db } from "./firebase-config.js";
import { openModal, closeModal } from "./ui-layout.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  increment,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

let currentUser = null;
let cachedSubjects = [];
let cachedBanks = [];
let activeBank = null;
let activeBankQuestions = [];

function isAdminUser() {
  return currentUser?.role === "admin";
}

function canManageBank(bank) {
  if (!bank || !currentUser) return false;
  if (isAdminUser()) return true;
  return bank.createdBy === currentUser.uid;
}

// Konversi otomatis link berbagi Google Drive menjadi direct image link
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

// Pastikan pustaka SheetJS (Excel) tersedia sebelum membuat file .xlsx
async function ensureXlsxReady() {
  if (typeof window.XLSX !== "undefined") return true;
  return new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });
}

document.addEventListener("app:userReady", async (e) => {
  currentUser = e.detail;

  const rawPage = window.location.pathname.split("/").pop() || "";
  const page = rawPage.endsWith(".html") ? rawPage : `${rawPage}.html`;

  if (page === "bank-soal.html") {
    await initBankSoalPage();
  }
});

async function initBankSoalPage() {
  // 1. Muat daftar mata pelajaran
  const subSnap = await getDocs(collection(db, "subjects"));
  cachedSubjects = [];
  subSnap.forEach((d) => cachedSubjects.push({ id: d.id, ...d.data() }));
  cachedSubjects.sort((a, b) => (a.namaMapel || "").localeCompare(b.namaMapel || ""));

  const filterMapel = document.getElementById("filterBankMapel");
  const bankSubjectSelect = document.getElementById("bankSubjectId");

  const subjectOptionsHtml = cachedSubjects
    .map((s) => `<option value="${s.id}">${escapeHtml(s.kodeMapel)} — ${escapeHtml(s.namaMapel)}</option>`)
    .join("");

  filterMapel.innerHTML = `<option value="all">Semua Mata Pelajaran</option>` + subjectOptionsHtml;
  bankSubjectSelect.innerHTML =
    `<option value="">-- Pilih Mata Pelajaran --</option>` + subjectOptionsHtml;

  filterMapel.addEventListener("change", renderBanksGrid);

  // Pasang pratinjau gambar langsung, kolom URL gambar opsi A-E & tombol Export Excel
  setupMainImagePreview();
  ensureOptionImageInputs();
  setupExportExcelButton();

  // 2. Simpan Wadah Bank Soal Baru
  document.getElementById("bankForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const judulBank = document.getElementById("bankJudul").value.trim();
    const subjectId = document.getElementById("bankSubjectId").value;
    const tingkat = document.getElementById("bankTingkat").value;

    if (!subjectId) {
      alert("Pilih mata pelajaran terlebih dahulu.");
      return;
    }

    try {
      await addDoc(collection(db, "question_banks"), {
        judulBank,
        subjectId,
        tingkat,
        createdBy: currentUser.uid,
        creatorName: currentUser.namaLengkap || "",
        jumlahSoal: 0,
        createdAt: serverTimestamp()
      });
      document.getElementById("bankForm").reset();
      closeModal("bankModal");
      await loadQuestionBanks();
    } catch (err) {
      alert("Gagal membuat bank soal: " + err.message);
    }
  });

  // 3. Tutup Detail Bank Soal
  document.getElementById("btnCloseBankDetail").addEventListener("click", () => {
    activeBank = null;
    document.getElementById("selectedBankSection").classList.add("hidden");
  });

  // 4. Tombol Buka Modal Tambah Butir Soal Baru
  document.getElementById("btnOpenQuestionModal").addEventListener("click", () => {
    if (!activeBank || !canManageBank(activeBank)) return;
    resetQuestionForm();
  });

  // 5. Simpan Butir Soal (Memisahkan Data Publik & Kunci Jawaban Terproteksi)
  document.getElementById("questionForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!activeBank || !canManageBank(activeBank)) return;

    const editId = document.getElementById("editQuestionId").value;
    const tipeSoal = document.getElementById("qTypeSelect").value;
    const bobot = parseFloat(document.getElementById("qBobot").value) || 1;
    const pertanyaan = document.getElementById("qPertanyaan").value.trim();
    const gambarUrl = normalizeDirectImageUrl(document.getElementById("qGambarUrl").value) || null;
    const pembahasan = document.getElementById("qPembahasan").value.trim();

    let pilihan = [];
    let kunciJawaban = null;
    let variasiIsian = [];

    if (tipeSoal === "pg" || tipeSoal === "pg_kompleks") {
      const letters = ["A", "B", "C", "D", "E"];
      letters.forEach((ltr) => {
        let teks = document.getElementById(`opt${ltr}`).value.trim();
        let optGambar =
          normalizeDirectImageUrl(document.getElementById(`optImg${ltr}`)?.value || "") || null;

        if (
          !optGambar &&
          (/^https?:\/\/\S+\.(png|jpe?g|gif|webp|svg)(\?\S*)?$/i.test(teks) ||
            /^https:\/\/(drive\.google\.com|lh3\.googleusercontent\.com)\/\S+$/i.test(teks))
        ) {
          optGambar = normalizeDirectImageUrl(teks);
          teks = "";
        }

        if (teks || optGambar) {
          pilihan.push({ id: ltr, teks, gambarUrl: optGambar });
        }
      });

      if (pilihan.length < 2) {
        alert("Minimal harus mengisi 2 pilihan jawaban (teks atau gambar).");
        return;
      }

      const checkedBoxes = Array.from(document.querySelectorAll(".key-check:checked")).map(
        (cb) => cb.value
      );
      const validChecked = checkedBoxes.filter((k) => pilihan.some((p) => p.id === k));

      if (tipeSoal === "pg" && validChecked.length !== 1) {
        alert("Untuk Pilihan Ganda biasa, centang tepat 1 kunci jawaban yang benar.");
        return;
      }
      if (tipeSoal === "pg_kompleks" && validChecked.length < 1) {
        alert("Untuk Pilihan Ganda Kompleks, centang minimal 1 kunci jawaban yang benar.");
        return;
      }

      kunciJawaban = tipeSoal === "pg" ? validChecked[0] : validChecked;
    } else if (tipeSoal === "benar_salah") {
      pilihan = [
        { id: "BENAR", teks: "BENAR" },
        { id: "SALAH", teks: "SALAH" }
      ];
      kunciJawaban = document.getElementById("qKunciBs").value;
    } else if (tipeSoal === "isian_singkat") {
      const rawIsian = document.getElementById("qKunciIsian").value.trim();
      if (!rawIsian) {
        alert("Masukkan kunci jawaban untuk soal Isian Singkat.");
        return;
      }
      variasiIsian = rawIsian
        .split(",")
        .map((v) => v.trim().toLowerCase())
        .filter((v) => v.length > 0);
      kunciJawaban = variasiIsian[0];
    } else if (tipeSoal === "esai") {
      kunciJawaban = null;
    }

    const publicQuestionData = {
      bankId: activeBank.id,
      subjectId: activeBank.subjectId,
      tipeSoal,
      pertanyaan,
      gambarUrl,
      pilihan,
      bobot,
      createdBy: activeBank.createdBy || currentUser.uid,
      updatedAt: serverTimestamp()
    };

    const privateAnswerData = {
      kunciJawaban,
      variasiIsian,
      pembahasan,
      updatedAt: serverTimestamp()
    };

    try {
      if (editId) {
        await updateDoc(doc(db, "questions", editId), publicQuestionData);
        await setDoc(doc(db, "questions", editId, "private", "answer_key"), privateAnswerData);
      } else {
        const newQuestionRef = await addDoc(collection(db, "questions"), {
          ...publicQuestionData,
          createdAt: serverTimestamp()
        });
        await setDoc(
          doc(db, "questions", newQuestionRef.id, "private", "answer_key"),
          privateAnswerData
        );
        await updateDoc(doc(db, "question_banks", activeBank.id), {
          jumlahSoal: increment(1)
        });
      }

      closeModal("questionModal");
      await loadQuestionBanks();
      await openBankDetail(activeBank.id);
    } catch (err) {
      alert("Gagal menyimpan butir soal: " + err.message);
    }
  });

  // 6. Fitur Gunakan Kembali Soal dari Bank Lain (Hanya dari bank milik guru yang sama)
  const btnOpenReuse = document.getElementById("btnOpenReuseModal");
  const reuseSelect = document.getElementById("reuseSourceBankSelect");
  const btnConfirmReuse = document.getElementById("btnConfirmReuseQuestions");

  if (btnOpenReuse && reuseSelect && btnConfirmReuse) {
    btnOpenReuse.addEventListener("click", () => {
      if (!activeBank || !canManageBank(activeBank)) return;
      const otherBanks = cachedBanks.filter((b) => b.id !== activeBank.id);
      reuseSelect.innerHTML =
        `<option value="">-- Pilih Bank Soal Sumber --</option>` +
        otherBanks
          .map((b) => `<option value="${b.id}">${escapeHtml(b.judulBank)} (${b.jumlahSoal || 0} Soal)</option>`)
          .join("");
      document.getElementById("reuseQuestionsList").innerHTML =
        `<p style="color: var(--text-muted); font-size: 13px;">Pilih bank soal sumber milik Anda di atas untuk menampilkan daftar soal.</p>`;
      openModal("reuseQuestionModal");
    });

    reuseSelect.addEventListener("change", async () => {
      const sourceId = reuseSelect.value;
      const container = document.getElementById("reuseQuestionsList");
      if (!sourceId) {
        container.innerHTML = "";
        return;
      }

      const sourceBank = cachedBanks.find((b) => b.id === sourceId);
      if (!sourceBank || !canManageBank(sourceBank)) {
        container.innerHTML = `<p style="font-size: 13px; color: #B91C1C;">Anda tidak memiliki akses ke bank soal sumber ini.</p>`;
        return;
      }

      container.innerHTML = `<p style="font-size: 13px;">Memuat soal dari bank sumber...</p>`;
      const qSnap = await getDocs(query(collection(db, "questions"), where("bankId", "==", sourceId)));
      if (qSnap.empty) {
        container.innerHTML = `<p style="font-size: 13px; color: var(--text-muted);">Bank soal ini belum memiliki butir soal.</p>`;
        return;
      }

      let html = "";
      qSnap.forEach((d) => {
        const q = d.data();
        html += `
          <label style="display: flex; align-items: flex-start; gap: 10px; padding: 10px; border: 1px solid var(--border-color); border-radius: 8px; cursor: pointer;">
            <input type="checkbox" class="reuse-q-check" value="${d.id}" style="margin-top: 4px;" />
            <div>
              <span class="badge badge-blue">${formatQuestionType(q.tipeSoal)}</span>
              <span class="badge badge-navy">Bobot: ${q.bobot}</span>
              <p style="font-size: 13.5px; margin-top: 6px; color: var(--text-primary);">${escapeHtml(q.pertanyaan)}</p>
            </div>
          </label>`;
      });
      container.innerHTML = html;
    });

    btnConfirmReuse.addEventListener("click", async () => {
      const selectedIds = Array.from(document.querySelectorAll(".reuse-q-check:checked")).map(
        (cb) => cb.value
      );
      if (selectedIds.length === 0) {
        alert("Pilih minimal satu soal untuk disalin.");
        return;
      }

      btnConfirmReuse.disabled = true;
      btnConfirmReuse.textContent = "Menyalin Soal...";

      try {
        for (const oldQId of selectedIds) {
          const oldQSnap = await getDoc(doc(db, "questions", oldQId));
          const oldKeySnap = await getDoc(doc(db, "questions", oldQId, "private", "answer_key"));
          if (!oldQSnap.exists()) continue;

          const qData = oldQSnap.data();
          const newQRef = await addDoc(collection(db, "questions"), {
            bankId: activeBank.id,
            subjectId: activeBank.subjectId,
            tipeSoal: qData.tipeSoal,
            pertanyaan: qData.pertanyaan,
            gambarUrl: qData.gambarUrl || null,
            pilihan: qData.pilihan || [],
            bobot: qData.bobot || 1,
            createdBy: currentUser.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          });

          const keyData = oldKeySnap.exists()
            ? oldKeySnap.data()
            : { kunciJawaban: null, variasiIsian: [], pembahasan: "" };

          await setDoc(doc(db, "questions", newQRef.id, "private", "answer_key"), {
            kunciJawaban: keyData.kunciJawaban ?? null,
            variasiIsian: keyData.variasiIsian || [],
            pembahasan: keyData.pembahasan || "",
            updatedAt: serverTimestamp()
          });
        }

        await updateDoc(doc(db, "question_banks", activeBank.id), {
          jumlahSoal: increment(selectedIds.length)
        });

        closeModal("reuseQuestionModal");
        await loadQuestionBanks();
        await openBankDetail(activeBank.id);
      } catch (err) {
        alert("Gagal menyalin soal: " + err.message);
      } finally {
        btnConfirmReuse.disabled = false;
        btnConfirmReuse.textContent = "Salin Soal Terpilih ke Bank Ini";
      }
    });
  }

  await loadQuestionBanks();
}

// ==========================================================================
// PRATINJAU GAMBAR LANGSUNG DI MODAL SOAL & OPSI A-E
// ==========================================================================
function bindLiveImagePreview(inputEl, previewBoxId, maxHeight = 140) {
  if (!inputEl) return;
  let box = document.getElementById(previewBoxId);
  if (!box) {
    box = document.createElement("div");
    box.id = previewBoxId;
    box.style.cssText = "margin-top: 6px; font-size: 12px;";
    inputEl.insertAdjacentElement("afterend", box);
  }

  const updatePreview = () => {
    const normalized = normalizeDirectImageUrl(inputEl.value);
    if (!normalized) {
      box.innerHTML = "";
      return;
    }

    if (normalized !== inputEl.value.trim()) {
      inputEl.value = normalized;
    }

    box.innerHTML = `<span style="color: #0369A1;">Memeriksa tampilan gambar...</span>`;
    const img = new Image();
    img.onload = () => {
      box.innerHTML = `
        <div style="display: inline-flex; flex-direction: column; gap: 4px; padding: 6px; background: #F0FDF4; border: 1px solid #86EFAC; border-radius: 8px;">
          <img src="${escapeHtml(normalized)}" alt="Pratinjau" style="max-height: ${maxHeight}px; max-width: 100%; border-radius: 6px; object-fit: contain;" />
          <span style="color: #15803D; font-weight: 600;">✓ Gambar valid &amp; siap tampil di layar siswa</span>
        </div>`;
    };
    img.onerror = () => {
      box.innerHTML = `
        <div style="padding: 6px 10px; background: #FEF2F2; border: 1px solid #FCA5A5; border-radius: 6px; color: #B91C1C;">
          ⚠ <strong>Gambar gagal dimuat!</strong> Pastikan memakai <em>Direct Link</em> (.jpg/.png), izin Google Drive publik, atau jalur lokal <code>assets/img/soal/...</code>.
        </div>`;
    };
    img.src = normalized;
  };

  if (!inputEl.dataset.previewBound) {
    inputEl.dataset.previewBound = "true";
    inputEl.type = "text";
    inputEl.placeholder = "https://... atau assets/img/soal/gambar.png";
    inputEl.addEventListener("input", updatePreview);
    inputEl.addEventListener("change", updatePreview);
  }

  updatePreview();
}

function setupMainImagePreview() {
  const mainImgInput = document.getElementById("qGambarUrl");
  bindLiveImagePreview(mainImgInput, "qGambarPreviewBox", 160);
}

function ensureOptionImageInputs() {
  const letters = ["A", "B", "C", "D", "E"];
  letters.forEach((ltr) => {
    const textInput = document.getElementById(`opt${ltr}`);
    if (!textInput) return;

    let imgInput = document.getElementById(`optImg${ltr}`);
    if (!imgInput) {
      imgInput = document.createElement("input");
      imgInput.type = "text";
      imgInput.id = `optImg${ltr}`;
      imgInput.className = textInput.className || "form-control";
      imgInput.placeholder = `URL Gambar Opsi ${ltr} (Opsional)`;
      imgInput.style.fontSize = "12.5px";

      const parent = textInput.parentElement;
      if (parent && window.getComputedStyle(parent).display === "flex") {
        const stack = document.createElement("div");
        stack.style.cssText = "flex: 1; display: flex; flex-direction: column; gap: 6px;";
        parent.insertBefore(stack, textInput);
        stack.appendChild(textInput);
        stack.appendChild(imgInput);
      } else {
        imgInput.style.marginTop = "6px";
        textInput.insertAdjacentElement("afterend", imgInput);
      }
    }

    bindLiveImagePreview(imgInput, `optImgPreview${ltr}`, 100);
  });
}

// ==========================================================================
// FITUR EXPORT SOAL KE FILE EXCEL (.XLSX)
// ==========================================================================
function setupExportExcelButton() {
  let exportBtn = document.getElementById("btnExportQuestionsExcel");

  if (!exportBtn) {
    const importBtn =
      document.getElementById("btnOpenImportExcelModal") ||
      document.getElementById("btnOpenImportQuestionModal") ||
      document.getElementById("btnOpenImportModal") ||
      Array.from(document.querySelectorAll("button")).find((b) =>
        /import/i.test(b.textContent || "")
      );

    exportBtn = document.createElement("button");
    exportBtn.type = "button";
    exportBtn.id = "btnExportQuestionsExcel";
    exportBtn.className = "btn btn-outline btn-sm";
    exportBtn.style.borderColor = "#047857";
    exportBtn.style.color = "#047857";
    exportBtn.innerHTML = `<i class="ri-file-excel-2-line"></i> Export Soal (Excel)`;

    if (importBtn) {
      importBtn.insertAdjacentElement("afterend", exportBtn);
    } else {
      const addBtn = document.getElementById("btnOpenQuestionModal");
      if (addBtn) {
        addBtn.insertAdjacentElement("afterend", exportBtn);
      }
    }
  } else {
    exportBtn.classList.add("btn", "btn-outline", "btn-sm");
  }

  if (!exportBtn.dataset.boundExport) {
    exportBtn.dataset.boundExport = "true";
    exportBtn.addEventListener("click", () => exportQuestionsToExcel(exportBtn));
  }
}

function mapQuestionToExcelRow(q, index, bankTitle = "") {
  const optMap = {};
  const optImgMap = {};
  if (Array.isArray(q.pilihan)) {
    q.pilihan.forEach((p) => {
      if (p?.id) {
        const key = String(p.id).toUpperCase();
        optMap[key] = p.teks || "";
        optImgMap[key] = p.gambarUrl || "";
      }
    });
  }

  const rawKey = q.privateData?.kunciJawaban;
  const variasi = q.privateData?.variasiIsian;
  let kunciStr = "";

  if (q.tipeSoal === "isian_singkat" && Array.isArray(variasi) && variasi.length > 0) {
    kunciStr = variasi.join(", ");
  } else if (Array.isArray(rawKey)) {
    kunciStr = rawKey.join(", ");
  } else if (rawKey !== null && rawKey !== undefined) {
    kunciStr = String(rawKey);
  }

  const row = {};
  if (bankTitle) {
    row["Bank_Soal"] = bankTitle;
  }

  row["No"] = index + 1;
  row["Tipe_Soal"] = q.tipeSoal || "pg";
  row["Pertanyaan"] = q.pertanyaan || "";
  row["Opsi_A"] = optMap.A || "";
  row["Opsi_A_Gambar"] = optImgMap.A || "";
  row["Opsi_B"] = optMap.B || "";
  row["Opsi_B_Gambar"] = optImgMap.B || "";
  row["Opsi_C"] = optMap.C || "";
  row["Opsi_C_Gambar"] = optImgMap.C || "";
  row["Opsi_D"] = optMap.D || "";
  row["Opsi_D_Gambar"] = optImgMap.D || "";
  row["Opsi_E"] = optMap.E || "";
  row["Opsi_E_Gambar"] = optImgMap.E || "";
  row["Kunci_Jawaban"] = kunciStr;
  row["Bobot"] = Number(q.bobot) || 1;
  row["Pembahasan"] = q.privateData?.pembahasan || "";
  row["Gambar_URL"] = q.gambarUrl || "";

  return row;
}

async function exportQuestionsToExcel(btnEl) {
  const originalHtml = btnEl.innerHTML;
  btnEl.disabled = true;
  btnEl.innerHTML = `<i class="ri-loader-4-line"></i> Menyiapkan Excel...`;

  try {
    const ready = await ensureXlsxReady();
    if (!ready) {
      alert("Pustaka Excel gagal dimuat. Periksa koneksi internet Anda lalu coba lagi.");
      return;
    }

    const subjectMap = {};
    cachedSubjects.forEach((s) => (subjectMap[s.id] = s.namaMapel));

    const dateStamp = new Date().toISOString().slice(0, 10);
    const wb = window.XLSX.utils.book_new();

    if (activeBank) {
      let questionsToExport = activeBankQuestions;

      if (!questionsToExport || questionsToExport.length === 0) {
        const qSnap = await getDocs(
          query(collection(db, "questions"), where("bankId", "==", activeBank.id))
        );
        questionsToExport = [];
        for (const d of qSnap.docs) {
          const keySnap = await getDoc(doc(db, "questions", d.id, "private", "answer_key"));
          questionsToExport.push({
            id: d.id,
            ...d.data(),
            privateData: keySnap.exists() ? keySnap.data() : {}
          });
        }
      }

      if (questionsToExport.length === 0) {
        alert(`Bank soal "${activeBank.judulBank}" belum memiliki butir soal untuk di-export.`);
        return;
      }

      const rows = questionsToExport.map((q, idx) => mapQuestionToExcelRow(q, idx));
      const wsSoal = window.XLSX.utils.json_to_sheet(rows);
      window.XLSX.utils.book_append_sheet(wb, wsSoal, "Daftar_Soal");

      const infoRows = [
        { Keterangan: "Judul Bank Soal", Detail: activeBank.judulBank || "-" },
        { Keterangan: "Mata Pelajaran", Detail: subjectMap[activeBank.subjectId] || "-" },
        { Keterangan: "Tingkat Kelas", Detail: activeBank.tingkat || "-" },
        { Keterangan: "Penyusun", Detail: activeBank.creatorName || "-" },
        { Keterangan: "Total Butir Soal", Detail: `${questionsToExport.length} Soal` },
        { Keterangan: "Tanggal Backup", Detail: new Date().toLocaleString("id-ID") }
      ];
      const wsInfo = window.XLSX.utils.json_to_sheet(infoRows);
      window.XLSX.utils.book_append_sheet(wb, wsInfo, "Info_Bank_Soal");

      const safeTitle = (activeBank.judulBank || "Bank_Soal")
        .replace(/[^a-zA-Z0-9_-]+/g, "_")
        .replace(/^_+|_+$/g, "");
      window.XLSX.writeFile(wb, `Backup_Soal_${safeTitle}_${dateStamp}.xlsx`);
      return;
    }

    const filterMapel = document.getElementById("filterBankMapel")?.value || "all";
    const targetBanks = cachedBanks.filter(
      (b) => filterMapel === "all" || b.subjectId === filterMapel
    );

    if (targetBanks.length === 0) {
      alert("Tidak ada bank soal yang tersedia untuk di-export.");
      return;
    }

    const allCombinedRows = [];
    const usedSheetNames = new Set(["Semua_Soal"]);

    for (const bank of targetBanks) {
      const qSnap = await getDocs(query(collection(db, "questions"), where("bankId", "==", bank.id)));
      if (qSnap.empty) continue;

      const bankQuestions = [];
      for (const d of qSnap.docs) {
        const keySnap = await getDoc(doc(db, "questions", d.id, "private", "answer_key"));
        bankQuestions.push({
          id: d.id,
          ...d.data(),
          privateData: keySnap.exists() ? keySnap.data() : {}
        });
      }

      bankQuestions.forEach((q, idx) => {
        allCombinedRows.push(mapQuestionToExcelRow(q, idx, bank.judulBank));
      });

      let baseSheetName = (bank.judulBank || "Bank_Soal")
        .replace(/[:\\/?*\[\]]/g, " ")
        .trim()
        .slice(0, 27);
      let sheetName = baseSheetName || "Bank_Soal";
      let counter = 2;
      while (usedSheetNames.has(sheetName)) {
        sheetName = `${baseSheetName.slice(0, 24)}_${counter++}`;
      }
      usedSheetNames.add(sheetName);

      const bankRows = bankQuestions.map((q, idx) => mapQuestionToExcelRow(q, idx));
      const wsBank = window.XLSX.utils.json_to_sheet(bankRows);
      window.XLSX.utils.book_append_sheet(wb, wsBank, sheetName);
    }

    if (allCombinedRows.length === 0) {
      alert("Seluruh bank soal pada filter ini masih kosong (0 butir soal).");
      return;
    }

    const wsAll = window.XLSX.utils.json_to_sheet(allCombinedRows);
    window.XLSX.utils.book_append_sheet(wb, wsAll, "Semua_Soal");
    window.XLSX.writeFile(wb, `Backup_Bank_Soal_SMKN1Jonggat_${dateStamp}.xlsx`);
  } catch (err) {
    console.error("Gagal meng-export soal ke Excel:", err);
    alert("Gagal meng-export soal: " + err.message);
  } finally {
    btnEl.disabled = false;
    btnEl.innerHTML = originalHtml;
  }
}

// ==========================================================================
// MUAT DAFTAR BANK SOAL (ISOLASI PER GURU, ADMIN MELIHAT SEMUA)
// ==========================================================================
async function loadQuestionBanks() {
  const bankQuery = isAdminUser()
    ? collection(db, "question_banks")
    : query(collection(db, "question_banks"), where("createdBy", "==", currentUser.uid));

  const questionQuery = isAdminUser()
    ? collection(db, "questions")
    : query(collection(db, "questions"), where("createdBy", "==", currentUser.uid));

  const [bankSnap, qSnap] = await Promise.all([
    getDocs(bankQuery),
    getDocs(questionQuery)
  ]);

  const realCountMap = {};
  qSnap.forEach((d) => {
    const bId = d.data().bankId;
    if (bId) {
      realCountMap[bId] = (realCountMap[bId] || 0) + 1;
    }
  });

  cachedBanks = [];
  const syncPromises = [];

  bankSnap.forEach((d) => {
    const data = d.data();
    if (!canManageBank(data)) return;

    const realCount = realCountMap[d.id] || 0;
    cachedBanks.push({ id: d.id, ...data, jumlahSoal: realCount });

    if ((data.jumlahSoal || 0) !== realCount) {
      syncPromises.push(
        updateDoc(doc(db, "question_banks", d.id), { jumlahSoal: realCount }).catch(() => { })
      );
    }
  });

  cachedBanks.sort((a, b) => (a.judulBank || "").localeCompare(b.judulBank || ""));

  if (syncPromises.length > 0) {
    await Promise.all(syncPromises);
  }

  renderBanksGrid();
}

function renderBanksGrid() {
  const grid = document.getElementById("questionBanksGrid");
  const filterMapel = document.getElementById("filterBankMapel").value;

  const subjectMap = {};
  cachedSubjects.forEach((s) => (subjectMap[s.id] = s.namaMapel));

  const filtered = cachedBanks.filter(
    (b) => filterMapel === "all" || b.subjectId === filterMapel
  );

  if (filtered.length === 0) {
    const emptyMsg = isAdminUser()
      ? 'Belum ada Bank Soal pada filter ini. Klik "+ Buat Bank Soal Baru" untuk memulai.'
      : 'Belum ada Bank Soal milik Anda pada filter ini. Klik "+ Buat Bank Soal Baru" untuk membuat bank soal pribadi Anda.';
    grid.innerHTML = `
      <div class="alert-box alert-info" style="grid-column: 1 / -1; margin-bottom: 0;">
        <i class="ri-folder-info-line"></i>
        <span>${emptyMsg}</span>
      </div>`;
    return;
  }

  grid.innerHTML = filtered
    .map((b) => {
      const mapelName = subjectMap[b.subjectId] || "Mata Pelajaran";
      return `
        <div class="item-card">
          <div>
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
              <span class="badge badge-blue">${escapeHtml(mapelName)}</span>
              <span class="badge badge-navy">Kelas ${escapeHtml(b.tingkat)}</span>
            </div>
            <h4>${escapeHtml(b.judulBank)}</h4>
            <div class="item-card-meta">
              <div><i class="ri-file-list-2-line"></i> Jumlah Butir Soal: <strong>${b.jumlahSoal || 0} Soal</strong></div>
              <div><i class="ri-user-line"></i> Penyusun: ${escapeHtml(b.creatorName || "-")}</div>
            </div>
          </div>
          <div style="display: flex; gap: 8px;">
            <button type="button" class="btn btn-primary btn-sm" style="flex: 1;" onclick="window.openBankQuestions('${b.id}')">
              <i class="ri-edit-box-line"></i> Kelola Butir Soal
            </button>
            <button type="button" class="btn btn-danger btn-sm" onclick="window.deleteBankItem('${b.id}', '${escapeHtml(b.judulBank)}')">
              <i class="ri-delete-bin-line"></i>
            </button>
          </div>
        </div>`;
    })
    .join("");
}

window.openBankQuestions = async (bankId) => {
  await openBankDetail(bankId);
};

async function openBankDetail(bankId) {
  const bank = cachedBanks.find((b) => b.id === bankId);
  if (!bank || !canManageBank(bank)) {
    alert("Anda tidak memiliki akses untuk membuka bank soal ini.");
    return;
  }
  activeBank = bank;

  const section = document.getElementById("selectedBankSection");
  const titleEl = document.getElementById("selectedBankTitle");
  const listContainer = document.getElementById("questionsListContainer");

  titleEl.textContent = `${bank.judulBank} (Kelas ${bank.tingkat})`;
  section.classList.remove("hidden");
  listContainer.innerHTML = `<div class="alert-box alert-info">Memuat butir soal &amp; kunci terproteksi...</div>`;
  section.scrollIntoView({ behavior: "smooth" });

  const qSnap = await getDocs(query(collection(db, "questions"), where("bankId", "==", bankId)));
  activeBankQuestions = [];

  for (const d of qSnap.docs) {
    const keySnap = await getDoc(doc(db, "questions", d.id, "private", "answer_key"));
    activeBankQuestions.push({
      id: d.id,
      ...d.data(),
      privateData: keySnap.exists() ? keySnap.data() : {}
    });
  }

  if ((bank.jumlahSoal || 0) !== activeBankQuestions.length) {
    bank.jumlahSoal = activeBankQuestions.length;
    renderBanksGrid();
    updateDoc(doc(db, "question_banks", bankId), {
      jumlahSoal: activeBankQuestions.length
    }).catch(() => { });
  }

  if (activeBankQuestions.length === 0) {
    listContainer.innerHTML = `
      <div class="alert-box alert-info" style="margin-bottom: 0;">
        <i class="ri-information-line"></i>
        <span>Bank soal ini masih kosong. Klik "+ Tambah Butir Soal" atau salin dari bank soal lain.</span>
      </div>`;
    return;
  }

  listContainer.innerHTML = activeBankQuestions
    .map((q, idx) => {
      const keyVal = q.privateData?.kunciJawaban;
      const keyDisplay = Array.isArray(keyVal) ? keyVal.join(", ") : keyVal || "Koreksi Manual Guru";
      const safeMainImg = normalizeDirectImageUrl(q.gambarUrl);
      const optionsHtml =
        (q.tipeSoal === "pg" || q.tipeSoal === "pg_kompleks") && Array.isArray(q.pilihan)
          ? `<div style="display: grid; gap: 6px; margin: 10px 0; padding-left: 10px;">
              ${q.pilihan
            .map((opt) => {
              const isCorrect = Array.isArray(keyVal)
                ? keyVal.includes(opt.id)
                : keyVal === opt.id;
              const optText = opt.teks ? ` ${escapeHtml(opt.teks)}` : "";
              const safeOptImg = normalizeDirectImageUrl(opt.gambarUrl);
              const optImg = safeOptImg
                ? `<br><img src="${escapeHtml(safeOptImg)}" alt="Gambar Opsi ${opt.id}" onerror="this.outerHTML='<span style=&quot;display:inline-block;margin-top:4px;font-size:12px;color:#B91C1C;&quot;>⚠ Gambar opsi gagal dimuat (periksa link)</span>'" style="max-height: 110px; border-radius: 6px; margin-top: 4px; border: 1px solid #CBD5E1;" />`
                : "";
              return `<div style="font-size: 13.5px; color: ${isCorrect ? "#047857" : "var(--text-secondary)"}; font-weight: ${isCorrect ? "700" : "400"};">
                    ${opt.id}.${optText} ${isCorrect ? "✓" : ""}
                    ${optImg}
                  </div>`;
            })
            .join("")}
            </div>`
          : "";

      return `
        <div style="border: 1px solid var(--border-color); border-radius: 12px; padding: 16px; background: #F8FAFC;">
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 10px;">
            <div>
              <span class="badge badge-navy">No. ${idx + 1}</span>
              <span class="badge badge-blue">${formatQuestionType(q.tipeSoal)}</span>
              <span class="badge badge-success">Bobot: ${q.bobot}</span>
            </div>
            <div>
              <button type="button" class="btn btn-outline btn-sm" onclick="window.editQuestionItem('${q.id}')">
                <i class="ri-edit-line"></i> Edit
              </button>
              <button type="button" class="btn btn-danger btn-sm" onclick="window.deleteQuestionItem('${q.id}')">
                <i class="ri-delete-bin-line"></i> Hapus
              </button>
            </div>
          </div>
          <p style="font-size: 14.5px; font-weight: 600; color: var(--navy-900); white-space: pre-line;">${escapeHtml(q.pertanyaan)}</p>
          ${safeMainImg
          ? `<img src="${escapeHtml(safeMainImg)}" alt="Lampiran Soal" onerror="this.outerHTML='<div style=&quot;margin-top:8px;padding:8px 12px;background:#FEF2F2;border:1px solid #FCA5A5;border-radius:8px;font-size:12.5px;color:#B91C1C;&quot;>⚠ Gambar lampiran gagal dimuat dari URL. Klik Edit untuk mengganti dengan Direct Link gambar yang valid.</div>'" style="max-height: 180px; border-radius: 8px; margin-top: 8px;" />`
          : ""
        }
          ${optionsHtml}
          <div style="margin-top: 10px; padding-top: 8px; border-top: 1px dashed #CBD5E1; font-size: 12.5px; color: #065F46;">
            <strong><i class="ri-lock-password-line"></i> Kunci Terproteksi:</strong> ${escapeHtml(keyDisplay)}
            ${q.privateData?.pembahasan ? `<br><span style="color: var(--text-muted);">Pembahasan: ${escapeHtml(q.privateData.pembahasan)}</span>` : ""}
          </div>
        </div>`;
    })
    .join("");
}

function resetQuestionForm() {
  setupMainImagePreview();
  ensureOptionImageInputs();
  document.getElementById("editQuestionId").value = "";
  document.getElementById("questionModalTitle").textContent = "Tambah Butir Soal Baru";
  document.getElementById("questionForm").reset();
  document.getElementById("qTypeSelect").value = "pg";
  document.getElementById("qBobot").value = "2";
  document.querySelectorAll(".key-check").forEach((cb) => (cb.checked = false));

  const mainPrev = document.getElementById("qGambarPreviewBox");
  if (mainPrev) mainPrev.innerHTML = "";

  ["A", "B", "C", "D", "E"].forEach((ltr) => {
    const imgEl = document.getElementById(`optImg${ltr}`);
    if (imgEl) imgEl.value = "";
    const optPrev = document.getElementById(`optImgPreview${ltr}`);
    if (optPrev) optPrev.innerHTML = "";
  });

  document.getElementById("pgOptionsSection").classList.remove("hidden");
  document.getElementById("bsKeySection").classList.add("hidden");
  document.getElementById("isianKeySection").classList.add("hidden");
}

window.editQuestionItem = (qId) => {
  if (!activeBank || !canManageBank(activeBank)) return;
  const q = activeBankQuestions.find((item) => item.id === qId);
  if (!q) return;

  resetQuestionForm();
  document.getElementById("editQuestionId").value = q.id;
  document.getElementById("questionModalTitle").textContent = "Edit Butir Soal";
  document.getElementById("qTypeSelect").value = q.tipeSoal;
  document.getElementById("qBobot").value = q.bobot || 1;
  document.getElementById("qPertanyaan").value = q.pertanyaan || "";

  const mainUrlEl = document.getElementById("qGambarUrl");
  mainUrlEl.value = q.gambarUrl || "";
  mainUrlEl.dispatchEvent(new Event("change"));

  document.getElementById("qPembahasan").value = q.privateData?.pembahasan || "";

  document.getElementById("pgOptionsSection").classList.toggle(
    "hidden",
    q.tipeSoal !== "pg" && q.tipeSoal !== "pg_kompleks"
  );
  document.getElementById("bsKeySection").classList.toggle("hidden", q.tipeSoal !== "benar_salah");
  document.getElementById("isianKeySection").classList.toggle("hidden", q.tipeSoal !== "isian_singkat");

  const keyVal = q.privateData?.kunciJawaban;

  if ((q.tipeSoal === "pg" || q.tipeSoal === "pg_kompleks") && Array.isArray(q.pilihan)) {
    q.pilihan.forEach((opt) => {
      const inputEl = document.getElementById(`opt${opt.id}`);
      if (inputEl) inputEl.value = opt.teks || "";
      const imgEl = document.getElementById(`optImg${opt.id}`);
      if (imgEl) {
        imgEl.value = opt.gambarUrl || "";
        imgEl.dispatchEvent(new Event("change"));
      }
    });
    document.querySelectorAll(".key-check").forEach((cb) => {
      cb.checked = Array.isArray(keyVal) ? keyVal.includes(cb.value) : keyVal === cb.value;
    });
  } else if (q.tipeSoal === "benar_salah") {
    document.getElementById("qKunciBs").value = keyVal || "BENAR";
  } else if (q.tipeSoal === "isian_singkat") {
    const arr = q.privateData?.variasiIsian || [];
    document.getElementById("qKunciIsian").value = arr.join(", ");
  }

  openModal("questionModal");
};

window.deleteQuestionItem = async (qId) => {
  if (!activeBank || !canManageBank(activeBank)) return;
  if (!confirm("Hapus butir soal ini beserta kunci jawabannya secara permanen?")) return;
  try {
    await deleteDoc(doc(db, "questions", qId, "private", "answer_key"));
    await deleteDoc(doc(db, "questions", qId));
    await updateDoc(doc(db, "question_banks", activeBank.id), {
      jumlahSoal: increment(-1)
    });
    await loadQuestionBanks();
    await openBankDetail(activeBank.id);
  } catch (err) {
    alert("Gagal menghapus soal: " + err.message);
  }
};

window.deleteBankItem = async (bankId, judul) => {
  const bank = cachedBanks.find((b) => b.id === bankId);
  if (!bank || !canManageBank(bank)) {
    alert("Anda hanya dapat menghapus bank soal milik Anda sendiri.");
    return;
  }
  if (!confirm(`Hapus wadah bank soal "${judul}"?`)) return;
  try {
    await deleteDoc(doc(db, "question_banks", bankId));
    if (activeBank?.id === bankId) {
      activeBank = null;
      document.getElementById("selectedBankSection").classList.add("hidden");
    }
    await loadQuestionBanks();
  } catch (err) {
    alert("Gagal menghapus bank soal: " + err.message);
  }
};

function formatQuestionType(tipe) {
  const map = {
    pg: "Pilihan Ganda",
    pg_kompleks: "PG Kompleks",
    benar_salah: "Benar / Salah",
    isian_singkat: "Isian Singkat",
    esai: "Esai"
  };
  return map[tipe] || tipe;
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}