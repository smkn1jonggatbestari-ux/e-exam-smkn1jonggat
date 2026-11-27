import { auth, db } from "./firebase-config.js";
import {
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  doc,
  getDoc
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const ROLE_DASHBOARD = {
  admin: "dashboard-admin.html",
  guru: "dashboard-guru.html",
  siswa: "dashboard-siswa.html"
};

export async function loginUser(email, password) {
  const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
  const uid = credential.user.uid;
  const userSnap = await getDoc(doc(db, "users", uid));

  if (!userSnap.exists()) {
    await signOut(auth);
    throw new Error("Profil pengguna tidak ditemukan di database. Hubungi Administrator SMKN 1 Jonggat.");
  }

  const userData = userSnap.data();
  if (userData.isActive === false) {
    await signOut(auth);
    throw new Error("Akun Anda berstatus nonaktif. Silakan hubungi Administrator.");
  }

  const targetPage = ROLE_DASHBOARD[userData.role];
  if (!targetPage) {
    await signOut(auth);
    throw new Error("Peran akun tidak valid.");
  }

  window.location.href = targetPage;
}

export function protectPage(allowedRoles = []) {
  return new Promise((resolve) => {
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
          window.location.href = ROLE_DASHBOARD[profile.role] || "index.html";
          return;
        }

        resolve(profile);
      } catch (err) {
        console.error("Gagal memverifikasi sesi:", err);
        window.location.href = "index.html";
      }
    });
  });
}

export async function logoutUser() {
  await signOut(auth);
  window.location.href = "index.html";
}