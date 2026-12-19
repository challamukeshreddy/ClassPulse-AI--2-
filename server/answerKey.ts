import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { DEMO_ANSWER_KEYS_BY_SESSION_ID } from './demoKeys.ts';

/**
 * Encrypts quiz answer keys (correctAnswerIndex & explanation) using AES-256-GCM
 * so sessions documents in Firestore never expose correct answers to students
 * prior to submission.
 *
 * Key priority for encrypting new sessions:
 * 1. ANSWER_KEY_SECRET (when configured, >= 8 chars — recommended for production).
 * 2. Stable workspace key derived from firebase-applet-config.json (projectId +
 *    firestoreDatabaseId) so dev preview and published Cloud Run stay in sync
 *    even when TEACHER_PASSCODE, SESSION_SECRET, or GEMINI_API_KEY differ or rotate.
 *
 * Decryption tries the primary key plus all legacy runtime-seed candidates so
 * previously created Firestore sessions continue verifying cleanly.
 */

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const answerKeyEntrySchema = z.object({
  id: z.string().min(1).max(64),
  correctAnswerIndex: z.number().int().min(0).max(3),
  explanation: z.string().min(1).max(600),
});

export type ServerAnswerKeyEntry = z.infer<typeof answerKeyEntrySchema>;

const answerKeyListSchema = z.array(answerKeyEntrySchema).min(1).max(10);

// Read-only legacy compatibility key derived from the documented demo gate
// passcode so pre-existing v1 sessions encrypted when TEACHER_PASSCODE matched
// the demo gate continue decrypting in environments where TEACHER_PASSCODE is unset.
// Never used to encrypt new sessions.
const LEGACY_V1_DEMO_KEY_HEX = '95ce4ab1a8571ce541204449877b43ca3f9cd00a5c94ba1c96612dac936ae17f';

let cachedWorkspaceSeed: string | null = null;
let ephemeralFallbackKey: Buffer | null = null;
let warnedShortSecret = false;

function getWorkspaceSeed(): string {
  if (cachedWorkspaceSeed !== null) return cachedWorkspaceSeed;
  try {
    const cfgPath = path.resolve(__dirname, '..', 'firebase-applet-config.json');
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
      projectId?: string;
      firestoreDatabaseId?: string;
      appId?: string;
    };
    const parts = [raw.projectId, raw.firestoreDatabaseId, raw.appId]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .map((v) => v.trim());
    cachedWorkspaceSeed = parts.length > 0 ? parts.join(':') : '';
  } catch {
    cachedWorkspaceSeed = '';
  }
  return cachedWorkspaceSeed;
}

function deriveLegacyV1Key(seed: string): Buffer {
  return crypto
    .createHmac('sha256', seed)
    .update('classpulse-aes256-answer-key-v1')
    .digest();
}

function deriveWorkspaceKey(): Buffer | null {
  const seed = getWorkspaceSeed();
  if (!seed) return null;
  return crypto
    .createHmac('sha256', seed)
    .update('classpulse-aes256-workspace-v2')
    .digest();
}

function getEncryptionKey(): Buffer {
  const explicit = process.env.ANSWER_KEY_SECRET?.trim();
  if (explicit && explicit.length >= 8) {
    return crypto.createHash('sha256').update(`classpulse-key:${explicit}`).digest();
  }
  if (explicit && explicit.length > 0 && !warnedShortSecret) {
    warnedShortSecret = true;
    console.warn(
      `[answerKey] ANSWER_KEY_SECRET is shorter than 8 characters (length=${explicit.length}); using stable workspace key.`
    );
  }
  const workspaceKey = deriveWorkspaceKey();
  if (workspaceKey) {
    return workspaceKey;
  }
  if (!ephemeralFallbackKey) {
    ephemeralFallbackKey = crypto.randomBytes(32);
  }
  return ephemeralFallbackKey;
}

