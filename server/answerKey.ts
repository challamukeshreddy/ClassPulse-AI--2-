import crypto from 'node:crypto';
import { z } from 'zod';

/**
 * Encrypts quiz answer keys (correctAnswerIndex & explanation) using AES-256-GCM
 * so sessions documents in Firestore never expose correct answers to students
 * prior to submission.
 */

export const answerKeyEntrySchema = z.object({
  id: z.string().min(1).max(64),
  correctAnswerIndex: z.number().int().min(0).max(3),
  explanation: z.string().min(1).max(600),
});

export type ServerAnswerKeyEntry = z.infer<typeof answerKeyEntrySchema>;

const answerKeyListSchema = z.array(answerKeyEntrySchema).min(1).max(10);

let ephemeralFallbackKey: Buffer | null = null;

function getEncryptionKey(): Buffer {
  const explicit = process.env.ANSWER_KEY_SECRET?.trim();
  if (explicit && explicit.length >= 8) {
    return crypto.createHash('sha256').update(`classpulse-key:${explicit}`).digest();
  }
  // Derive a domain-separated key from an available runtime secret so encrypted
  // answer keys remain decryptable across server restarts inside AI Studio.
  const runtimeSeed =
    process.env.SESSION_SECRET?.trim() ||
    process.env.TEACHER_PASSCODE?.trim() ||
    process.env.GEMINI_API_KEY?.trim() ||
    '';
  if (runtimeSeed.length > 0) {
    return crypto
      .createHmac('sha256', runtimeSeed)
      .update('classpulse-aes256-answer-key-v1')
      .digest();
  }
  if (!ephemeralFallbackKey) {
    ephemeralFallbackKey = crypto.randomBytes(32);
  }
  return ephemeralFallbackKey;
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

  const key = getEncryptionKey();
  const iv = Buffer.from(ivB64, 'base64url');
  const authTag = Buffer.from(tagB64, 'base64url');
  const ciphertext = Buffer.from(dataB64, 'base64url');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  const parsed = JSON.parse(decrypted);
  return answerKeyListSchema.parse(parsed);
}
