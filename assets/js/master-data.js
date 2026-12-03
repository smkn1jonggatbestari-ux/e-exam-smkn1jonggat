// ==========================================================================
// E-EXAM SMKN 1 JONGGAT - MASTER DATA & ADMIN MANAGEMENT MODULE
// Dikembangkan oleh Sahroni
// ==========================================================================

import { db, firebaseConfig } from "./firebase-config.js";
import { openModal, closeModal } from "./ui-layout.js";
import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import {
  collection,
  doc,
  getDocs,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

// Instance Firebase Auth sekunder agar Admin tidak logout saat mendaftarkan Guru/Siswa
function getSecondaryAuth() {
  const existing = getApps().find((a) => a.name === "SecondaryCreatorApp");
  const secondaryApp = existing || initializeApp(firebaseConfig, "SecondaryCreatorApp");
  return getAuth(secondaryApp);
}

// Pastikan pustaka SheetJS (Excel) tersedia sebelum unduh/baca .xlsx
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

let cachedClasses = [];
let cachedSubjects = [];
let cachedUsers = [];
let currentAdminUid = "";

document.addEventListener("app:userReady", async (e) => {
  const profile = e.detail;
  currentAdminUid = profile.uid || "";

  const rawPage = window.location.pathname.split("/").pop() || "";
  const page = rawPage.endsWith(".html") ? rawPage : `${rawPage}.html`;

  if (page === "dashboard-admin.html" && profile.role === "admin") {
    await initAdminDashboard();
  } else if (page === "kelas.html" && profile.role === "admin") {
    await initKelasPage();
  } else if (page === "mapel.html" && profile.role === "admin") {
    await initMapelPage();
  } else if (page === "pengguna.html" && profile.role === "admin") {
    await initPenggunaPage();
  }
});

// ==========================================================================
// A. DASHBOARD ADMIN (STATISTIK REAL-TIME & LOG PELANGGARAN)
// ==========================================================================
async function initAdminDashboard() {
  try {
    const [usersSnap, questionsSnap, examsSnap, classesSnap] = await Promise.all([
      getDocs(collection(db, "users")),
      getDocs(collection(db, "questions")),
      getDocs(query(collection(db, "exams"), where("status", "==", "aktif"))),
      getDocs(collection(db, "classes"))
    ]);

    const classMap = {};
    classesSnap.forEach((d) => {
      classMap[d.id] = d.data();
    });

    let totalSiswa = 0;
    let totalGuru = 0;
    let countX = 0;
    let countXI = 0;
    let countXII = 0;
    const userMap = {};

    usersSnap.forEach((d) => {
      const u = d.data();
      userMap[d.id] = u;
      if (u.role === "siswa") {
        totalSiswa++;
        const cls = classMap[u.classId];
        if (cls) {
          if (cls.tingkat === "X") countX++;
          else if (cls.tingkat === "XI") countXI++;
          else if (cls.tingkat === "XII") countXII++;
        }
      } else if (u.role === "guru") {
        totalGuru++;
      }
    });

    document.getElementById("statTotalSiswa").textContent = totalSiswa;
    document.getElementById("statTotalGuru").textContent = totalGuru;
    document.getElementById("statTotalSoal").textContent = questionsSnap.size;
    document.getElementById("statUjianAktif").textContent = examsSnap.size;

    const maxBase = Math.max(totalSiswa, 1);
    document.getElementById("countKelasX").textContent = `${countX} Siswa`;
    document.getElementById("barKelasX").style.width = `${Math.round((countX / maxBase) * 100)}%`;

    document.getElementById("countKelasXI").textContent = `${countXI} Siswa`;
    document.getElementById("barKelasXI").style.width = `${Math.round((countXI / maxBase) * 100)}%`;

    document.getElementById("countKelasXII").textContent = `${countXII} Siswa`;
    document.getElementById("barKelasXII").style.width = `${Math.round((countXII / maxBase) * 100)}%`;

    // Muat 10 catatan pelanggaran terbaru
    const allExamsSnap = await getDocs(collection(db, "exams"));
    const examMap = {};
    allExamsSnap.forEach((d) => {
      examMap[d.id] = d.data().judulUjian;
    });

    await loadRecentViolations(userMap, examMap);
  } catch (err) {
    console.error("Gagal memuat Dashboard Admin:", err);
    const tbody = document.getElementById("recentViolationsTableBody");
    if (tbody) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" style="text-align: center; padding: 24px; color: #dc2626;">
            Gagal memuat data: ${escapeHtml(err.message)}
          </td>
        </tr>`;
    }
  }
}

async function loadRecentViolations(userMap = {}, examMap = {}) {
  const tbody = document.getElementById("recentViolationsTableBody");
  if (!tbody) return;

  const violSnap = await getDocs(
    query(collection(db, "exam_violations"), orderBy("timestamp", "desc"), limit(10))
  );

  if (violSnap.empty) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" style="text-align: center; padding: 24px; color: var(--text-muted);">
          Belum ada catatan pelanggaran ujian yang terekam.
        </td>
      </tr>`;
    return;
  }

  let rows = "";
  violSnap.forEach((d) => {
    const v = d.data();
    const studentName = userMap[v.studentUid]?.namaLengkap || v.studentUid;
    const examTitle = examMap[v.examId] || v.examId;
    const timeStr = v.timestamp?.toDate
      ? v.timestamp.toDate().toLocaleString("id-ID")
      : "-";
    const badgeClass = v.pelanggaranKe >= 3 ? "badge-danger" : "badge-warning";
    const statusLabel = v.pelanggaranKe >= 3 ? "Pelanggaran Serius" : "Peringatan";

    rows += `
      <tr>
        <td>${timeStr}</td>
        <td><strong>${escapeHtml(studentName)}</strong></td>
        <td>${escapeHtml(examTitle)}</td>
        <td>${escapeHtml(v.deskripsi || v.jenisPelanggaran)}</td>
        <td><span class="badge ${badgeClass}">Ke-${v.pelanggaranKe || 1}</span></td>
        <td><span class="badge ${badgeClass}">${statusLabel}</span></td>
        <td>
          <button type="button" class="btn btn-danger btn-sm" onclick="window.deleteViolationItem('${d.id}')" title="Hapus Catatan Ini">
            <i class="ri-delete-bin-line"></i> Hapus
          </button>
        </td>
      </tr>`;
  });
  tbody.innerHTML = rows;
}

window.deleteViolationItem = async (violationId) => {
  if (!confirm("Hapus catatan pelanggaran ini secara permanen?")) return;
  try {
    await deleteDoc(doc(db, "exam_violations", violationId));
    await initAdminDashboard();
  } catch (err) {
    alert("Gagal menghapus catatan pelanggaran: " + err.message);
  }
};

window.clearAllViolations = async () => {
  if (!confirm("Hapus SEMUA catatan pelanggaran ujian yang tersimpan? Tindakan ini tidak dapat dibatalkan.")) {
    return;
  }
  try {
    const snap = await getDocs(collection(db, "exam_violations"));
    if (snap.empty) {
      alert("Tidak ada data pelanggaran untuk dihapus.");
      return;
    }
    const deletePromises = [];
    snap.forEach((d) => {
      deletePromises.push(deleteDoc(doc(db, "exam_violations", d.id)));
    });
    await Promise.all(deletePromises);
    await initAdminDashboard();
  } catch (err) {
    alert("Gagal membersihkan log pelanggaran: " + err.message);
  }
};

// ==========================================================================
// B. MANAJEMEN KELAS & JURUSAN (X, XI, XII)
// ==========================================================================
async function initKelasPage() {
  const filterSelect = document.getElementById("filterTingkatKelas");
  const classForm = document.getElementById("classForm");
  const btnOpen = document.getElementById("btnOpenClassModal");

  btnOpen.addEventListener("click", () => {
    document.getElementById("editClassId").value = "";
    document.getElementById("classModalTitle").textContent = "Tambah Kelas & Rombel";
    classForm.reset();
    document.getElementById("classTahunAjaran").value = "2026/2027";
  });

  filterSelect.addEventListener("change", renderClassesTable);

  classForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const editId = document.getElementById("editClassId").value;
    const payload = {
      tingkat: document.getElementById("classTingkat").value,
      rombel: document.getElementById("classRombel").value.trim(),
      jurusan: document.getElementById("classJurusan").value.trim(),
      namaKelas: document.getElementById("classNama").value.trim(),
      tahunAjaran: document.getElementById("classTahunAjaran").value.trim()
    };

    try {
      if (editId) {
        await updateDoc(doc(db, "classes", editId), payload);
      } else {
        await addDoc(collection(db, "classes"), {
          ...payload,
          createdAt: serverTimestamp()
        });
      }
      closeModal("classModal");
      await loadClasses();
    } catch (err) {
      alert("Gagal menyimpan data kelas: " + err.message);
    }
  });

  await loadClasses();
}