function getDecryptionKeyCandidates(): Buffer[] {
  const candidates: Buffer[] = [];
  const seen = new Set<string>();
  const add = (key: Buffer | null | undefined) => {
    if (!key || key.length !== 32) return;
    const hex = key.toString('hex');
    if (seen.has(hex)) return;
    seen.add(hex);
    candidates.push(key);
  };

  // 1. Explicit configured secret (highest priority)
  const explicit = process.env.ANSWER_KEY_SECRET?.trim();
  if (explicit && explicit.length >= 8) {
    add(crypto.createHash('sha256').update(`classpulse-key:${explicit}`).digest());
  }

  // 2. Stable workspace key (default cross-environment key)
  add(deriveWorkspaceKey());

  // 3. Legacy v1 runtime-seed candidates (order matches prior waterfall)
  for (const raw of [
    process.env.SESSION_SECRET,
    process.env.TEACHER_PASSCODE,
    process.env.GEMINI_API_KEY,
  ]) {
    const trimmed = raw?.trim();
    if (trimmed && trimmed.length > 0) {
      add(deriveLegacyV1Key(trimmed));
    }
  }

  // 4. Read-only legacy compatibility key for pre-existing demo-gate v1 sessions
  add(Buffer.from(LEGACY_V1_DEMO_KEY_HEX, 'hex'));

  // 5. Ephemeral fallback (only relevant if firebase-applet-config.json is missing)
  add(ephemeralFallbackKey);

  return candidates;
}

export function encryptAnswerKey(entries: ServerAnswerKeyEntry[]): string {
  const validated = answerKeyListSchema.parse(entries);
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(validated), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${authTag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptAnswerKey(envelope: string): ServerAnswerKeyEntry[] {
  if (typeof envelope !== 'string' || !envelope.startsWith('v1.')) {
    throw new Error('Invalid answer key envelope format.');
  }
  const parts = envelope.split('.');
  if (parts.length !== 4) {
    throw new Error('Malformed encrypted answer key.');
  }
  const [, ivB64, tagB64, dataB64] = parts;
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error('Incomplete encrypted answer key.');
  }

  const iv = Buffer.from(ivB64, 'base64url');
  const authTag = Buffer.from(tagB64, 'base64url');
  const ciphertext = Buffer.from(dataB64, 'base64url');

  if (iv.length !== 12 || authTag.length !== 16 || ciphertext.length === 0) {
    throw new Error('Invalid encrypted answer key byte lengths.');
  }

  const candidates = getDecryptionKeyCandidates();
  let lastError: unknown = null;

  for (const key of candidates) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(authTag);
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      const parsed = JSON.parse(decrypted);
      return answerKeyListSchema.parse(parsed);
    } catch (err) {
      lastError = err;
    }
  }

  throw new Error(
    lastError instanceof Error
      ? `Unable to decrypt answer key (${lastError.message}).`
      : 'Unable to decrypt answer key with any configured key.'
  );
}

/**
 * Resolves answer keys using AES-256-GCM decryption first (trying primary,
 * workspace, and legacy key candidates), falling back to the built-in canonical
 * demo keys only when a pre-seeded demo session in shared Firestore cannot be decrypted.
 */
export function resolveAnswerKeys(envelope: string, sessionId?: string): ServerAnswerKeyEntry[] {
  try {
    return decryptAnswerKey(envelope);
  } catch (err) {
    if (sessionId && Object.prototype.hasOwnProperty.call(DEMO_ANSWER_KEYS_BY_SESSION_ID, sessionId)) {
      return answerKeyListSchema.parse(DEMO_ANSWER_KEYS_BY_SESSION_ID[sessionId]);
    }
    throw err;
  }
}

/**
 * Matches a question inside a resolved answer key by questionIndex and
 * (when provided) verifies the questionId matches to prevent stale/mismatched submissions.
 */
export function findAnswerKeyEntry(
  keys: ServerAnswerKeyEntry[],
  questionIndex: number,
  questionId?: string
): ServerAnswerKeyEntry | null {
  const byIndex = keys[questionIndex];
  if (byIndex && (!questionId || byIndex.id === questionId)) {
    return byIndex;
  }
  if (questionId) {
    const byId = keys.find((k) => k.id === questionId);
    if (byId) return byId;
  }
  return null;
}
