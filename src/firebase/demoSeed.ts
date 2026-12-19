import { collection, deleteDoc, doc, getDoc, getDocs, limit, query, where, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './config';
import { sealAnswerKeysApi } from '../services/api';
import {
  computeDoubtDeadline,
  DEFAULT_DOUBT_DURATION_HOURS,
  roundTimestampToTenMinutes,
  slugifyClusterId,
} from '../utils/analytics';
import { sha256Hex } from '../utils/tokens';
import type { AnswerKeyEntry, ConfidenceRating, PublicQuestion } from '../types/classpulse';

/**
 * Clearly labelled DEMO DATA for judges.
 *
 * Includes:
 * - Primary session: demo-recursion-v1 (Data Structures — Recursion)
 *   - 25 simulated quiz responses
 *   - 30 realistic mixed English, Telugu, and Telugu-English doubts
 *   - Includes redacted items and small clusters (< 3 doubts) so Privacy Guard is visibly demonstrated
 * - Linked follow-up session: demo-recursion-followup-v1
 *   - 20 simulated follow-up responses for instant Learning Recovery Loop comparison
 *
 * Never mixes simulated and real student submissions.
 * Never duplicates demo data on repeated loads.
 */

export const DEMO_SESSION_ID = 'demo-recursion-v1';
export const DEMO_FOLLOWUP_ID = 'demo-recursion-followup-v1';

const DEMO_QUESTIONS_CLASS_1: PublicQuestion[] = [
  {
    id: 'q1',
    question: 'What happens when a recursive function is missing its base case?',
    options: [
      'It immediately returns 0',
      'It calls itself indefinitely until a stack overflow occurs',
      'The compiler converts it into a while loop automatically',
      'It runs exactly twice and stops',
    ],
    conceptTag: 'Base Case',
    difficulty: 'easy',
  },
  {
    id: 'q2',
    question: 'Which data structure does the runtime use to track active recursive function calls?',
    options: ['Queue (FIFO)', 'Call Stack (LIFO)', 'Hash Table', 'Binary Heap'],
    conceptTag: 'Call Stack',
    difficulty: 'easy',
  },
  {
    id: 'q3',
    question: 'What is the time complexity of naive recursive Fibonacci(n) without memoization?',
    options: ['O(n)', 'O(n log n)', 'O(2^n)', 'O(log n)'],
    conceptTag: 'Time Complexity',
    difficulty: 'medium',
  },
  {
    id: 'q4',
    question: 'What makes a recursive function tail-recursive?',
    options: [
      'It has at least two base cases',
      'The recursive call is the very last operation before returning',
      'It uses global variables instead of parameters',
      'It modifies an array in place',
    ],
    conceptTag: 'Tail Recursion',
    difficulty: 'hard',
  },
  {
    id: 'q5',
    question: 'In a recursion tree for merge sort on n elements, what is the auxiliary stack space depth?',
    options: ['O(1)', 'O(log n)', 'O(n^2)', 'O(2^n)'],
    conceptTag: 'Stack Depth',
    difficulty: 'hard',
  },
];

const DEMO_KEYS_CLASS_1: AnswerKeyEntry[] = [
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

const DEMO_QUESTIONS_CLASS_2: PublicQuestion[] = [
  {
    id: 'q1',
    question: 'When designing a recursive countdown from n to 1, which condition prevents infinite recursion?',
    options: ['if (n >= 1)', 'if (n <= 0) return;', 'while (true)', 'return countdown(n)'],
    conceptTag: 'Base Case',
    difficulty: 'easy',
  },
  {
    id: 'q2',
    question: 'If function A calls A(3) -> A(2) -> A(1), which frame returns first?',
    options: ['A(3)', 'A(2)', 'A(1)', 'All return simultaneously'],
    conceptTag: 'Call Stack',
    difficulty: 'easy',
  },
  {
    id: 'q3',
    question: 'Why does adding memoization reduce naive Fibonacci time complexity from O(2^n) to O(n)?',
    options: [
      'It removes the base case completely',
      'It stores each subproblem result once and reuses it',
      'It sorts the inputs first',
      'It shrinks stack frames to zero bytes',
    ],
    conceptTag: 'Time Complexity',
    difficulty: 'medium',
  },
  {
    id: 'q4',
    question: 'Which factorial implementation is tail-recursive?',
    options: [
      'return n * fact(n - 1)',
      'return fact(n - 1) + fact(n - 2)',
      'return factHelper(n - 1, n * acc)',
      'return fact(n) - 1',
    ],
    conceptTag: 'Tail Recursion',
    difficulty: 'hard',
  },
  {
    id: 'q5',
    question: 'What is the maximum call stack depth for binary search implemented recursively on 64 sorted elements?',
    options: ['About 6–7 frames (O(log n))', '64 frames (O(n))', '4096 frames (O(n^2))', 'Always 1 frame'],
    conceptTag: 'Stack Depth',
    difficulty: 'hard',
  },
];

const DEMO_KEYS_CLASS_2: AnswerKeyEntry[] = [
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

// 25 simulated quiz patterns for Class 1 (hardest questions: Q4 Tail Recursion & Q3 Time Complexity)
const DEMO_CLASS_1_PATTERNS: boolean[][] = [
  [true, true, true, true, true],
  [true, true, true, false, true],
  [true, true, false, false, true],
  [true, true, true, false, false],
  [true, true, false, false, false],
  [true, true, true, true, false],
  [true, false, false, false, true],
  [true, true, false, false, true],
  [true, true, false, false, false],
  [true, true, true, false, false],
  [true, false, true, false, false],
  [false, true, false, false, false],
  [true, true, false, true, false],
  [true, true, false, false, true],
  [true, true, true, false, true],
  [true, true, false, false, false],
  [true, false, false, false, false],
  [true, true, false, false, false],
  [true, true, false, false, true],
  [false, true, true, false, false],
  [true, true, false, false, false],
  [true, true, false, true, false],
  [true, true, true, false, true],
  [true, false, false, false, false],
  [true, true, false, false, true],
];

// 20 simulated quiz patterns for Class 2 follow-up (visible recovery on Q3, Q4, Q5)
const DEMO_CLASS_2_PATTERNS: boolean[][] = [
  [true, true, true, true, true],
  [true, true, true, true, true],
  [true, true, true, false, true],
  [true, true, true, true, false],
  [true, true, true, true, true],
  [true, true, false, true, true],
  [true, true, true, false, true],
  [true, true, true, true, true],
  [true, true, true, false, false],
  [true, true, true, true, true],
  [true, false, true, true, true],
  [true, true, true, false, true],
  [true, true, false, false, true],
  [true, true, true, true, false],
  [true, true, true, true, true],
  [true, true, true, false, true],
  [true, true, true, true, true],
  [true, true, false, true, false],
  [true, true, true, true, true],
  [true, true, true, false, true],
];

interface SeedDoubtSpec {
  cleanedDoubt: string;
  englishVersion: string;
  language: string;
  topicTag: string;
  redactedSomething: boolean;
  unsure: boolean;
  upvoteCount: number;
}

// 30 realistic mixed English, Telugu, and Telugu-English doubts
// Includes 4 visible clusters (>= 3 doubts) and 2 suppressed small clusters (< 3 doubts)
const DEMO_DOUBTS: SeedDoubtSpec[] = [
  // Cluster 1: Tail Recursion (8 doubts)
  {
    cleanedDoubt: 'Why is n * fact(n - 1) not considered tail recursion?',
    englishVersion: 'Why is n * fact(n - 1) not considered tail recursion?',
    language: 'English',
    topicTag: 'Tail Recursion',
    redactedSomething: false,
    unsure: false,
    upvoteCount: 11,
  },
  {
    cleanedDoubt: 'Tail recursion లో stack memory నిజంగా save అవుతుందా in Java and Python?',
    englishVersion: 'Does tail recursion actually save stack memory in Java and Python?',
    language: 'Telugu-English',
    topicTag: 'Tail Recursion',
    redactedSomething: true,
    unsure: false,
    upvoteCount: 9,
  },
  {
    cleanedDoubt: 'Accumulator parameter ఎందుకు use చేయాలి tail recursive factorial లో?',
    englishVersion: 'Why should we use an accumulator parameter in a tail-recursive factorial?',
    language: 'Telugu-English',
    topicTag: 'Tail Recursion',
    redactedSomething: false,
    unsure: false,
    upvoteCount: 8,
  },
  {
    cleanedDoubt: 'టైల్ రికర్షన్ మరియు నార్మల్ రికర్షన్ మధ్య ముఖ్యమైన తేడా ఏమిటి?',
    englishVersion: 'What is the main difference between tail recursion and normal recursion?',
    language: 'Telugu',
    topicTag: 'Tail Recursion',
    redactedSomething: false,
    unsure: false,
    upvoteCount: 7,
  },
  {
    cleanedDoubt: 'Can every normal recursive function be rewritten using tail recursion?',
    englishVersion: 'Can every normal recursive function be rewritten using tail recursion?',
    language: 'English',
    topicTag: 'Tail Recursion',
    redactedSomething: false,
    unsure: false,
    upvoteCount: 5,
  },
  {
    cleanedDoubt: 'If the recursive call runs inside an if/else return statement, is it still tail recursion?',
    englishVersion: 'If the recursive call runs inside an if/else return statement, is it still tail recursion?',
    language: 'English',
    topicTag: 'Tail Recursion',
    redactedSomething: true,
    unsure: false,
    upvoteCount: 4,
  },
  {
    cleanedDoubt: 'Tail recursion ని loop గా ఎందుకు convert చేస్తుంది compiler?',
    englishVersion: 'Why does the compiler convert tail recursion into a loop?',
    language: 'Telugu-English',
    topicTag: 'Tail Recursion',
    redactedSomething: false,
    unsure: false,
    upvoteCount: 3,
  },
  {
    cleanedDoubt: 'Does tail recursion change the time complexity or only space complexity?',
    englishVersion: 'Does tail recursion change the time complexity or only space complexity?',
    language: 'English',
    topicTag: 'Tail Recursion',
    redactedSomething: false,
    unsure: false,
    upvoteCount: 6,
  },

  // Cluster 2: Time Complexity (7 doubts)
  {
    cleanedDoubt: 'How do we visually prove naive Fibonacci takes O(2^n) time instead of O(n^2)?',
    englishVersion: 'How do we visually prove naive Fibonacci takes O(2^n) time instead of O(n^2)?',
    language: 'English',
    topicTag: 'Time Complexity',
    redactedSomething: false,
    unsure: false,
    upvoteCount: 10,
  },
  {
    cleanedDoubt: 'Fibonacci recursion tree లో duplicate calls ఎన్నిసార్లు వస్తాయి?',
    englishVersion: 'How many times do duplicate calls repeat inside the Fibonacci recursion tree?',
    language: 'Telugu-English',
    topicTag: 'Time Complexity',
    redactedSomething: false,
    unsure: false,
    upvoteCount: 7,
  },
  {
    cleanedDoubt: 'రికర్షన్ టైమ్ కాంప్లెక్సిటీని మాస్టర్ థియరమ్ లేకుండా ఎలా కనుగొనాలి?',
    englishVersion: 'How can we find recursion time complexity without using the Master Theorem?',
    language: 'Telugu',
    topicTag: 'Time Complexity',
    redactedSomething: true,
    unsure: false,
    upvoteCount: 6,
  },
  {
    cleanedDoubt: 'Why does merge sort take O(n log n) when it makes two recursive calls like Fibonacci?',
    englishVersion: 'Why does merge sort take O(n log n) when it makes two recursive calls like Fibonacci?',
    language: 'English',
    topicTag: 'Time Complexity',
    redactedSomething: false,
    unsure: false,
    upvoteCount: 8,
  },
  {
    cleanedDoubt: 'Memoization add చేసిన తర్వాత O(n) space వాడుతుందా?',
    englishVersion: 'Does adding memoization require O(n) extra space?',
    language: 'Telugu-English',
    topicTag: 'Time Complexity',
    redactedSomething: false,
    unsure: false,
    upvoteCount: 4,
  },
  {
    cleanedDoubt: 'Can we draw the recurrence relation T(n) = T(n-1) + O(1) step by step?',
    englishVersion: 'Can we draw the recurrence relation T(n) = T(n-1) + O(1) step by step?',
    language: 'English',
    topicTag: 'Time Complexity',
    redactedSomething: false,
    unsure: false,
    upvoteCount: 5,
  },
  {
    cleanedDoubt: 'Which is faster in practice for n=40: recursion with memoization or iteration?',
    englishVersion: 'Which is faster in practice for n=40: recursion with memoization or iteration?',
    language: 'English',
    topicTag: 'Time Complexity',
    redactedSomething: false,
    unsure: false,
    upvoteCount: 3,
  },

  // Cluster 3: Call Stack (6 doubts)
  {
    cleanedDoubt: 'What values stay saved inside each stack frame during recursive unwinding?',
    englishVersion: 'What values stay saved inside each stack frame during recursive unwinding?',
    language: 'English',
    topicTag: 'Call Stack',
    redactedSomething: false,
    unsure: false,
    upvoteCount: 8,
  },
  {
    cleanedDoubt: 'Call stack లో return అయిన తర్వాత local variables ఏమవుతాయి?',
    englishVersion: 'What happens to local variables on the call stack after a function returns?',
    language: 'Telugu-English',
    topicTag: 'Call Stack',
    redactedSomething: true,
    unsure: false,
    upvoteCount: 6,
  },
  {
    cleanedDoubt: 'ప్రింట్ స్టేట్మెంట్ రికర్సివ్ కాల్ ముందు మరియు తర్వాత పెడితే అవుట్పుట్ ఎందుకు మారుతుంది?',
    englishVersion: 'Why does the output change when a print statement is placed before vs after the recursive call?',
    language: 'Telugu',
    topicTag: 'Call Stack',
    redactedSomething: false,
    unsure: false,
    upvoteCount: 7,
  },
  {
    cleanedDoubt: 'How deep can the default call stack go before throwing a StackOverflowError?',
    englishVersion: 'How deep can the default call stack go before throwing a StackOverflowError?',
    language: 'English',
    topicTag: 'Call Stack',
    redactedSomething: false,
    unsure: false,
    upvoteCount: 5,
  },
  {
    cleanedDoubt: 'Can two recursive calls share the same local variable without passing it as a parameter?',
    englishVersion: 'Can two recursive calls share the same local variable without passing it as a parameter?',
    language: 'English',
    topicTag: 'Call Stack',
    redactedSomething: false,
    unsure: false,
    upvoteCount: 2,
  },
  {
    cleanedDoubt: 'Stack frame diagram trace చేసేటప్పుడు reverse order ఎలా follow అవ్వాలి?',
    englishVersion: 'How should we follow the reverse unwinding order when tracing a stack frame diagram?',
    language: 'Telugu-English',
    topicTag: 'Call Stack',
    redactedSomething: false,
    unsure: false,
    upvoteCount: 4,
  },

  // Cluster 4: Base Case (6 doubts)
  {
    cleanedDoubt: 'When do we need more than one base case in a recursive function?',
    englishVersion: 'When do we need more than one base case in a recursive function?',
    language: 'English',
    topicTag: 'Base Case',
    redactedSomething: false,
    unsure: false,
    upvoteCount: 6,
  },
  {
    cleanedDoubt: 'Base case లో n == 0 బదులు n <= 0 రాయడం safe ఆ?',
    englishVersion: 'Is it safer to write n <= 0 instead of n == 0 in a base case?',
    language: 'Telugu-English',
    topicTag: 'Base Case',
    redactedSomething: false,
    unsure: false,
    upvoteCount: 5,
  },
  {
    cleanedDoubt: 'If we pass a negative input to factorial(n), does the base case still stop it?',
    englishVersion: 'If we pass a negative input to factorial(n), does the base case still stop it?',
    language: 'English',
    topicTag: 'Base Case',
    redactedSomething: true,
    unsure: false,
    upvoteCount: 4,
  },
  {
    cleanedDoubt: 'బేస్ కేస్ లేకుండా రికర్షన్ రన్ అయితే ఏ ఎర్రర్ వస్తుంది?',
    englishVersion: 'Which error occurs if recursion runs without a base case?',
    language: 'Telugu',
    topicTag: 'Base Case',
    redactedSomething: false,
    unsure: false,
    upvoteCount: 3,
  },
  {
    cleanedDoubt: 'Does the base case return value affect every waiting call above it?',
    englishVersion: 'Does the base case return value affect every waiting call above it?',
    language: 'English',
    topicTag: 'Base Case',
    redactedSomething: false,
    unsure: false,
    upvoteCount: 4,
  },
  {
    cleanedDoubt: 'How do I identify the smallest valid subproblem in tree recursion?',
    englishVersion: 'How do I identify the smallest valid subproblem in tree recursion?',
    language: 'English',
    topicTag: 'Base Case',
    redactedSomething: false,
    unsure: false,
    upvoteCount: 3,
  },

  // Small suppressed cluster A: Backtracking (2 doubts -> hidden by Privacy Guard < 3)
  {
    cleanedDoubt: 'Is backtracking just recursion combined with undoing state changes?',
    englishVersion: 'Is backtracking just recursion combined with undoing state changes?',
    language: 'English',
    topicTag: 'Backtracking',
    redactedSomething: false,
    unsure: false,
    upvoteCount: 2,
  },
  {
    cleanedDoubt: 'N-Queens లో recursion undo step clear గా మళ్ళీ చెప్పండి.',
    englishVersion: 'Please explain the undo step during recursion in N-Queens again.',
    language: 'Telugu-English',
    topicTag: 'Backtracking',
    redactedSomething: false,
    unsure: false,
    upvoteCount: 1,
  },

  // Small suppressed cluster B: Debugging Tools (1 doubt -> hidden by Privacy Guard < 3)
  {
    cleanedDoubt: 'Can we use the IDE call stack panel to step through recursive calls live?',
    englishVersion: 'Can we use the IDE call stack panel to step through recursive calls live?',
    language: 'English',
    topicTag: 'Debugging Tools',
    redactedSomething: false,
    unsure: true,
    upvoteCount: 1,
  },
];

function confidenceForPattern(isCorrect: boolean, idx: number): ConfidenceRating {
  if (isCorrect) {
    return idx % 3 === 0 ? 'somewhat_confident' : 'very_confident';
  }
  return idx % 4 === 0 ? 'somewhat_confident' : 'not_confident';
}

export async function ensureDemoDataExists(teacherToken: string): Promise<boolean> {
  try {
    const existing = await getDoc(doc(db, 'sessions', DEMO_SESSION_ID));
    if (existing.exists()) {
      return false;
    }
    await seedDemoData(teacherToken);
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `sessions/${DEMO_SESSION_ID}`);
  }
}

export async function deleteDemoData(): Promise<void> {
  const collectionsToClean = ['responses', 'doubts', 'doubtClusters', 'votes', 'reports'];
  for (const colName of collectionsToClean) {
    try {
      const q = query(collection(db, colName), where('isDemo', '==', true), limit(400));
      const snap = await getDocs(q);
      for (const d of snap.docs) {
        await deleteDoc(doc(db, colName, d.id));
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, colName);
    }
  }
  for (const sid of [DEMO_FOLLOWUP_ID, DEMO_SESSION_ID]) {
    try {
      const sDoc = await getDoc(doc(db, 'sessions', sid));
      if (sDoc.exists() && sDoc.data()?.isDemo === true) {
        await deleteDoc(doc(db, 'sessions', sid));
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `sessions/${sid}`);
    }
  }
}

export async function seedDemoData(teacherToken: string): Promise<void> {
  const [{ encryptedAnswerKey: key1 }, { encryptedAnswerKey: key2 }] = await Promise.all([
    sealAnswerKeysApi(teacherToken, DEMO_KEYS_CLASS_1),
    sealAnswerKeysApi(teacherToken, DEMO_KEYS_CLASS_2),
  ]);

  const nowMs = Date.now();
  const class1Created = roundTimestampToTenMinutes(nowMs - 2 * 60 * 60 * 1000);
  const class2Created = roundTimestampToTenMinutes(nowMs - 30 * 60 * 1000);

  // Write both demo session documents first so foreign-key exists() checks pass
  const sessionBatch = writeBatch(db);
  sessionBatch.set(doc(db, 'sessions', DEMO_SESSION_ID), {
    subject: 'Data Structures',
    topic: 'Recursion',
    learningMaterial:
      'Focus areas: base cases, LIFO call stack frames, Fibonacci recurrence trees, tail recursion optimization, and auxiliary stack depth.',
    status: 'completed',
    createdAt: class1Created,
    updatedAt: class1Created,
    doubtDurationHours: DEFAULT_DOUBT_DURATION_HOURS,
    doubtDeadline: computeDoubtDeadline(DEFAULT_DOUBT_DURATION_HOURS, nowMs),
    questionSet: DEMO_QUESTIONS_CLASS_1,
    encryptedAnswerKey: key1,
    questionCount: 5,
    parentSessionId: null,
    isDemo: true,
  });

  sessionBatch.set(doc(db, 'sessions', DEMO_FOLLOWUP_ID), {
    subject: 'Data Structures',
    topic: 'Recursion',
    learningMaterial:
      'Follow-up Learning Recovery quiz after 12-minute call stack tracing & tail recursion revision.',
    status: 'active',
    createdAt: class2Created,
    updatedAt: class2Created,
    doubtDurationHours: DEFAULT_DOUBT_DURATION_HOURS,
    doubtDeadline: computeDoubtDeadline(DEFAULT_DOUBT_DURATION_HOURS, nowMs),
    questionSet: DEMO_QUESTIONS_CLASS_2,
    encryptedAnswerKey: key2,
    questionCount: 5,
    parentSessionId: DEMO_SESSION_ID,
    isDemo: true,
  });

  try {
    await sessionBatch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'sessions (demo seed)');
  }

  // Write 25 simulated responses for Class 1 + 20 for Class 2
  const responseBatch = writeBatch(db);
  for (let i = 0; i < DEMO_CLASS_1_PATTERNS.length; i += 1) {
    const pattern = DEMO_CLASS_1_PATTERNS[i];
    const tokenHash = await sha256Hex(`demo-c1-student-${i + 1}`);
    const responseId = `${DEMO_SESSION_ID}_${tokenHash}`;
    const answers = pattern.map((correct, qIdx) =>
      correct ? DEMO_KEYS_CLASS_1[qIdx].correctAnswerIndex : (DEMO_KEYS_CLASS_1[qIdx].correctAnswerIndex + 1 + (i % 2)) % 4
    );
    const score = pattern.filter(Boolean).length;
    const confidenceRatings = pattern.map((correct, qIdx) => confidenceForPattern(correct, i + qIdx));
    responseBatch.set(doc(db, 'responses', responseId), {
      sessionId: DEMO_SESSION_ID,
      answers,
      correctFlags: pattern,
      score,
      confidenceRatings,
      submittedAt: roundTimestampToTenMinutes(nowMs - (110 - i * 2) * 60 * 1000),
      anonymousSessionTokenHash: tokenHash,
      isDemo: true,
    });
  }

  for (let i = 0; i < DEMO_CLASS_2_PATTERNS.length; i += 1) {
    const pattern = DEMO_CLASS_2_PATTERNS[i];
    const tokenHash = await sha256Hex(`demo-c2-student-${i + 1}`);
    const responseId = `${DEMO_FOLLOWUP_ID}_${tokenHash}`;
    const answers = pattern.map((correct, qIdx) =>
      correct ? DEMO_KEYS_CLASS_2[qIdx].correctAnswerIndex : (DEMO_KEYS_CLASS_2[qIdx].correctAnswerIndex + 1) % 4
    );
    const score = pattern.filter(Boolean).length;
    const confidenceRatings = pattern.map((correct, qIdx) => confidenceForPattern(correct, i + qIdx + 1));
    responseBatch.set(doc(db, 'responses', responseId), {
      sessionId: DEMO_FOLLOWUP_ID,
      answers,
      correctFlags: pattern,
      score,
      confidenceRatings,
      submittedAt: roundTimestampToTenMinutes(nowMs - (25 - i) * 60 * 1000),
      anonymousSessionTokenHash: tokenHash,
      isDemo: true,
    });
  }

  try {
    await responseBatch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'responses (demo seed)');
  }

  // Write 30 realistic mixed English/Telugu doubts for Class 1
  const doubtBatch = writeBatch(db);
  for (let i = 0; i < DEMO_DOUBTS.length; i += 1) {
    const d = DEMO_DOUBTS[i];
    const id = `demo-doubt-${String(i + 1).padStart(2, '0')}`;
    doubtBatch.set(doc(db, 'doubts', id), {
      sessionId: DEMO_SESSION_ID,
      cleanedDoubt: d.cleanedDoubt,
      englishVersion: d.englishVersion,
      language: d.language,
      redactedSomething: d.redactedSomething,
      unsure: d.unsure,
      topicTag: d.topicTag,
      concept: d.topicTag,
      clusterId: slugifyClusterId(d.topicTag),
      upvoteCount: d.upvoteCount,
      createdAt: roundTimestampToTenMinutes(nowMs - (100 - i * 2) * 60 * 1000),
      isDemo: true,
    });
  }

  try {
    await doubtBatch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'doubts (demo seed)');
  }
}

export async function resetDemoData(teacherToken: string): Promise<void> {
  await deleteDemoData();
  await seedDemoData(teacherToken);
}
