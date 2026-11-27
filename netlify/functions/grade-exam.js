// ==========================================================================
// E-EXAM SMKN 1 JONGGAT - SECURE SERVER-SIDE GRADING FUNCTION
// Dikembangkan oleh Sahroni
// ==========================================================================

const admin = require("firebase-admin");

if (!admin.apps.length) {
  const serviceAccountRaw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!serviceAccountRaw) {
    throw new Error("Environment variable FIREBASE_SERVICE_ACCOUNT belum diatur.");
  }
  const serviceAccount = JSON.parse(serviceAccountRaw);
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
  });
}

const db = admin.firestore();

exports.handler = async (event) => {
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json"
  };

  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers, body: "" };
  }

  if (event.httpMethod !== "POST") {
    return {
      statusCode: 405,
      headers,
      body: JSON.stringify({ error: "Metode HTTP tidak diizinkan." })
    };
  }

  try {
    // 1. Verifikasi Token Autentikasi Firebase Pengguna
    const authHeader = event.headers.authorization || event.headers.Authorization || "";
    if (!authHeader.startsWith("Bearer ")) {
      return {
        statusCode: 401,
        headers,
        body: JSON.stringify({ error: "Token autentikasi tidak ditemukan." })
      };
    }

    const idToken = authHeader.split("Bearer ")[1];
    const decodedToken = await admin.auth().verifyIdToken(idToken);
    const callerUid = decodedToken.uid;

    const callerSnap = await db.collection("users").doc(callerUid).get();
    if (!callerSnap.exists || callerSnap.data().isActive === false) {
      return {
        statusCode: 403,
        headers,
        body: JSON.stringify({ error: "Akun pengguna tidak aktif atau tidak terdaftar." })
      };
    }

    const callerRole = callerSnap.data().role;
    const body = JSON.parse(event.body || "{}");
    const { examId, targetStudentUid } = body;

    if (!examId) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: "Parameter examId wajib disertakan." })
      };
    }

    // Siswa hanya boleh menilai sesi miliknya sendiri; Admin/Guru boleh menilai ulang peserta
    const studentUid =
      (callerRole === "admin" || callerRole === "guru") && targetStudentUid
        ? targetStudentUid
        : callerUid;

    const sessionId = `${examId}_${studentUid}`;

    // 2. Ambil Dokumen Ujian, Sesi, dan Jawaban Siswa
    const [examSnap, sessionSnap, answerSnap] = await Promise.all([
      db.collection("exams").doc(examId).get(),
      db.collection("exam_sessions").doc(sessionId).get(),
      db.collection("exam_answers").doc(sessionId).get()
    ]);

    if (!examSnap.exists || !sessionSnap.exists) {
      return {
        statusCode: 404,
        headers,
        body: JSON.stringify({ error: "Data ujian atau sesi peserta tidak ditemukan." })
      };
    }

    const examData = examSnap.data();
    const sessionData = sessionSnap.data();
    const studentAnswers = answerSnap.exists ? answerSnap.data().jawaban || {} : {};
    const questionIds = Array.isArray(examData.questionIds) ? examData.questionIds : [];

    // 3. Ambil Seluruh Butir Soal & Kunci Jawaban Terproteksi
    let totalBobotMaksimal = 0;
    let skorObjektif = 0;
    let jawabanBenarObjektif = 0;
    let jawabanSalahObjektif = 0;
    let hasEssay = false;
    const objectiveDetailMap = {};

    for (const qId of questionIds) {
      const [qSnap, keySnap] = await Promise.all([
        db.collection("questions").doc(qId).get(),
        db.collection("questions").doc(qId).collection("private").doc("answer_key").get()
      ]);

      if (!qSnap.exists) continue;
      const qData = qSnap.data();
      const keyData = keySnap.exists ? keySnap.data() : {};
      const bobot = Number(qData.bobot) || 1;
      totalBobotMaksimal += bobot;

      const tipe = qData.tipeSoal;
      const ans = studentAnswers[qId];

      if (tipe === "esai") {
        hasEssay = true;
        continue;
      }

      let isCorrect = false;

      if (tipe === "pg" || tipe === "benar_salah") {
        isCorrect =
          typeof ans === "string" &&
          typeof keyData.kunciJawaban === "string" &&
          ans.trim() === keyData.kunciJawaban.trim();
      } else if (tipe === "pg_kompleks") {
        const keyArr = Array.isArray(keyData.kunciJawaban) ? [...new Set(keyData.kunciJawaban)] : [];
        const ansArr = Array.isArray(ans) ? [...new Set(ans)] : [];
        isCorrect =
          keyArr.length > 0 &&
          keyArr.length === ansArr.length &&
          keyArr.every((k) => ansArr.includes(k));
      } else if (tipe === "isian_singkat") {
        const normAns = typeof ans === "string" ? ans.trim().toLowerCase() : "";
        const validVariations = Array.isArray(keyData.variasiIsian)
          ? keyData.variasiIsian.map((v) => String(v).trim().toLowerCase())
          : keyData.kunciJawaban
          ? [String(keyData.kunciJawaban).trim().toLowerCase()]
          : [];
        isCorrect = normAns.length > 0 && validVariations.includes(normAns);
      }

      if (isCorrect) {
        skorObjektif += bobot;
        jawabanBenarObjektif += 1;
        objectiveDetailMap[qId] = bobot;
      } else {
        jawabanSalahObjektif += 1;
        objectiveDetailMap[qId] = 0;
      }
    }

    // Pertahankan skor esai jika sebelumnya sudah pernah dikoreksi guru
    const existingResultSnap = await db.collection("exam_results").doc(sessionId).get();
    const existingData = existingResultSnap.exists ? existingResultSnap.data() : {};
    const skorEsai = Number(existingData.skorEsai || 0);
    const essayScoresMap = existingData.essayScoresMap || {};

    let essayBenar = 0;
    let essaySalah = 0;
    if (hasEssay && existingData.statusKoreksi === "selesai") {
      for (const qId of questionIds) {
        if (essayScoresMap[qId] !== undefined) {
          if (Number(essayScoresMap[qId]) > 0) essayBenar++;
          else essaySalah++;
        }
      }
    }

    const totalSkor = skorObjektif + skorEsai;
    const nilaiAkhir =
      totalBobotMaksimal > 0
        ? Math.round(((totalSkor / totalBobotMaksimal) * 100) * 100) / 100
        : 0;

    const statusKoreksi =
      hasEssay && existingData.statusKoreksi !== "selesai" ? "perlu_koreksi_esai" : "selesai";

    const resultPayload = {
      examId,
      studentUid,
      classId: sessionData.classId || "",
      subjectId: examData.subjectId || "",
      jumlahSoal: questionIds.length,
      jawabanBenar: jawabanBenarObjektif + essayBenar,
      jawabanSalah: jawabanSalahObjektif + essaySalah,
      totalBobotMaksimal,
      skorObjektif,
      skorEsai,
      essayScoresMap,
      nilaiAkhir,
      statusKoreksi,
      waktuMulai: sessionData.startedAt || null,
      waktuSelesai: sessionData.submittedAt || admin.firestore.FieldValue.serverTimestamp(),
      jumlahPelanggaran: Number(sessionData.violationCount || 0),
      gradedAt: admin.firestore.FieldValue.serverTimestamp()
    };

    await db.collection("exam_results").doc(sessionId).set(resultPayload, { merge: true });

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        success: true,
        statusKoreksi,
        nilaiAkhir
      })
    };
  } catch (err) {
    console.error("Kesalahan Server Grading:", err);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: err.message || "Terjadi kesalahan pada server penilaian." })
    };
  }
};