async function loadClasses() {
  const snap = await getDocs(collection(db, "classes"));
  cachedClasses = [];
  snap.forEach((d) => cachedClasses.push({ id: d.id, ...d.data() }));
  cachedClasses.sort((a, b) => (a.namaKelas || "").localeCompare(b.namaKelas || ""));
  renderClassesTable();
}

function renderClassesTable() {
  const tbody = document.getElementById("classesTableBody");
  const filterVal = document.getElementById("filterTingkatKelas").value;

  const filtered = cachedClasses.filter(
    (c) => filterVal === "all" || c.tingkat === filterVal
  );

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align: center; padding: 24px;">
          Belum ada data kelas pada filter ini. Klik "+ Tambah Kelas / Rombel" untuk menambahkan.
        </td>
      </tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map(
      (c) => `
      <tr>
        <td><strong>${escapeHtml(c.namaKelas)}</strong></td>
        <td><span class="badge badge-navy">Kelas ${escapeHtml(c.tingkat)}</span></td>
        <td>${escapeHtml(c.jurusan)}</td>
        <td>${escapeHtml(c.rombel)}</td>
        <td>${escapeHtml(c.tahunAjaran || "-")}</td>
        <td>
          <button type="button" class="btn btn-outline btn-sm" onclick="window.editClassItem('${c.id}')">
            <i class="ri-edit-line"></i> Edit
          </button>
          <button type="button" class="btn btn-danger btn-sm" onclick="window.deleteClassItem('${c.id}', '${escapeHtml(c.namaKelas)}')">
            <i class="ri-delete-bin-line"></i> Hapus
          </button>
        </td>
      </tr>`
    )
    .join("");
}

