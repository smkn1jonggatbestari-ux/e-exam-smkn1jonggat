// ==========================================================================
// E-EXAM SMKN 1 JONGGAT - SHARED UI LAYOUT & ROLE NAVIGATION
// Dikembangkan oleh Sahroni
// ==========================================================================

import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

const SCHOOL_LOGO_PATH = "assets/img/logo-sekolah.png";

const MENU_BY_ROLE = {
  admin: [
    { group: "MAIN", items: [
      { label: "Dashboard Admin", icon: "ri-dashboard-3-line", href: "dashboard-admin.html" },
      { label: "Monitoring & Ujian", icon: "ri-macbook-line", href: "ujian.html" }
    ]},
    { group: "MANAGEMENT", items: [
      { label: "Manajemen Pengguna", icon: "ri-team-line", href: "pengguna.html" },
      { label: "Manajemen Kelas", icon: "ri-building-2-line", href: "kelas.html" },
      { label: "Mata Pelajaran", icon: "ri-book-open-line", href: "mapel.html" },
      { label: "Bank Soal", icon: "ri-database-2-line", href: "bank-soal.html" },
      { label: "Laporan & Rekap", icon: "ri-bar-chart-box-line", href: "laporan.html" }
    ]}
  ],
  guru: [
    { group: "MAIN", items: [
      { label: "Dashboard Guru", icon: "ri-dashboard-3-line", href: "dashboard-guru.html" },
      { label: "Jadwal & Ujian", icon: "ri-timer-flash-line", href: "ujian.html" }
    ]},
    { group: "MANAGEMENT", items: [
      { label: "Bank Soal", icon: "ri-database-2-line", href: "bank-soal.html" },
      { label: "Laporan & Koreksi", icon: "ri-file-chart-line", href: "laporan.html" }
    ]}
  ],
  siswa: [
    { group: "MAIN", items: [
      { label: "Dashboard Siswa", icon: "ri-home-smile-2-line", href: "dashboard-siswa.html" }
    ]},
    { group: "MANAGEMENT", items: [
      { label: "Hasil Ujian Saya", icon: "ri-award-line", href: "hasil-ujian.html" }
    ]}
  ]
};

export function initAppShell({ pageTitle, pageSubtitle, allowedRoles = [] }) {
  const rawPage = window.location.pathname.split("/").pop() || "index.html";
  const currentPage = rawPage.endsWith(".html") ? rawPage : `${rawPage}.html`;

  applySchoolFavicon();

  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      window.location.href = "index.html";
      return;
    }

    try {
      const userSnap = await getDoc(doc(db, "users", user.uid));
      if (!userSnap.exists() || userSnap.data().isActive === false) {
        await signOut(auth);
        window.location.href = "index.html";
        return;
      }

      const profile = { uid: user.uid, ...userSnap.data() };

      if (allowedRoles.length > 0 && !allowedRoles.includes(profile.role)) {
        redirectToRoleHome(profile.role);
        return;
      }

      renderShell(profile, pageTitle, pageSubtitle, currentPage);
      window.currentUserProfile = profile;
      document.dispatchEvent(new CustomEvent("app:userReady", { detail: profile }));
    } catch (error) {
      console.error("Gagal memuat profil pengguna:", error);
    }
  });
}

function applySchoolFavicon() {
  let favicon = document.querySelector("link[rel='icon']");
  if (!favicon) {
    favicon = document.createElement("link");
    favicon.rel = "icon";
    document.head.appendChild(favicon);
  }
  favicon.href = SCHOOL_LOGO_PATH;
}

export function redirectToRoleHome(role) {
  if (role === "admin") window.location.href = "dashboard-admin.html";
  else if (role === "guru") window.location.href = "dashboard-guru.html";
  else window.location.href = "dashboard-siswa.html";
}

