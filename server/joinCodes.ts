import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { getServerFirestore } from './firestore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, '../data');
const STORE_PATH = path.join(DATA_DIR, 'join-codes.json');

interface JoinCodeRecord {
  sessionId: string;
  createdAt: string;
}

type JoinCodeMap = Record<string, JoinCodeRecord>;

const JOIN_CODE_REGEX = /^\d{6}$/;
const SESSION_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

let memoryCache: JoinCodeMap | null = null;
let firestoreJoinCodesAvailable: boolean | null = null;

function ensureStoreLoaded(): JoinCodeMap {
  if (memoryCache) return memoryCache;
  try {
    if (fs.existsSync(STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const sanitized: JoinCodeMap = {};
        for (const [code, value] of Object.entries(parsed as Record<string, unknown>)) {
          if (
            JOIN_CODE_REGEX.test(code) &&
            value &&
            typeof value === 'object' &&
            typeof (value as JoinCodeRecord).sessionId === 'string' &&
            SESSION_ID_REGEX.test((value as JoinCodeRecord).sessionId)
          ) {
            sanitized[code] = {
              sessionId: (value as JoinCodeRecord).sessionId,
              createdAt:
                typeof (value as JoinCodeRecord).createdAt === 'string'
                  ? (value as JoinCodeRecord).createdAt
                  : new Date().toISOString(),
            };
          }
        }
        memoryCache = sanitized;
        return memoryCache;
      }
    }
  } catch (err) {
    console.warn('[joinCodes] Could not read join-codes.json; starting with empty store:', err);
  }
  memoryCache = {};
  return memoryCache;
}

function persistStore(map: JoinCodeMap): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpPath = `${STORE_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(map, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

function isPermissionDeniedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const code = (err as { code?: string })?.code;
  return code === 'permission-denied' || msg.toLowerCase().includes('permission');
}

async function tryWriteJoinCodeToFirestore(code: string, sessionId: string, createdAt: string): Promise<void> {
  if (firestoreJoinCodesAvailable === false) return;
  try {
    const db = getServerFirestore();
    await setDoc(doc(db, 'joinCodes', code), {
      code,
      sessionId,
      createdAt,
    });
    firestoreJoinCodesAvailable = true;
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      firestoreJoinCodesAvailable = false;
      return;
    }
    console.warn('[joinCodes] Firestore sync skipped:', err instanceof Error ? err.message : String(err));
  }
}

async function tryReadJoinCodeFromFirestore(code: string): Promise<string | null> {
  if (firestoreJoinCodesAvailable === false) return null;
  try {
    const db = getServerFirestore();
    const snap = await getDoc(doc(db, 'joinCodes', code));
    firestoreJoinCodesAvailable = true;
    if (!snap.exists()) return null;
    const data = snap.data() as { sessionId?: unknown };
    if (typeof data.sessionId === 'string' && SESSION_ID_REGEX.test(data.sessionId)) {
      return data.sessionId;
    }
    return null;
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      firestoreJoinCodesAvailable = false;
      return null;
    }
    return null;
  }
}

export function findJoinCodeBySessionId(sessionId: string): string | null {
  const map = ensureStoreLoaded();
  for (const [code, record] of Object.entries(map)) {
    if (record.sessionId === sessionId) return code;
  }
  return null;
}

export function listSessionJoinCodes(): Record<string, string> {
  const map = ensureStoreLoaded();
  const bySession: Record<string, string> = {};
  for (const [code, record] of Object.entries(map)) {
    bySession[record.sessionId] = code;
  }
  return bySession;
}

export async function getOrCreateJoinCodeForSession(sessionId: string): Promise<string> {
  if (!SESSION_ID_REGEX.test(sessionId)) {
    throw new Error('Invalid session ID format.');
  }

  const map = ensureStoreLoaded();
  const existing = findJoinCodeBySessionId(sessionId);
  if (existing) {
    return existing;
  }

  // Generate a collision-free cryptographically random 6-digit numeric code
  let candidate = '';
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const next = crypto.randomInt(100000, 1000000).toString();
    if (!Object.prototype.hasOwnProperty.call(map, next)) {
      const existingRemote = await tryReadJoinCodeFromFirestore(next);
      if (!existingRemote) {
        candidate = next;
        break;
      }
    }
  }

  if (!candidate) {
    throw new Error('Could not generate a unique 6-digit joining code. Please retry.');
  }

  const createdAt = new Date().toISOString();
  map[candidate] = { sessionId, createdAt };
  persistStore(map);
  await tryWriteJoinCodeToFirestore(candidate, sessionId, createdAt);
  return candidate;
}

export async function resolveJoinCodeToSessionId(code: string): Promise<string | null> {
  const cleaned = code.trim();
  if (!JOIN_CODE_REGEX.test(cleaned)) return null;

  const map = ensureStoreLoaded();
  const local = map[cleaned];
  if (local) return local.sessionId;

  const remoteSessionId = await tryReadJoinCodeFromFirestore(cleaned);
  if (remoteSessionId) {
    map[cleaned] = { sessionId: remoteSessionId, createdAt: new Date().toISOString() };
    persistStore(map);
    return remoteSessionId;
  }
  return null;
}

export function deleteJoinCodeForSession(sessionId: string): void {
  const map = ensureStoreLoaded();
  let changed = false;
  for (const [code, record] of Object.entries(map)) {
    if (record.sessionId === sessionId) {
      delete map[code];
      changed = true;
    }
  }
  if (changed) {
    persistStore(map);
  }
}