window.editClassItem = (id) => {
  const cls = cachedClasses.find((c) => c.id === id);
  if (!cls) return;
  document.getElementById("editClassId").value = cls.id;
  document.getElementById("classModalTitle").textContent = "Edit Data Kelas";
  document.getElementById("classTingkat").value = cls.tingkat;
  document.getElementById("classRombel").value = cls.rombel;
  document.getElementById("classJurusan").value = cls.jurusan;
  document.getElementById("classNama").value = cls.namaKelas;
  document.getElementById("classTahunAjaran").value = cls.tahunAjaran || "2026/2027";
  openModal("classModal");
};

window.deleteClassItem = async (id, nama) => {
  if (!confirm(`Hapus kelas "${nama}" dari database?`)) return;
  try {
    await deleteDoc(doc(db, "classes", id));
    await loadClasses();
  } catch (err) {
    alert("Gagal menghapus kelas: " + err.message);
  }
};

// ==========================================================================
// C. MANAJEMEN MATA PELAJARAN (TANPA BATAS)
// ==========================================================================
async function initMapelPage() {
  const searchInput = document.getElementById("searchMapelInput");
  const subjectForm = document.getElementById("subjectForm");
  const btnOpen = document.getElementById("btnOpenSubjectModal");

  btnOpen.addEventListener("click", () => {
    document.getElementById("editSubjectId").value = "";
    document.getElementById("subjectModalTitle").textContent = "Tambah Mata Pelajaran Baru";
    subjectForm.reset();
  });

  searchInput.addEventListener("input", renderSubjectsTable);

  subjectForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const editId = document.getElementById("editSubjectId").value;
    const payload = {
      kodeMapel: document.getElementById("subjectKode").value.trim().toUpperCase(),
      namaMapel: document.getElementById("subjectNama").value.trim(),
      kelompok: document.getElementById("subjectKelompok").value
    };

    try {
      if (editId) {
        await updateDoc(doc(db, "subjects", editId), payload);
      } else {
        await addDoc(collection(db, "subjects"), {
          ...payload,
          createdAt: serverTimestamp()
        });
      }
      closeModal("subjectModal");
      await loadSubjects();
    } catch (err) {
      alert("Gagal menyimpan mata pelajaran: " + err.message);
    }
  });

  await loadSubjects();
}

async function loadSubjects() {
  const snap = await getDocs(collection(db, "subjects"));
  cachedSubjects = [];
  snap.forEach((d) => cachedSubjects.push({ id: d.id, ...d.data() }));
  cachedSubjects.sort((a, b) => (a.namaMapel || "").localeCompare(b.namaMapel || ""));
  renderSubjectsTable();
}

