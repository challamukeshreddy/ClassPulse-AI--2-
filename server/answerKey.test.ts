import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { decryptAnswerKey, encryptAnswerKey, type ServerAnswerKeyEntry } from './answerKey';

const SAMPLE_KEYS: ServerAnswerKeyEntry[] = [
  { id: 'q1', correctAnswerIndex: 1, explanation: 'Definite integral gives area under curve.' },
  { id: 'q2', correctAnswerIndex: 3, explanation: 'Fundamental theorem links derivative and integral.' },
];

function withEnv(patch: Record<string, string | undefined>, fn: () => void) {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(patch)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

function legacySeal(seed: string, entries: ServerAnswerKeyEntry[]): string {
  const key = crypto
    .createHmac('sha256', seed)
    .update('classpulse-aes256-answer-key-v1')
    .digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(entries), 'utf8')), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${authTag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

test('round-trips answer keys with default workspace key', () => {
  withEnv(
    { ANSWER_KEY_SECRET: undefined, SESSION_SECRET: undefined, TEACHER_PASSCODE: undefined },
    () => {
      const sealed = encryptAnswerKey(SAMPLE_KEYS);
      assert.ok(sealed.startsWith('v1.'));
      const restored = decryptAnswerKey(sealed);
      assert.deepEqual(restored, SAMPLE_KEYS);
    }
  );
});

test('remains decryptable when TEACHER_PASSCODE, SESSION_SECRET, or GEMINI_API_KEY differ', () => {
  let sealed = '';
  withEnv(
    {
      ANSWER_KEY_SECRET: undefined,
      TEACHER_PASSCODE: 'pass-from-dev',
      SESSION_SECRET: 'sess-from-dev-12345',
      GEMINI_API_KEY: 'gem-from-dev',
    },
    () => {
      sealed = encryptAnswerKey(SAMPLE_KEYS);
    }
  );

  withEnv(
    {
      ANSWER_KEY_SECRET: undefined,
      TEACHER_PASSCODE: undefined,
      SESSION_SECRET: undefined,
      GEMINI_API_KEY: 'completely-different-prod-key',
    },
    () => {
      assert.deepEqual(decryptAnswerKey(sealed), SAMPLE_KEYS);
    }
  );
});

test('decrypts legacy v1 envelopes sealed with TEACHER_PASSCODE or GEMINI_API_KEY', () => {
  const sealedWithPass = legacySeal('custom-pass-999', SAMPLE_KEYS);
  const sealedWithGemini = legacySeal('legacy-gemini-key', SAMPLE_KEYS);
  const sealedWithDemoGate = legacySeal('demo123', SAMPLE_KEYS);

  withEnv(
    { ANSWER_KEY_SECRET: undefined, TEACHER_PASSCODE: 'custom-pass-999', GEMINI_API_KEY: undefined },
    () => {
      assert.deepEqual(decryptAnswerKey(sealedWithPass), SAMPLE_KEYS);
    }
  );

  withEnv(
    { ANSWER_KEY_SECRET: undefined, TEACHER_PASSCODE: undefined, GEMINI_API_KEY: 'legacy-gemini-key' },
    () => {
      assert.deepEqual(decryptAnswerKey(sealedWithGemini), SAMPLE_KEYS);
    }
  );

  // Even with TEACHER_PASSCODE unset in published Cloud Run, legacy demo-gate v1 sessions still decrypt
  withEnv(
    { ANSWER_KEY_SECRET: undefined, TEACHER_PASSCODE: undefined, SESSION_SECRET: undefined, GEMINI_API_KEY: 'other' },
    () => {
      assert.deepEqual(decryptAnswerKey(sealedWithDemoGate), SAMPLE_KEYS);
    }
  );
});

test('explicit ANSWER_KEY_SECRET encrypts and decrypts cleanly', () => {
  let sealed = '';
  withEnv({ ANSWER_KEY_SECRET: 'super-strong-test-secret-xyz' }, () => {
    sealed = encryptAnswerKey(SAMPLE_KEYS);
    assert.deepEqual(decryptAnswerKey(sealed), SAMPLE_KEYS);
  });

  withEnv({ ANSWER_KEY_SECRET: 'wrong-secret-abc' }, () => {
    assert.throws(() => decryptAnswerKey(sealed), /Unable to decrypt answer key/);
  });
});

test('rejects malformed and tampered envelopes', () => {
  assert.throws(() => decryptAnswerKey('invalid'), /Invalid answer key envelope format/);
  const sealed = encryptAnswerKey(SAMPLE_KEYS);
  const parts = sealed.split('.');
  const tamperedCt = Buffer.from(parts[3], 'base64url');
  tamperedCt[0] ^= 0xff;
  const tampered = `${parts[0]}.${parts[1]}.${parts[2]}.${tamperedCt.toString('base64url')}`;
  assert.throws(() => decryptAnswerKey(tampered), /Unable to decrypt answer key/);
});
