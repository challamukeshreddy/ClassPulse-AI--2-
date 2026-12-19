/**
 * Server-only canonical demo answer keys.
 *
 * Kept strictly on the server so correct answers are never bundled into
 * frontend student code. Used for:
 * 1. Seeding demo sessions via POST /api/demo/seed-keys (teacher auth required).
 * 2. Fallback verification in resolveAnswerKeys when pre-seeded demo sessions
 *    in shared Firestore were encrypted under a different environment's secret.
 */

export const DEMO_SESSION_ID = 'demo-recursion-v1';
export const DEMO_FOLLOWUP_ID = 'demo-recursion-followup-v1';
export const DEMO_SESSION_IDS = [DEMO_SESSION_ID, DEMO_FOLLOWUP_ID] as const;

export interface DemoAnswerKeyEntry {
  id: string;
  correctAnswerIndex: number;
  explanation: string;
}

export const DEMO_KEYS_CLASS_1: DemoAnswerKeyEntry[] = [
  {
    id: 'q1',
    correctAnswerIndex: 1,
    explanation: 'Without a stopping base case, every recursive call pushes a new frame until stack memory is exhausted.',
  },
  {
    id: 'q2',
    correctAnswerIndex: 1,
    explanation: 'The last called function must finish first, so runtimes store stack frames in LIFO order.',
  },
  {
    id: 'q3',
    correctAnswerIndex: 2,
    explanation: 'Each call branches into two smaller subcalls and recomputes overlapping values exponentially.',
  },
  {
    id: 'q4',
    correctAnswerIndex: 1,
    explanation: 'Tail recursion leaves no pending work after the recursive call returns, allowing frame reuse in some compilers.',
  },
  {
    id: 'q5',
    correctAnswerIndex: 1,
    explanation: 'Dividing the array in half each step produces a call depth proportional to log2(n).',
  },
];

export const DEMO_KEYS_CLASS_2: DemoAnswerKeyEntry[] = [
  {
    id: 'q1',
    correctAnswerIndex: 1,
    explanation: 'Returning once n reaches 0 halts further recursive calls cleanly.',
  },
  {
    id: 'q2',
    correctAnswerIndex: 2,
    explanation: 'A(1) sits at the top of the LIFO call stack and completes before A(2) and A(3).',
  },
  {
    id: 'q3',
    correctAnswerIndex: 1,
    explanation: 'Caching each Fibonacci value prevents repeated subtree recomputation.',
  },
  {
    id: 'q4',
    correctAnswerIndex: 2,
    explanation: 'Passing the accumulator makes factHelper the final operation with no pending multiplication.',
  },
  {
    id: 'q5',
    correctAnswerIndex: 0,
    explanation: 'Halving 64 items each step takes log2(64) + 1 = 7 frames at most.',
  },
];

export const DEMO_ANSWER_KEYS_BY_SESSION_ID: Record<string, DemoAnswerKeyEntry[]> = {
  [DEMO_SESSION_ID]: DEMO_KEYS_CLASS_1,
  [DEMO_FOLLOWUP_ID]: DEMO_KEYS_CLASS_2,
};