function renderSubjectsTable() {
  const tbody = document.getElementById("subjectsTableBody");
  const keyword = document.getElementById("searchMapelInput").value.trim().toLowerCase();

  const filtered = cachedSubjects.filter(
    (s) =>
      (s.kodeMapel || "").toLowerCase().includes(keyword) ||
      (s.namaMapel || "").toLowerCase().includes(keyword)
  );

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="4" style="text-align: center; padding: 24px;">
          Belum ada data mata pelajaran ditemukan.
        </td>
      </tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map(
      (s) => `
      <tr>
        <td><span class="badge badge-blue">${escapeHtml(s.kodeMapel)}</span></td>
        <td><strong>${escapeHtml(s.namaMapel)}</strong></td>
        <td>${escapeHtml(s.kelompok || "-")}</td>
        <td>
          <button type="button" class="btn btn-outline btn-sm" onclick="window.editSubjectItem('${s.id}')">
            <i class="ri-edit-line"></i> Edit
          </button>
          <button type="button" class="btn btn-danger btn-sm" onclick="window.deleteSubjectItem('${s.id}', '${escapeHtml(s.namaMapel)}')">
            <i class="ri-delete-bin-line"></i> Hapus
          </button>
        </td>
      </tr>`
    )
    .join("");
}

window.editSubjectItem = (id) => {
  const sub = cachedSubjects.find((s) => s.id === id);
  if (!sub) return;
  document.getElementById("editSubjectId").value = sub.id;
  document.getElementById("subjectModalTitle").textContent = "Edit Mata Pelajaran";
  document.getElementById("subjectKode").value = sub.kodeMapel;
  document.getElementById("subjectNama").value = sub.namaMapel;
  document.getElementById("subjectKelompok").value = sub.kelompok || "Umum / Muatan Nasional";
  openModal("subjectModal");
};

window.deleteSubjectItem = async (id, nama) => {
  if (!confirm(`Hapus mata pelajaran "${nama}"?`)) return;
  try {
    await deleteDoc(doc(db, "subjects", id));
    await loadSubjects();
  } catch (err) {
    alert("Gagal menghapus mata pelajaran: " + err.message);
  }
};

