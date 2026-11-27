// ==========================================================================
// E-EXAM SMKN 1 JONGGAT - FIREBASE CONFIGURATION
// Dikembangkan oleh Sahroni
// ==========================================================================

import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

// GANTI NILAI DI BAWAH INI DENGAN KONFIGURASI DARI FIREBASE CONSOLE ANDA
export const firebaseConfig = {
   apiKey: "AIzaSyBg1XakHBVb90q2TshjF7Sk9tWxhxOEv58",
  authDomain: "e-exam-smkn-1-jonggat.firebaseapp.com",
  projectId: "e-exam-smkn-1-jonggat",
  storageBucket: "e-exam-smkn-1-jonggat.firebasestorage.app",
  messagingSenderId: "931982917534",
  appId: "1:931982917534:web:dde3e476921839dfb5a08f",
  measurementId: "G-D6RMH2SYQE"

};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

// Instance sekunder khusus untuk pembuatan akun Guru/Siswa oleh Admin
// agar sesi login Admin utama tidak terputus
export function getSecondaryAuth() {
  const existing = getApps().find((item) => item.name === "SecondaryCreator");
  const secondaryApp = existing || initializeApp(firebaseConfig, "SecondaryCreator");
  return getAuth(secondaryApp);
}

export { app, auth, db };