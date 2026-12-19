import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

/**
 * Demonstration passcode gate for the /teacher route.
 *
 * IMPORTANT: This is a lightweight server-side demonstration gate, NOT
 * production-grade authentication. Configure TEACHER_PASSCODE in
 * Settings -> Secrets before sharing broadly.
 *
 * When TEACHER_PASSCODE is unset, the server validates against the scrypt
 * digest of the documented demo passcode without storing plaintext credentials.
 */

const DEMO_SALT = 'classpulse-demo-gate-v1';
const DEMO_HASH_HEX = 'f3e4f3c6b69cc0c9190c1b203381358b7ad24b1e85c2e8e55f5ffc1d3bd621b7';

// Ephemeral in-memory signing secret fallback (never persisted to disk)
const TOKEN_SIGNING_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

export function verifyTeacherPasscode(candidate: string): boolean {
  if (typeof candidate !== 'string' || candidate.length === 0 || candidate.length > 128) {
    return false;
  }

  const configured = process.env.TEACHER_PASSCODE?.trim();
  if (configured && configured.length > 0) {
    const a = crypto.createHash('sha256').update(candidate).digest();
    const b = crypto.createHash('sha256').update(configured).digest();
    return crypto.timingSafeEqual(a, b);
  }

  const derived = crypto.scryptSync(candidate, DEMO_SALT, 32);
  const expected = Buffer.from(DEMO_HASH_HEX, 'hex');
  return crypto.timingSafeEqual(derived, expected);
}

export function issueTeacherToken(): { token: string; expiresAt: number; usingCustomPasscode: boolean } {
  const expiresAt = Date.now() + TOKEN_TTL_MS;
  const nonce = crypto.randomBytes(16).toString('hex');
  const payload = Buffer.from(JSON.stringify({ role: 'teacher', exp: expiresAt, nonce })).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SIGNING_SECRET).update(payload).digest('base64url');
  const usingCustomPasscode = Boolean(process.env.TEACHER_PASSCODE?.trim());
  return {
    token: `${payload}.${sig}`,
    expiresAt,
    usingCustomPasscode,
  };
}

export function verifyTeacherToken(token: string): boolean {
  if (typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  if (!payload || !sig) return false;

  const expectedSig = crypto.createHmac('sha256', TOKEN_SIGNING_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return false;
  }

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      role?: string;
      exp?: number;
    };
    return decoded.role === 'teacher' && typeof decoded.exp === 'number' && decoded.exp > Date.now();
  } catch {
    return false;
  }
}

export function requireTeacherAuth(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Teacher authorization required. Please unlock the teacher dashboard.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  if (!verifyTeacherToken(token)) {
    res.status(401).json({ error: 'Your teacher session has expired. Please enter the passcode again.' });
    return;
  }
  next();
}