// ==========================================================================
// D. MANAJEMEN PENGGUNA (ADMIN, GURU, SISWA & IMPOR EXCEL .XLSX)
// ==========================================================================
async function initPenggunaPage() {
  const roleFilter = document.getElementById("filterUserRole");
  const searchInput = document.getElementById("searchUserInput");
  const userRoleSelect = document.getElementById("userRoleSelect");
  const userClassGroup = document.getElementById("userClassGroup");
  const userForm = document.getElementById("userForm");
  const btnOpenUser = document.getElementById("btnOpenUserModal");
  const btnDownloadTemplate = document.getElementById("downloadCsvTemplateBtn");
  const excelForm = document.getElementById("csvForm");

  // Buat atau ambil elemen dropdown Filter Kelas di bilah filter Manajemen Pengguna
  let classFilter = document.getElementById("filterUserClass");
  if (!classFilter && roleFilter && roleFilter.parentElement) {
    classFilter = document.createElement("select");
    classFilter.id = "filterUserClass";
    classFilter.className = roleFilter.className || "form-control";
    classFilter.style.maxWidth = "270px";
    classFilter.innerHTML = `<option value="all">Semua Kelas</option>`;
    roleFilter.insertAdjacentElement("afterend", classFilter);
  }

  // Muat daftar kelas untuk dropdown pilihan kelas siswa & filter kelas
  const classesSnap = await getDocs(collection(db, "classes"));
  cachedClasses = [];
  classesSnap.forEach((d) => cachedClasses.push({ id: d.id, ...d.data() }));
  cachedClasses.sort((a, b) => (a.namaKelas || "").localeCompare(b.namaKelas || ""));

  const classSelect = document.getElementById("userClassSelect");
  classSelect.innerHTML =
    `<option value="">-- Pilih Kelas Siswa --</option>` +
    cachedClasses
      .map((c) => `<option value="${c.id}">${escapeHtml(c.namaKelas)} (${escapeHtml(c.jurusan)})</option>`)
      .join("");

  userRoleSelect.addEventListener("change", () => {
    userClassGroup.classList.toggle("hidden", userRoleSelect.value !== "siswa");
  });

  btnOpenUser.addEventListener("click", () => {
    document.getElementById("editUserUid").value = "";
    document.getElementById("userModalTitle").textContent = "Tambah Akun Pengguna Baru";
    userForm.reset();
    document.getElementById("userEmail").disabled = false;
    document.getElementById("userPassword").required = true;
    document.getElementById("userRoleSelect").disabled = false;
    userClassGroup.classList.remove("hidden");
  });

  // Sinkronisasi filter peran dan filter kelas agar tidak saling bertabrakan
  roleFilter.addEventListener("change", () => {
    if (classFilter && (roleFilter.value === "admin" || roleFilter.value === "guru")) {
      classFilter.value = "all";
    }
    renderUsersTable();
  });

  if (classFilter) {
    classFilter.addEventListener("change", () => {
      if (classFilter.value !== "all" && (roleFilter.value === "admin" || roleFilter.value === "guru")) {
        roleFilter.value = "siswa";
      }
      renderUsersTable();
    });
  }

  searchInput.addEventListener("input", renderUsersTable);

  // Simpan Tambah / Edit Pengguna
  userForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const editUid = document.getElementById("editUserUid").value;
    const role = userRoleSelect.value;
    const nomorInduk = document.getElementById("userNomorInduk").value.trim();
    const namaLengkap = document.getElementById("userNamaLengkap").value.trim();
    const email = document.getElementById("userEmail").value.trim();
    const password = document.getElementById("userPassword").value;
    const classId = role === "siswa" ? classSelect.value : "";
    const selectedClassObj = cachedClasses.find((c) => c.id === classId);
    const namaKelas = selectedClassObj ? selectedClassObj.namaKelas : "";

    if (role === "siswa" && !classId) {
      alert("Silakan pilih kelas untuk akun siswa.");
      return;
    }

    try {
      if (editUid) {
        await updateDoc(doc(db, "users", editUid), {
          nomorInduk,
          namaLengkap,
          classId,
          namaKelas
        });
      } else {
        const secAuth = getSecondaryAuth();
        let newUid = "";
        try {
          const cred = await createUserWithEmailAndPassword(secAuth, email, password);
          newUid = cred.user.uid;
          await signOut(secAuth);
        } catch (authErr) {
          if (authErr.code === "auth/email-already-in-use") {
            const existingCred = await signInWithEmailAndPassword(secAuth, email, password);
            newUid = existingCred.user.uid;
            await signOut(secAuth);
          } else {
            throw authErr;
          }
        }

        await setDoc(
          doc(db, "users", newUid),
          {
            nomorInduk,
            namaLengkap,
            email,
            role,
            classId,
            namaKelas,
            isActive: true,
            createdAt: serverTimestamp()
          },
          { merge: true }
        );
      }

      closeModal("userModal");
      await loadUsers();
    } catch (err) {
      if (err.code === "auth/too-many-requests") {
        alert(
          "Batas pendaftaran sementara dari Firebase tercapai (auth/too-many-requests). Tunggu 15–30 menit atau ganti jaringan internet (misalnya hotspot HP), lalu coba lagi."
        );
      } else {
        alert("Gagal menyimpan akun pengguna: " + err.message);
      }
    }
  });

  // Unduh Template Excel (.xlsx)
  if (btnDownloadTemplate) {
    btnDownloadTemplate.addEventListener("click", async () => {
      const ready = await ensureXlsxReady();
      if (!ready) {
        alert("Pustaka Excel gagal dimuat. Periksa koneksi internet Anda lalu coba lagi.");
        return;
      }

      const sampleClass1 = cachedClasses[0]?.namaKelas || "X DKV 1";
      const sampleClass2 = cachedClasses[1]?.namaKelas || sampleClass1;

      const templateRows = [
        {
          nisn: "0081234567",
          nama_lengkap: "Lalu Ahmad Fauzan",
          email: "fauzan@smkn1jonggat.net",
          password: "siswa123",
          nama_kelas: sampleClass1
        },
        {
          nisn: "0081234568",
          nama_lengkap: "Baiq Siti Rahmawati",
          email: "rahmawati@smkn1jonggat.net",
          password: "siswa123",
          nama_kelas: sampleClass2
        }
      ];

      const wb = window.XLSX.utils.book_new();
      const wsSiswa = window.XLSX.utils.json_to_sheet(templateRows);

      wsSiswa["!cols"] = [
        { wch: 16 },
        { wch: 28 },
        { wch: 30 },
        { wch: 16 },
        { wch: 18 }
      ];
      window.XLSX.utils.book_append_sheet(wb, wsSiswa, "Data_Siswa");

      const refKelasRows =
        cachedClasses.length > 0
          ? cachedClasses.map((c) => ({
            NAMA_KELAS_VALID: c.namaKelas,
            TINGKAT: c.tingkat || "-",
            JURUSAN: c.jurusan || "-"
          }))
          : [{ NAMA_KELAS_VALID: "Belum ada data kelas di menu Manajemen Kelas", TINGKAT: "-", JURUSAN: "-" }];

      const wsKelas = window.XLSX.utils.json_to_sheet(refKelasRows);
      wsKelas["!cols"] = [{ wch: 24 }, { wch: 12 }, { wch: 32 }];
      window.XLSX.utils.book_append_sheet(wb, wsKelas, "Daftar_Kelas_Tersedia");

      window.XLSX.writeFile(wb, "Template_Import_Siswa_SMKN1Jonggat.xlsx");
    });
  }

  // Proses Impor Akun Siswa dari File Excel (.xlsx / .xls) + Sinkronisasi Ulang Otomatis
  if (excelForm) {
    excelForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fileInput = document.getElementById("csvFileInput");
      const file = fileInput?.files?.[0];
      if (!file) return;

      const progressBox = document.getElementById("csvImportProgress");
      progressBox.classList.remove("hidden", "alert-danger", "alert-success");
      progressBox.classList.add("alert-info");
      progressBox.textContent = "Membaca file Excel dan memproses pendaftaran akun...";

      const ready = await ensureXlsxReady();
      if (!ready) {
        progressBox.classList.replace("alert-info", "alert-danger");
        progressBox.textContent = "Pustaka pembaca Excel gagal dimuat. Periksa koneksi internet Anda.";
        return;
      }

      try {
        const buffer = await file.arrayBuffer();
        const workbook = window.XLSX.read(buffer, { type: "array" });
        const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
        const rawRows = window.XLSX.utils.sheet_to_json(firstSheet, { defval: "" });

        if (rawRows.length === 0) {
          progressBox.classList.replace("alert-info", "alert-danger");
          progressBox.textContent = "File Excel kosong atau tidak memiliki baris data siswa.";
          return;
        }

        const secAuth = getSecondaryAuth();
        let successCount = 0;
        let syncedCount = 0;
        let skippedCount = 0;
        let failLogs = [];

        for (let i = 0; i < rawRows.length; i++) {
          const rowNum = i + 2;
          const norm = {};
          Object.keys(rawRows[i]).forEach((k) => {
            const cleanKey = String(k).trim().toLowerCase().replace(/\s+/g, "_");
            norm[cleanKey] = String(rawRows[i][k] ?? "").trim();
          });

          const nisn = norm.nisn || norm.nomor_induk || "";
          const namaLengkap = norm.nama_lengkap || norm.nama || "";
          const email = norm.email || "";
          const password = norm.password || norm.sandi || norm.kata_sandi || "";
          const namaKelasInput = norm.nama_kelas || norm.kelas || "";

          if (!nisn && !namaLengkap && !email) continue;

          if (!nisn || !namaLengkap || !email || !password || !namaKelasInput) {
            failLogs.push(`Baris ${rowNum}: Kolom wajib (nisn, nama_lengkap, email, password, nama_kelas) belum lengkap.`);
            continue;
          }

          if (password.length < 6) {
            failLogs.push(`Baris ${rowNum} (${namaLengkap}): Password minimal 6 karakter.`);
            continue;
          }

          const matchedClass = cachedClasses.find(
            (c) => (c.namaKelas || "").toLowerCase() === namaKelasInput.toLowerCase()
          );

          if (!matchedClass) {
            failLogs.push(`Baris ${rowNum} (${namaLengkap}): Kelas "${namaKelasInput}" tidak ditemukan.`);
            continue;
          }

          try {
            const cred = await createUserWithEmailAndPassword(secAuth, email, password);
            const uid = cred.user.uid;
            await signOut(secAuth);

            await setDoc(doc(db, "users", uid), {
              nomorInduk: nisn,
              namaLengkap,
              email,
              role: "siswa",
              classId: matchedClass.id,
              namaKelas: matchedClass.namaKelas,
              isActive: true,
              createdAt: serverTimestamp()
            });

            successCount++;
            progressBox.textContent = `Memproses... ${successCount} baru, ${syncedCount} disinkronkan...`;
            await new Promise((resolve) => setTimeout(resolve, 1500));
          } catch (err) {
            if (err.code === "auth/email-already-in-use") {
              try {
                const existingCred = await signInWithEmailAndPassword(secAuth, email, password);
                const existingUid = existingCred.user.uid;
                await signOut(secAuth);

                await setDoc(
                  doc(db, "users", existingUid),
                  {
                    nomorInduk: nisn,
                    namaLengkap,
                    email,
                    role: "siswa",
                    classId: matchedClass.id,
                    namaKelas: matchedClass.namaKelas,
                    isActive: true,
                    updatedAt: serverTimestamp()
                  },
                  { merge: true }
                );
                syncedCount++;
                progressBox.textContent = `Memproses... ${successCount} baru, ${syncedCount} disinkronkan...`;
                await new Promise((resolve) => setTimeout(resolve, 1000));
                continue;
              } catch (syncErr) {
                skippedCount++;
                continue;
              }
            }

            if (err.code === "auth/too-many-requests") {
              failLogs.push(
                `Baris ${rowNum} (${email}): Batas frekuensi Firebase tercapai. Tunggu 15–30 menit atau ganti jaringan internet, lalu unggah ulang file Excel yang sama.`
              );
              break;
            }
            failLogs.push(`Baris ${rowNum} (${email}): ${err.message}`);
          }
        }

        progressBox.classList.replace(
          "alert-info",
          successCount > 0 || syncedCount > 0 || skippedCount > 0 ? "alert-success" : "alert-danger"
        );
        progressBox.innerHTML =
          `Selesai! Akun baru: <strong>${successCount}</strong>` +
          (syncedCount > 0 ? ` | Dipulihkan / Disinkronkan: <strong>${syncedCount}</strong>` : "") +
          (skippedCount > 0 ? ` | Sudah ada (dilewati): <strong>${skippedCount}</strong>` : "") +
          (failLogs.length > 0
            ? `<br><small style="color:#b91c1c;">Catatan (${failLogs.length}): ${failLogs.slice(0, 3).join(" | ")}</small>`
            : "");

        fileInput.value = "";
        await loadUsers();
      } catch (err) {
        progressBox.classList.replace("alert-info", "alert-danger");
        progressBox.textContent = "Gagal membaca file Excel: " + err.message;
      }
    });
  }

  await loadUsers();
}

