rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    function isSignedIn() {
      return request.auth != null;
    }

    function userExists() {
      return isSignedIn() && exists(/databases/$(database)/documents/users/$(request.auth.uid));
    }

    function getUserData() {
      return get(/databases/$(database)/documents/users/$(request.auth.uid)).data;
    }

    function isActiveUser() {
      return userExists() && getUserData().isActive == true;
    }

    function isAdmin() {
      return isActiveUser() && getUserData().role == 'admin';
    }

    function isGuru() {
      return isActiveUser() && getUserData().role == 'guru';
    }

    function isSiswa() {
      return isActiveUser() && getUserData().role == 'siswa';
    }

    function isAdminOrGuru() {
      return isAdmin() || isGuru();
    }

    // --- 1. KOLEKSI USERS ---
    match /users/{userId} {
      allow read: if isAdminOrGuru() || (isSignedIn() && request.auth.uid == userId);
      allow create, delete: if isAdmin();
      allow update: if isAdmin() || (
        isActiveUser() &&
        request.auth.uid == userId &&
        !request.resource.data.diff(resource.data).affectedKeys().hasAny(['role', 'isActive', 'nomorInduk', 'classId'])
      );
    }

    // --- 2. KOLEKSI CLASSES ---
    match /classes/{classId} {
      allow read: if isActiveUser();
      allow create, update, delete: if isAdmin();
    }

    // --- 3. KOLEKSI SUBJECTS ---
    match /subjects/{subjectId} {
      allow read: if isActiveUser();
      allow create, update, delete: if isAdmin();
    }

    // --- 4. KOLEKSI QUESTION_BANKS ---
    match /question_banks/{bankId} {
      allow read, create: if isAdminOrGuru();
      allow update, delete: if isAdmin() || (isGuru() && resource.data.createdBy == request.auth.uid);
    }

    // --- 5. KOLEKSI QUESTIONS & KUNCI TERPROTEKSI ---
    match /questions/{questionId} {
      allow read: if isActiveUser();
      allow create: if isAdminOrGuru();
      allow update, delete: if isAdmin() || (isGuru() && resource.data.createdBy == request.auth.uid);

      match /private/{docId} {
        allow read, write: if isAdminOrGuru();
      }
    }

    // --- 6. KOLEKSI EXAMS ---
    match /exams/{examId} {
      allow read: if isAdminOrGuru() || (
        isSiswa() &&
        resource.data.status in ['aktif', 'selesai'] &&
        getUserData().classId in resource.data.classIds
      );
      allow create: if isAdminOrGuru();
      allow update, delete: if isAdmin() || (isGuru() && resource.data.createdBy == request.auth.uid);
    }

    // --- 7. KOLEKSI EXAM_SESSIONS ---
    match /exam_sessions/{sessionId} {
      allow read: if isAdminOrGuru() || (isSiswa() && resource.data.studentUid == request.auth.uid);
      allow create: if isSiswa() &&
        sessionId == request.resource.data.examId + '_' + request.auth.uid &&
        request.resource.data.studentUid == request.auth.uid &&
        request.resource.data.status == 'in_progress';
      allow update: if isAdminOrGuru() || (
        isSiswa() &&
        resource.data.studentUid == request.auth.uid &&
        resource.data.status in ['in_progress', 'flagged']
      );
      allow delete: if isAdmin();
    }

    // --- 8. KOLEKSI EXAM_ANSWERS ---
    match /exam_answers/{answerId} {
      allow read: if isAdminOrGuru() || (isSiswa() && resource.data.studentUid == request.auth.uid);
      allow create, update: if isSiswa() &&
        answerId == request.resource.data.examId + '_' + request.auth.uid &&
        request.resource.data.studentUid == request.auth.uid &&
        exists(/databases/$(database)/documents/exam_sessions/$(answerId)) &&
        get(/databases/$(database)/documents/exam_sessions/$(answerId)).data.status in ['in_progress', 'flagged'];
      allow delete: if isAdmin();
    }

    // --- 9. KOLEKSI EXAM_RESULTS ---
    match /exam_results/{resultId} {
      allow read: if isAdminOrGuru() || (
        isSiswa() &&
        resource.data.studentUid == request.auth.uid &&
        get(/databases/$(database)/documents/exams/$(resource.data.examId)).data.tampilkanNilai == true
      );
      allow create, update: if isAdminOrGuru();
      allow delete: if isAdmin();
    }

    // --- 10. KOLEKSI EXAM_VIOLATIONS ---
    match /exam_violations/{violationId} {
      allow read: if isAdminOrGuru();
      allow create: if isSiswa() && request.resource.data.studentUid == request.auth.uid;
      allow update, delete: if false;
    }
  }
}