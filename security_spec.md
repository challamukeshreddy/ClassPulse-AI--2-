# ClassPulse AI — Security Specification

## 1. Data Invariants
1. No student PII (`name`, `email`, `phone`, `ip`, `userId`, `deviceFingerprint`) is permitted in any Firestore collection.
2. `sessions` documents contain ONLY public question fields (`id`, `question`, `options`, `conceptTag`, `difficulty`) and an AES-256-GCM `encryptedAnswerKey`. Plaintext `correctAnswerIndex` and `explanation` are never stored directly in `sessions`.
3. Every `responses` document references an existing session, has `score` in `0..5`, has exact `answers.size() == 5`, `correctFlags.size() == 5`, `confidenceRatings.size() == 5`, and a 64-char hex `anonymousSessionTokenHash`. Once created, responses are **immutable** (`update: false`, `delete: false` except demo reset).
4. Every `doubts` document contains cleaned and translated text (never raw student text), starts with `upvoteCount == 0` (for non-demo creation), and may only be updated to increment `upvoteCount` by exactly `+1`.
5. Every `votes` document uses a deterministic ID (`sessionId_doubtId_voteTokenHash`) and is immutable after creation (`update: false`, `delete: false` except demo reset), preventing duplicate upvotes.
6. Every collection enforces strict `hasAll` and `hasOnly` key allowlists, explicit `.size()` bounds on all strings and lists, and `isValidId()` path validation on single-document operations.
7. Privacy Guard suppresses topic clusters with fewer than 3 doubts on the teacher dashboard and explains clearly that random local voting tokens are pseudonymous rather than mathematically anonymous.

## 2. The Dirty Dozen Rejection Payloads
1. Shadow field injection on `sessions`: `{ ..., isAdmin: true }` -> DENIED (`hasOnly`).
2. Plaintext answer key leak field on `responses`: `{ ..., studentEmail: "a@b.com" }` -> DENIED (`hasOnly`).
3. Score tampering update on `responses`: `updateDoc(response, { score: 5 })` -> DENIED (`allow update: if false`).
4. Duplicate quiz submission on same `responseId` (`sessionId_tokenHash`) -> DENIED (create-only, cannot overwrite).
5. Out-of-range score on `responses`: `{ ..., score: 99 }` -> DENIED (`score >= 0 && score <= 5`).
6. Oversized doubt text (`cleanedDoubt.size() > 1000`) -> DENIED (size bound).
7. Poisoned document ID (`sessions/../../../etc/passwd` or >128 chars) -> DENIED (`isValidId`).
8. Arbitrary upvote jump on `doubts`: `upvoteCount: existing + 10` -> DENIED (`== existing().upvoteCount + 1`).
9. Modifying doubt text via update: `updateDoc(doubt, { cleanedDoubt: "hacked" })` -> DENIED (`affectedKeys().hasOnly(['upvoteCount'])`).
10. Duplicate vote on same `votes/{sessionId_doubtId_tokenHash}` -> DENIED (create-only).
11. Orphaned response referencing non-existent `sessionId` -> DENIED (`exists(/databases/.../sessions/$(sessionId))`).
12. Deleting a real (non-demo) session: `deleteDoc(realSession)` -> DENIED (`existing().isDemo == true`).