// Perbarui daftar pilihan kelas beserta jumlah akun siswa yang sudah terdaftar di tiap kelas
function populateUserClassFilter() {
  const classFilter = document.getElementById("filterUserClass");
  if (!classFilter) return;

  const previousVal = classFilter.value || "all";
  const countByClass = {};
  let unassignedCount = 0;

  cachedUsers.forEach((u) => {
    if (u.role !== "siswa") return;
    if (u.classId && cachedClasses.some((c) => c.id === u.classId)) {
      countByClass[u.classId] = (countByClass[u.classId] || 0) + 1;
    } else {
      unassignedCount++;
    }
  });

  const filledClassCount = cachedClasses.filter((c) => (countByClass[c.id] || 0) > 0).length;

  let optionsHtml = `<option value="all">Semua Kelas (${filledClassCount}/${cachedClasses.length} Kelas Terisi)</option>`;

  cachedClasses.forEach((c) => {
    const cnt = countByClass[c.id] || 0;
    const statusLabel = cnt > 0 ? `${cnt} Siswa` : "0 Siswa — Kosong";
    optionsHtml += `<option value="${c.id}">${escapeHtml(c.namaKelas)} (${statusLabel})</option>`;
  });

  if (unassignedCount > 0) {
    optionsHtml += `<option value="unassigned">Belum Punya Kelas (${unassignedCount} Siswa)</option>`;
  }

  classFilter.innerHTML = optionsHtml;

  // Pertahankan pilihan filter sebelumnya jika masih valid
  if (
    previousVal === "all" ||
    previousVal === "unassigned" ||
    cachedClasses.some((c) => c.id === previousVal)
  ) {
    classFilter.value = previousVal;
  }
}

