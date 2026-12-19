/**
 * Client-side pseudonymous token utilities for duplicate quiz & upvote prevention.
 *
 * Important privacy note: Random locally generated tokens are pseudonymous,
 * NOT mathematically anonymous. They prevent accidental duplicate submissions
 * without collecting names, emails, accounts, or device fingerprints.
 */

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function sha256Hex(value: string): Promise<string> {
  const encoded = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return bytesToHex(new Uint8Array(digest));
}

function generateRandomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export function getOrCreateSessionToken(sessionId: string): string {
  const key = `classpulse_quiz_token_${sessionId}`;
  try {
    const existing = window.localStorage.getItem(key);
    if (existing && /^[a-f0-9]{64}$/.test(existing)) {
      return existing;
    }
    const created = generateRandomToken();
    window.localStorage.setItem(key, created);
    return created;
  } catch {
    return generateRandomToken();
  }
}

export function getOrCreateVoteToken(sessionId: string): string {
  const key = `classpulse_vote_token_${sessionId}`;
  try {
    const existing = window.localStorage.getItem(key);
    if (existing && /^[a-f0-9]{64}$/.test(existing)) {
      return existing;
    }
    const created = generateRandomToken();
    window.localStorage.setItem(key, created);
    return created;
  } catch {
    return generateRandomToken();
  }
}

export function getLocalVotedDoubtIds(sessionId: string): Set<string> {
  const key = `classpulse_voted_ids_${sessionId}`;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((v) => typeof v === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

export function markLocalDoubtVoted(sessionId: string, doubtId: string): void {
  const key = `classpulse_voted_ids_${sessionId}`;
  try {
    const ids = getLocalVotedDoubtIds(sessionId);
    ids.add(doubtId);
    window.localStorage.setItem(key, JSON.stringify(Array.from(ids)));
  } catch {
    // Ignore storage quota errors
  }
}

export function hasSubmittedQuizLocally(sessionId: string): boolean {
  const key = `classpulse_quiz_done_${sessionId}`;
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

export function markQuizSubmittedLocally(sessionId: string): void {
  const key = `classpulse_quiz_done_${sessionId}`;
  try {
    window.localStorage.setItem(key, '1');
  } catch {
    // Ignore storage quota errors
  }
}