function renderShell(profile, pageTitle, pageSubtitle, currentPage) {
  const sidebarMount = document.getElementById("sidebarMount");
  const headerMount = document.getElementById("headerMount");
  const footerMount = document.getElementById("footerMount");

  const menuGroups = MENU_BY_ROLE[profile.role] || [];
  const initials = (profile.namaLengkap || "U").substring(0, 2).toUpperCase();

  if (sidebarMount) {
    let navHtml = "";
    menuGroups.forEach((grp) => {
      navHtml += `<div class="nav-group-label">${grp.group}</div>`;
      grp.items.forEach((item) => {
        const isActive = currentPage === item.href ? "active" : "";
        navHtml += `
          <a href="${item.href}" class="nav-item ${isActive}">
            <i class="${item.icon}"></i>
            <span>${item.label}</span>
          </a>`;
      });
    });

    navHtml += `
      <div class="nav-group-label">SYSTEM</div>
      <a href="#" id="logoutSidebarBtn" class="nav-item">
        <i class="ri-logout-box-r-line"></i>
        <span>Keluar Aplikasi</span>
      </a>`;

    sidebarMount.innerHTML = `
      <div class="sidebar-overlay" id="sidebarOverlay"></div>
      <aside class="sidebar" id="appSidebar">
        <div class="sidebar-header">
          <div class="sidebar-logo" style="background:#ffffff;padding:4px;overflow:hidden;">
            <img
              src="${SCHOOL_LOGO_PATH}"
              alt="Logo SMKN 1 Jonggat"
              style="width:100%;height:100%;object-fit:contain;display:block;"
              onerror="this.style.display='none';this.nextElementSibling.style.display='inline-block';"
            />
            <i class="ri-shield-star-fill" style="display:none;color:#1e3a8a;"></i>
          </div>
          <div class="sidebar-brand-text">
            <h2>ASSESMEN ONLINE</h2>
            <span>SMKN 1 JONGGAT</span>
          </div>
        </div>
        <nav class="sidebar-nav">${navHtml}</nav>
        <div class="sidebar-footer">
          <div class="user-mini-card">
            <div class="user-avatar">${initials}</div>
            <div class="user-mini-info">
              <h4>${profile.namaLengkap || "Pengguna"}</h4>
              <span>${profile.role} • ${profile.nomorInduk || "-"}</span>
            </div>
          </div>
        </div>
      </aside>
    `;
  }

  if (headerMount) {
    headerMount.innerHTML = `
      <header class="top-header">
        <div class="header-left">
          <button type="button" class="mobile-menu-btn" id="openSidebarBtn" aria-label="Buka Menu">
            <i class="ri-menu-2-line"></i>
          </button>
          <div class="header-title-box">
            <h1>${pageTitle}</h1>
            <p>${pageSubtitle}</p>
          </div>
        </div>
        <div class="header-right">
          <div class="school-pill">
            <i class="ri-school-line"></i>
            <span>SMKN 1 JONGGAT</span>
          </div>
        </div>
      </header>
    `;
  }

  if (footerMount) {
    footerMount.innerHTML = `
      <footer class="app-footer">
        <div><strong>ASSESMEN ONLINE SMKN 1 JONGGAT</strong> — Sistem Ujian Online Berbasis Web</div>
        <div>Dikembangkan oleh <strong>Sahroni</strong></div>
      </footer>
    `;
  }

  bindShellEvents();
}

function bindShellEvents() {
  const openBtn = document.getElementById("openSidebarBtn");
  const sidebar = document.getElementById("appSidebar");
  const overlay = document.getElementById("sidebarOverlay");
  const logoutBtn = document.getElementById("logoutSidebarBtn");

  if (openBtn && sidebar && overlay) {
    openBtn.addEventListener("click", () => {
      sidebar.classList.add("open");
      overlay.classList.add("active");
    });
    overlay.addEventListener("click", () => {
      sidebar.classList.remove("open");
      overlay.classList.remove("active");
    });
  }

  if (logoutBtn) {
    logoutBtn.addEventListener("click", async (e) => {
      e.preventDefault();
      await signOut(auth);
      window.location.href = "index.html";
    });
  }
}

export function openModal(modalId) {
  const el = document.getElementById(modalId);
  if (el) el.classList.add("open");
}

export function closeModal(modalId) {
  const el = document.getElementById(modalId);
  if (el) el.classList.remove("open");
}