async function loadUsers() {
  const snap = await getDocs(collection(db, "users"));
  cachedUsers = [];
  snap.forEach((d) => cachedUsers.push({ uid: d.id, ...d.data() }));
  cachedUsers.sort((a, b) => (a.namaLengkap || "").localeCompare(b.namaLengkap || ""));
  populateUserClassFilter();
  renderUsersTable();
}

function renderUsersTable() {
  const tbody = document.getElementById("usersTableBody");
  const roleVal = document.getElementById("filterUserRole").value;
  const classVal = document.getElementById("filterUserClass")?.value || "all";
  const keyword = document.getElementById("searchUserInput").value.trim().toLowerCase();

  const filtered = cachedUsers.filter((u) => {
    const matchRole = roleVal === "all" || u.role === roleVal;

    let matchClass = true;
    if (classVal === "unassigned") {
      matchClass =
        u.role === "siswa" &&
        (!u.classId || !cachedClasses.some((c) => c.id === u.classId));
    } else if (classVal !== "all") {
      matchClass = u.role === "siswa" && u.classId === classVal;
    }

    const matchKeyword =
      (u.namaLengkap || "").toLowerCase().includes(keyword) ||
      (u.nomorInduk || "").toLowerCase().includes(keyword) ||
      (u.email || "").toLowerCase().includes(keyword) ||
      (u.namaKelas || "").toLowerCase().includes(keyword);

    return matchRole && matchClass && matchKeyword;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" style="text-align: center; padding: 24px;">
          Tidak ada data pengguna yang sesuai dengan filter kelas atau pencarian Anda.
        </td>
      </tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map((u) => {
      const roleBadge =
        u.role === "admin"
          ? "badge-navy"
          : u.role === "guru"
            ? "badge-blue"
            : "badge-success";
      const infoExtra =
        u.role === "siswa" ? escapeHtml(u.namaKelas || "-") : u.role === "guru" ? "Pengampu Mapel" : "Full Akses";
      const statusBadge =
        u.isActive !== false
          ? `<span class="badge badge-success">Aktif</span>`
          : `<span class="badge badge-danger">Nonaktif</span>`;

      const isSelf = u.uid === currentAdminUid;

      const statusBtn = !isSelf
        ? u.isActive !== false
          ? `<button type="button" class="btn btn-outline btn-sm" style="border-color:#d97706;color:#b45309;" onclick="window.toggleUserStatus('${u.uid}', true)">
              <i class="ri-user-unfollow-line"></i> Nonaktifkan
             </button>`
          : `<button type="button" class="btn btn-outline btn-sm" style="border-color:#16a34a;color:#15803d;" onclick="window.toggleUserStatus('${u.uid}', false)">
              <i class="ri-user-follow-line"></i> Aktifkan
             </button>`
        : "";

      const deleteBtn = !isSelf
        ? `<button type="button" class="btn btn-danger btn-sm" onclick="window.deleteUserItem('${u.uid}')" title="Hapus Permanen">
            <i class="ri-delete-bin-line"></i> Hapus
           </button>`
        : "";

      return `
        <tr>
          <td><strong>${escapeHtml(u.nomorInduk || "-")}</strong></td>
          <td>${escapeHtml(u.namaLengkap)}</td>
          <td>${escapeHtml(u.email)}</td>
          <td><span class="badge ${roleBadge}">${escapeHtml((u.role || "").toUpperCase())}</span></td>
          <td>${infoExtra}</td>
          <td>${statusBadge}</td>
          <td>
            <div style="display: flex; gap: 6px; flex-wrap: wrap;">
              <button type="button" class="btn btn-outline btn-sm" onclick="window.editUserItem('${u.uid}')">
                <i class="ri-edit-line"></i> Edit
              </button>
              ${statusBtn}
              ${deleteBtn}
            </div>
          </td>
        </tr>`;
    })
    .join("");
}

window.editUserItem = (uid) => {
  const u = cachedUsers.find((item) => item.uid === uid);
  if (!u) return;
  document.getElementById("editUserUid").value = u.uid;
  document.getElementById("userModalTitle").textContent = "Edit Profil Pengguna";
  document.getElementById("userRoleSelect").value = u.role;
  document.getElementById("userRoleSelect").disabled = true;
  document.getElementById("userNomorInduk").value = u.nomorInduk || "";
  document.getElementById("userNamaLengkap").value = u.namaLengkap || "";
  document.getElementById("userEmail").value = u.email || "";
  document.getElementById("userEmail").disabled = true;
  document.getElementById("userPassword").value = "";
  document.getElementById("userPassword").required = false;

  const classGroup = document.getElementById("userClassGroup");
  classGroup.classList.toggle("hidden", u.role !== "siswa");
  document.getElementById("userClassSelect").value = u.classId || "";
  openModal("userModal");
};

window.toggleUserStatus = async (uid, currentStatus) => {
  const actionLabel = currentStatus ? "menonaktifkan" : "mengaktifkan kembali";
  if (!confirm(`Apakah Anda yakin ingin ${actionLabel} akun pengguna ini?`)) return;
  try {
    await updateDoc(doc(db, "users", uid), { isActive: !currentStatus });
    await loadUsers();
  } catch (err) {
    alert("Gagal memperbarui status akun: " + err.message);
  }
};

window.deleteUserItem = async (uid) => {
  if (uid === currentAdminUid) {
    alert("Anda tidak dapat menghapus akun Admin yang sedang digunakan.");
    return;
  }
  const u = cachedUsers.find((item) => item.uid === uid);
  const nama = u ? u.namaLengkap || u.email || "Pengguna" : "Pengguna";

  if (
    !confirm(
      `Hapus akun "${nama}" secara permanen dari sistem?\n\nData pengguna ini akan dihapus dan akun tidak lagi bisa digunakan untuk login.`
    )
  ) {
    return;
  }

  try {
    await deleteDoc(doc(db, "users", uid));
    await loadUsers();
  } catch (err) {
    alert("Gagal menghapus pengguna: " + err.message);
  }
};

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}