import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import {
  Plus,
  QrCode,
  Copy,
  Check,
  RefreshCw,
  AlertCircle,
  Lock,
  ExternalLink,
  RotateCcw,
  GitCompareArrows,
  Play,
  CheckCircle2,
  Maximize2,
  ShieldCheck,
  Clock,
  Sparkles,
  MessageSquare,
} from 'lucide-react';
import {
  createSessionDoc,
  fetchSessionResponsesOnce,
  getComparisonVerdict,
  getDoubtClustersDoc,
  getSessionReport,
  saveComparisonVerdict,
  saveDoubtClustersDoc,
  saveSessionReport,
  setSessionStatus,
  subscribeSessionAttempts,
  subscribeSessionDoubts,
  subscribeSessionResponses,
  subscribeSessions,
  updateSessionDraftQuestions,
} from '../firebase/firestoreService';
import {
  DEMO_FOLLOWUP_ID,
  DEMO_SESSION_ID,
  ensureDemoDataExists,
  resetDemoData,
} from '../firebase/demoSeed';
import {
  analyzeSessionApi,
  compareSessionsApi,
  ensureJoinCodeApi,
  fetchJoinCodesApi,
  generateQuizApi,
  getPublicConfigApi,
  groupDoubtsApi,
  loginTeacher,
  revealAnswerKeysApi,
  sealAnswerKeysApi,
} from '../services/api';
import {
  buildRecoveryComparison,
  calculateSessionStats,
  formatCoarseTime,
  formatDoubtCountdown,
  getSafeDoubtsForReport,
  isDoubtPortalOpen,
  summarizeParticipation,
} from '../utils/analytics';
import { resolveStudentJoinUrl } from '../utils/qrUrl';
import { PrivacyGuardPanel } from '../components/PrivacyGuardPanel';
import { QuizCharts } from '../components/QuizCharts';
import { AiReportView } from '../components/AiReportView';
import { RecoveryComparison } from '../components/RecoveryComparison';
import { QrProjectionModal } from '../components/QrProjectionModal';
import { SessionCreator } from '../components/SessionCreator';
import { QuestionReview } from '../components/QuestionReview';
import type {
  AnswerKeyEntry,
  ComparisonDoc,
  DoubtClustersDoc,
  DoubtDoc,
  PublicQuestion,
  QuizAttemptDoc,
  QuizResponseDoc,
  ReportDoc,
  SessionDoc,
} from '../types/classpulse';

type TeacherTab = 'sessions' | 'live' | 'report' | 'recovery';

export function TeacherPage() {
  // Teacher Bearer token is stored strictly in React memory (never localStorage)
  const [teacherToken, setTeacherToken] = useState<string | null>(null);
  const [demoNotice, setDemoNotice] = useState<string>('');
  const [passcodeInput, setPasscodeInput] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<TeacherTab>('live');
  const [sessions, setSessions] = useState<SessionDoc[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string>(DEMO_SESSION_ID);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsError, setSessionsError] = useState<string | null>(null);

  // Real-time data for selected session
  const [attempts, setAttempts] = useState<QuizAttemptDoc[]>([]);
  const [responses, setResponses] = useState<QuizResponseDoc[]>([]);
  const [doubts, setDoubts] = useState<DoubtDoc[]>([]);
  const [doubtsLoading, setDoubtsLoading] = useState(false);
  const [doubtsError, setDoubtsError] = useState<string | null>(null);
  const doubtArrivalSeqRef = useRef<Map<string, number>>(new Map());
  const nextArrivalSeqRef = useRef(1);
  const [publicAppUrl, setPublicAppUrl] = useState<string | null>(null);
  const [doubtClustersDoc, setDoubtClustersDoc] = useState<DoubtClustersDoc | null>(null);
  const [groupingDoubts, setGroupingDoubts] = useState(false);
  const [groupingError, setGroupingError] = useState<string | null>(null);
  const [reportDoc, setReportDoc] = useState<ReportDoc | null>(null);
  const [generatingReport, setGeneratingReport] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  // Live countdown clock for doubt portal
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Create session & quiz generation flow
  const [showCreator, setShowCreator] = useState(false);
  const [followUpParent, setFollowUpParent] = useState<SessionDoc | null>(null);
  const [creatingQuiz, setCreatingQuiz] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Question review state
  const [reviewSession, setReviewSession] = useState<SessionDoc | null>(null);
  const [reviewQuestions, setReviewQuestions] = useState<PublicQuestion[]>([]);
  const [reviewAnswerKeys, setReviewAnswerKeys] = useState<AnswerKeyEntry[]>([]);
  const [reviewDirty, setReviewDirty] = useState(false);
  const [regeneratingQuiz, setRegeneratingQuiz] = useState(false);
  const [activatingSession, setActivatingSession] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);

  // QR projection & copy state
  const [showQrModal, setShowQrModal] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [joinCodes, setJoinCodes] = useState<Record<string, string>>({});

  // Demo reset & toast banner
  const [confirmingDemoReset, setConfirmingDemoReset] = useState(false);
  const [resettingDemo, setResettingDemo] = useState(false);
  const [actionBanner, setActionBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  // Learning Recovery Loop comparison state
  const [parentCompId, setParentCompId] = useState<string>(DEMO_SESSION_ID);
  const [followUpCompId, setFollowUpCompId] = useState<string>(DEMO_FOLLOWUP_ID);
  const [parentCompResponses, setParentCompResponses] = useState<QuizResponseDoc[]>([]);
  const [followUpCompResponses, setFollowUpCompResponses] = useState<QuizResponseDoc[]>([]);
  const [savedComparison, setSavedComparison] = useState<ComparisonDoc | null>(null);
  const [loadingVerdict, setLoadingVerdict] = useState(false);
  const [comparisonError, setComparisonError] = useState<string | null>(null);

  const selectedSession = useMemo(
    () => sessions.find((s) => s.id === selectedSessionId) ?? sessions[0] ?? null,
    [sessions, selectedSessionId]
  );

  const stats = useMemo(
    () =>
      selectedSession
        ? calculateSessionStats(selectedSession.questionSet, responses, doubts)
        : null,
    [selectedSession, responses, doubts]
  );

  const parentCompSession = useMemo(
    () => sessions.find((s) => s.id === parentCompId) ?? null,
    [sessions, parentCompId]
  );
  const followUpCompSession = useMemo(
    () => sessions.find((s) => s.id === followUpCompId) ?? null,
    [sessions, followUpCompId]
  );

  const parentCompStats = useMemo(
    () =>
      parentCompSession
        ? calculateSessionStats(parentCompSession.questionSet, parentCompResponses, [])
        : null,
    [parentCompSession, parentCompResponses]
  );
  const followUpCompStats = useMemo(
    () =>
      followUpCompSession
        ? calculateSessionStats(followUpCompSession.questionSet, followUpCompResponses, [])
        : null,
    [followUpCompSession, followUpCompResponses]
  );

  const comparisonPoints = useMemo(
    () =>
      parentCompStats && followUpCompStats
        ? buildRecoveryComparison(parentCompStats, followUpCompStats)
        : [],
    [parentCompStats, followUpCompStats]
  );

  const participation = useMemo(
    () => summarizeParticipation(attempts, responses, nowMs),
    [attempts, responses, nowMs]
  );

  // Lookup helpers so every individual teacher doubt shows its group count & AI note when available
  const topicClusterById = useMemo(() => {
    const map = new Map<string, NonNullable<typeof stats>['allClusters'][number]>();
    for (const c of stats?.allClusters ?? []) {
      map.set(c.clusterId, c);
    }
    return map;
  }, [stats]);

  const aiInsightByTopic = useMemo(() => {
    const map = new Map<string, { misconception: string; confusionReason: string; doubtCount: number }>();
    for (const c of doubtClustersDoc?.clusters ?? []) {
      map.set(c.topic.trim().toLowerCase(), {
        misconception: c.misconception,
        confusionReason: c.confusionReason,
        doubtCount: c.doubtCount,
      });
    }
    return map;
  }, [doubtClustersDoc]);

  const sortedTeacherDoubts = useMemo(() => {
    const seqMap = doubtArrivalSeqRef.current;
    return doubts.slice().sort((a, b) => {
      const timeCmp = b.createdAt.localeCompare(a.createdAt);
      if (timeCmp !== 0) return timeCmp;
      return (seqMap.get(b.id) ?? 0) - (seqMap.get(a.id) ?? 0);
    });
  }, [doubts]);

  const joinInfo = useMemo(() => {
    if (!selectedSession) return { url: '', origin: '', isPreviewOnly: false };
    return resolveStudentJoinUrl(selectedSession.id, window.location.origin, publicAppUrl);
  }, [selectedSession, publicAppUrl]);
  const joinUrl = joinInfo.url;

  const selectedJoinCode = selectedSession ? joinCodes[selectedSession.id] || selectedSession.joinCode || null : null;

  const formatCode = (code?: string | null) =>
    code && /^\d{6}$/.test(code) ? `${code.slice(0, 3)} ${code.slice(3)}` : code || '';

  // Seed demo data once after login (never duplicates) and subscribe to sessions
  useEffect(() => {
    if (!teacherToken) return;
    let active = true;
    setSessionsLoading(true);
    setSessionsError(null);

    ensureDemoDataExists(teacherToken)
      .then((seeded) => {
        if (active && seeded) {
          setActionBanner({
            kind: 'success',
            text: 'Loaded DEMO DATA (Data Structures — Recursion) with 25 simulated quiz responses and 30 mixed English/Telugu doubts.',
          });
        }
      })
      .catch((err) => {
        if (!active) return;
        setSessionsError(err instanceof Error ? err.message : 'Unable to initialize Firestore demo data.');
      });

    fetchJoinCodesApi(teacherToken)
      .then(({ codes }) => {
        if (active) setJoinCodes((prev) => ({ ...codes, ...prev }));
      })
      .catch(() => {
        // Non-blocking; individual codes will be ensured on selection
      });

    const unsub = subscribeSessions(
      (list) => {
        setSessions(list);
        setSessionsLoading(false);
        if (list.length > 0 && !list.some((s) => s.id === selectedSessionId)) {
          setSelectedSessionId(list[0].id);
        }
      },
      (err) => {
        setSessionsError(err.message);
        setSessionsLoading(false);
      }
    );

    return () => {
      active = false;
      unsub();
    };
  }, [teacherToken]);

  // Ensure selected active/draft session has a unique 6-digit joining code
  useEffect(() => {
    if (!teacherToken || !selectedSession?.id) return;
    if (joinCodes[selectedSession.id]) return;
    let active = true;
    ensureJoinCodeApi(teacherToken, selectedSession.id)
      .then(({ joinCode }) => {
        if (active) {
          setJoinCodes((prev) => ({ ...prev, [selectedSession.id]: joinCode }));
        }
      })
      .catch(() => {
        // Keep dashboard usable even if code generation briefly fails
      });
    return () => {
      active = false;
    };
  }, [teacherToken, selectedSession?.id, joinCodes]);

  // Load configured public deployment origin once for QR code generation
  useEffect(() => {
    let active = true;
    getPublicConfigApi()
      .then((cfg) => {
        if (active) setPublicAppUrl(cfg.publicAppUrl);
      })
      .catch(() => {
        // Fallback to window.location.origin
      });
    return () => {
      active = false;
    };
  }, []);

  // Subscribe to real-time attempts, responses & doubts for the active session
  useEffect(() => {
    if (!teacherToken || !selectedSession?.id) {
      setAttempts([]);
      setResponses([]);
      setDoubts([]);
      setDoubtsLoading(false);
      setDoubtsError(null);
      return;
    }

    setDoubtsLoading(true);
    setDoubtsError(null);
    doubtArrivalSeqRef.current = new Map();
    nextArrivalSeqRef.current = 1;

    const unsubAttempts = subscribeSessionAttempts(selectedSession.id, setAttempts, () => {
      // Keep dashboard functional if attempts listener reconnects
    });
    const unsubResp = subscribeSessionResponses(selectedSession.id, setResponses, (err) =>
      setActionBanner({ kind: 'error', text: err.message })
    );
    const unsubDoubts = subscribeSessionDoubts(
      selectedSession.id,
      (list) => {
        const seqMap = doubtArrivalSeqRef.current;
        for (const d of list) {
          if (!seqMap.has(d.id)) {
            seqMap.set(d.id, nextArrivalSeqRef.current++);
          }
        }
        setDoubts(list);
        setDoubtsLoading(false);
        setDoubtsError(null);
      },
      (err) => {
        setDoubtsLoading(false);
        setDoubtsError(err.message || 'Unable to load student doubts in real time.');
      }
    );

    setReportDoc(null);
    setReportError(null);
    setDoubtClustersDoc(null);
    setGroupingError(null);
    getSessionReport(selectedSession.id)
      .then(setReportDoc)
      .catch(() => {
        // Leave report empty if fetch fails
      });
    getDoubtClustersDoc(selectedSession.id)
      .then(setDoubtClustersDoc)
      .catch(() => {
        // Leave semantic clusters empty if fetch fails
      });

    return () => {
      unsubAttempts();
      unsubResp();
      unsubDoubts();
    };
  }, [teacherToken, selectedSession?.id]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  // Load comparison datasets when Recovery Loop tab is active
  useEffect(() => {
    if (!teacherToken || activeTab !== 'recovery') return;
    if (!parentCompId || !followUpCompId) return;

    let active = true;
    Promise.all([
      fetchSessionResponsesOnce(parentCompId),
      fetchSessionResponsesOnce(followUpCompId),
      getComparisonVerdict(parentCompId, followUpCompId),
    ])
      .then(([pResp, fResp, saved]) => {
        if (!active) return;
        setParentCompResponses(pResp);
        setFollowUpCompResponses(fResp);
        setSavedComparison(saved);
      })
      .catch((err) => {
        if (!active) return;
        setComparisonError(err instanceof Error ? err.message : 'Unable to load comparison data.');
      });

    return () => {
      active = false;
    };
  }, [teacherToken, activeTab, parentCompId, followUpCompId]);

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setLoginLoading(true);
    setLoginError(null);
    try {
      const res = await loginTeacher(passcodeInput.trim());
      setTeacherToken(res.token);
      setDemoNotice(res.demoNotice);
      setPasscodeInput('');
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setLoginLoading(false);
    }
  };

  const handleCreateSession = async (values: {
    subject: string;
    topic: string;
    questionCount: number;
    doubtDurationHours: number;
    learningMaterial: string;
  }) => {
    if (!teacherToken || creatingQuiz) return;
    setCreatingQuiz(true);
    setCreateError(null);
    try {
      const generated = await generateQuizApi(teacherToken, {
        subject: values.subject,
        topic: values.topic,
        questionCount: values.questionCount,
        learningMaterial: values.learningMaterial,
        isFollowUp: Boolean(followUpParent),
        previousConcepts: followUpParent
          ? followUpParent.questionSet.map((q) => q.conceptTag)
          : [],
      });

      const created = await createSessionDoc({
        subject: values.subject,
        topic: values.topic,
        learningMaterial: values.learningMaterial,
        doubtDurationHours: values.doubtDurationHours,
        status: 'draft',
        questionSet: generated.publicQuestions,
        encryptedAnswerKey: generated.encryptedAnswerKey,
        parentSessionId: followUpParent?.id ?? null,
        isDemo: false,
      });

      setReviewSession(created);
      setReviewQuestions(generated.publicQuestions);
      setReviewAnswerKeys(generated.answerKeys);
      setReviewDirty(false);
      setSelectedSessionId(created.id);
      setShowCreator(false);
      setFollowUpParent(null);
      setReviewError(null);
      ensureJoinCodeApi(teacherToken, created.id)
        .then(({ joinCode }) => {
          setJoinCodes((prev) => ({ ...prev, [created.id]: joinCode }));
        })
        .catch(() => {
          // Will retry automatically when session is selected/launched
        });
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Could not create session. Please retry.');
    } finally {
      setCreatingQuiz(false);
    }
  };

  const handleOpenDraftReview = async (s: SessionDoc) => {
    if (!teacherToken) return;
    setReviewError(null);
    try {
      const { keys } = await revealAnswerKeysApi(teacherToken, s.encryptedAnswerKey, s.id);
      setReviewSession(s);
      setReviewQuestions(s.questionSet);
      setReviewAnswerKeys(keys);
      setReviewDirty(false);
    } catch (err) {
      setActionBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not decrypt draft answer key.',
      });
    }
  };

  const handleUpdateDraft = (nextQuestions: PublicQuestion[], nextKeys: AnswerKeyEntry[]) => {
    setReviewQuestions(nextQuestions);
    setReviewAnswerKeys(nextKeys);
    setReviewDirty(true);
  };

  const handleRegenerateReview = async () => {
    if (!teacherToken || !reviewSession || regeneratingQuiz) return;
    setRegeneratingQuiz(true);
    setReviewError(null);
    try {
      const generated = await generateQuizApi(teacherToken, {
        subject: reviewSession.subject,
        topic: reviewSession.topic,
        questionCount: reviewQuestions.length || reviewSession.questionCount || 5,
        learningMaterial: reviewSession.learningMaterial,
        isFollowUp: Boolean(reviewSession.parentSessionId),
        forceRegenerate: true,
      });
      await updateSessionDraftQuestions(
        reviewSession.id,
        generated.publicQuestions,
        generated.encryptedAnswerKey,
        false
      );
      setReviewQuestions(generated.publicQuestions);
      setReviewAnswerKeys(generated.answerKeys);
      setReviewDirty(false);
      setReviewSession((prev) =>
        prev
          ? {
              ...prev,
              questionSet: generated.publicQuestions,
              encryptedAnswerKey: generated.encryptedAnswerKey,
              questionCount: generated.publicQuestions.length,
            }
          : prev
      );
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'Regeneration failed. Please retry.');
    } finally {
      setRegeneratingQuiz(false);
    }
  };

  const handleApproveAndLaunch = async () => {
    if (!teacherToken || !reviewSession) return;
    setActivatingSession(true);
    setReviewError(null);
    try {
      let encryptedKeyToSave = reviewSession.encryptedAnswerKey;
      if (reviewDirty) {
        const sealed = await sealAnswerKeysApi(teacherToken, reviewAnswerKeys);
        encryptedKeyToSave = sealed.encryptedAnswerKey;
      }

      await updateSessionDraftQuestions(
        reviewSession.id,
        reviewQuestions,
        encryptedKeyToSave,
        true,
        reviewSession.doubtDurationHours
      );
      let launchedCode = joinCodes[reviewSession.id] || '';
      try {
        const ensured = await ensureJoinCodeApi(teacherToken, reviewSession.id);
        launchedCode = ensured.joinCode;
        setJoinCodes((prev) => ({ ...prev, [reviewSession.id]: ensured.joinCode }));
      } catch {
        // Non-blocking fallback to QR code link
      }

      setSelectedSessionId(reviewSession.id);
      if (reviewSession.parentSessionId) {
        setParentCompId(reviewSession.parentSessionId);
        setFollowUpCompId(reviewSession.id);
      }
      setReviewSession(null);
      setReviewDirty(false);
      setActiveTab('live');
      setShowQrModal(true);
      setActionBanner({
        kind: 'success',
        text: launchedCode
          ? `Session "${reviewSession.topic}" is now live. Share QR code or joining code ${formatCode(launchedCode)}.`
          : `Session "${reviewSession.topic}" is now live. Project the QR code for students to join.`,
      });
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'Could not activate session.');
    } finally {
      setActivatingSession(false);
    }
  };

  const handleToggleStatus = async (status: 'active' | 'completed') => {
    if (!selectedSession) return;
    try {
      await setSessionStatus(selectedSession.id, status);
      setActionBanner({
        kind: 'success',
        text:
          status === 'completed'
            ? 'Session marked completed. You can now launch a follow-up quiz in the Learning Recovery Loop.'
            : 'Session is active and accepting student responses.',
      });
    } catch (err) {
      setActionBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Status update failed.' });
    }
  };

  const handleGroupDoubts = async () => {
    if (!teacherToken || !selectedSession || doubts.length === 0 || groupingDoubts) return;
    // Reuse saved semantic grouping when no new doubts have arrived
    if (
      doubtClustersDoc &&
      doubtClustersDoc.sessionId === selectedSession.id &&
      doubtClustersDoc.totalDoubtsAnalyzed === doubts.length &&
      !groupingError
    ) {
      setActionBanner({
        kind: 'success',
        text: 'Doubt groups are already up to date — reused saved analysis without calling Gemini.',
      });
      return;
    }
    setGroupingDoubts(true);
    setGroupingError(null);
    try {
      const grouped = await groupDoubtsApi(teacherToken, {
        topic: selectedSession.topic,
        doubts: doubts.map((d) => ({
          englishVersion: d.englishVersion,
          language: d.language,
          concept: d.concept || d.topicTag,
        })),
      });
      const saved = await saveDoubtClustersDoc({
        sessionId: selectedSession.id,
        clusters: grouped.clusters,
        suppressedClusterCount: grouped.suppressedClusterCount,
        suppressedDoubtCount: grouped.suppressedDoubtCount,
        totalDoubtsAnalyzed: grouped.totalDoubtsAnalyzed,
        generatedAt: grouped.generatedAt,
        isDemo: selectedSession.isDemo,
      });
      setDoubtClustersDoc(saved);
    } catch (err) {
      setGroupingError(
        err instanceof Error ? err.message : 'Semantic doubt grouping failed. Please retry.'
      );
    } finally {
      setGroupingDoubts(false);
    }
  };

  const handleGenerateReport = async () => {
    if (!teacherToken || !selectedSession || !stats || generatingReport) return;
    // Reuse saved Firestore report when underlying session stats & doubts have not changed
    if (
      reportDoc &&
      reportDoc.sessionId === selectedSession.id &&
      reportDoc.statsSnapshot.participantCount === stats.participantCount &&
      reportDoc.statsSnapshot.averageScore === stats.averageScore &&
      reportDoc.statsSnapshot.totalDoubts === stats.totalDoubts &&
      reportDoc.statsSnapshot.questionCount === stats.questionCount &&
      !reportError
    ) {
      setActionBanner({
        kind: 'success',
        text: 'AI report is already up to date for the current responses and doubts — reused saved report.',
      });
      return;
    }
    setGeneratingReport(true);
    setReportError(null);
    try {
      // Only privacy-approved doubts (clusters >= 3) are sent to Gemini
      const safeDoubts = getSafeDoubtsForReport(stats);
      const { report, generatedAt } = await analyzeSessionApi(teacherToken, {
        topic: selectedSession.topic,
        subject: selectedSession.subject,
        stats: {
          questionCount: stats.questionCount,
          participantCount: stats.participantCount,
          averageScore: stats.averageScore,
          averageScorePercent: stats.averageScorePercent,
          scoreDistribution: stats.scoreDistribution.map((b) => ({
            label: b.label,
            count: b.count,
          })),
          questionStats: stats.questionStats.map((q) => ({
            label: q.label,
            conceptTag: q.conceptTag,
            difficulty: q.difficulty,
            accuracyPercent: q.accuracyPercent,
            correctCount: q.correctCount,
            totalCount: q.totalCount,
          })),
          hardestQuestionLabel: stats.hardestQuestion
            ? `${stats.hardestQuestion.label} (${stats.hardestQuestion.conceptTag})`
            : null,
          totalDoubts: stats.totalDoubts,
          suppressedClustersCount: stats.suppressedClustersCount,
          suppressedDoubtsCount: stats.suppressedDoubtsCount,
        },
        doubts: safeDoubts.map((d) => ({
          englishVersion: d.englishVersion,
          language: d.language,
          topicTag: d.concept || d.topicTag,
          upvoteCount: d.upvoteCount,
        })),
        groupedDoubts: doubtClustersDoc?.clusters.filter((c) => c.doubtCount >= 3) ?? [],
      });

      const saved = await saveSessionReport({
        sessionId: selectedSession.id,
        report,
        statsSnapshot: {
          questionCount: stats.questionCount,
          participantCount: stats.participantCount,
          averageScore: stats.averageScore,
          averageScorePercent: stats.averageScorePercent,
          totalDoubts: stats.totalDoubts,
        },
        generatedAt,
        isDemo: selectedSession.isDemo,
      });

      setReportDoc(saved);
    } catch (err) {
      setReportError(err instanceof Error ? err.message : 'Report generation failed. Please retry.');
    } finally {
      setGeneratingReport(false);
    }
  };

  const handleGenerateComparisonVerdict = async () => {
    if (!teacherToken || !parentCompSession || !parentCompStats || !followUpCompStats || loadingVerdict) return;
    // Reuse saved comparison verdict when both cohorts have unchanged response counts
    if (
      savedComparison &&
      savedComparison.parentSessionId === parentCompId &&
      savedComparison.followUpSessionId === followUpCompId &&
      savedComparison.parentResponseCount === parentCompStats.participantCount &&
      savedComparison.followUpResponseCount === followUpCompStats.participantCount &&
      !comparisonError
    ) {
      setActionBanner({
        kind: 'success',
        text: 'Recovery comparison verdict is already up to date — reused saved analysis.',
      });
      return;
    }
    setLoadingVerdict(true);
    setComparisonError(null);
    try {
      const res = await compareSessionsApi(teacherToken, {
        topic: parentCompSession.topic,
        parentStats: {
          participantCount: parentCompStats.participantCount,
          averageScorePercent: parentCompStats.averageScorePercent,
          questionStats: parentCompStats.questionStats.map((q) => ({
            label: q.label,
            conceptTag: q.conceptTag,
            accuracyPercent: q.accuracyPercent,
          })),
        },
        followUpStats: {
          participantCount: followUpCompStats.participantCount,
          averageScorePercent: followUpCompStats.averageScorePercent,
          questionStats: followUpCompStats.questionStats.map((q) => ({
            label: q.label,
            conceptTag: q.conceptTag,
            accuracyPercent: q.accuracyPercent,
          })),
        },
      });

      const saved = await saveComparisonVerdict({
        parentSessionId: parentCompId,
        followUpSessionId: followUpCompId,
        verdict: res.verdict,
        summary: res.summary,
        parentResponseCount: parentCompStats.participantCount,
        followUpResponseCount: followUpCompStats.participantCount,
        generatedAt: res.generatedAt,
      });
      setSavedComparison(saved);
    } catch (err) {
      setComparisonError(err instanceof Error ? err.message : 'Failed to generate verdict.');
    } finally {
      setLoadingVerdict(false);
    }
  };

  const handleResetDemo = async () => {
    if (!teacherToken) return;
    setResettingDemo(true);
    setConfirmingDemoReset(false);
    try {
      await resetDemoData(teacherToken);
      setSelectedSessionId(DEMO_SESSION_ID);
      setParentCompId(DEMO_SESSION_ID);
      setFollowUpCompId(DEMO_FOLLOWUP_ID);
      setActionBanner({
        kind: 'success',
        text: 'DEMO DATA reset cleanly to 25 Class 1 responses, 20 Class 2 responses, and 30 mixed doubts.',
      });
    } catch (err) {
      setActionBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Demo reset failed.' });
    } finally {
      setResettingDemo(false);
    }
  };

  const handleCopyJoinUrl = async () => {
    if (!joinUrl) return;
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleCopyJoinCode = async () => {
    if (!selectedJoinCode) return;
    try {
      await navigator.clipboard.writeText(selectedJoinCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  // --- Teacher Passcode Gate ---
  if (!teacherToken) {
    return (
      <div className="min-h-screen bg-[#F7F8FC] flex flex-col">
        <header className="w-full max-w-6xl mx-auto px-6 h-16 flex items-center justify-between border-b border-slate-200/80">
          <Link to="/" className="font-display text-lg font-extrabold text-slate-900 whitespace-nowrap">
            ClassPulse AI
          </Link>
          <Link to="/" className="text-sm font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap">
            Back to Home
          </Link>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-8">
            <div className="w-11 h-11 rounded-xl bg-indigo-50 text-[#3152E0] flex items-center justify-center mb-4">
              <Lock className="w-5 h-5" />
            </div>
            <h1 className="font-display text-2xl font-bold text-slate-900 mb-1">
              Teacher Dashboard
            </h1>
            <p className="text-sm text-slate-600 mb-6">
              Enter the teacher passcode to manage sessions, project QR codes, and generate Gemini reports.
            </p>

            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label htmlFor="teacher-passcode" className="block text-sm font-medium text-slate-800 mb-1.5">
                  Passcode
                </label>
                <input
                  id="teacher-passcode"
                  type="password"
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                  placeholder="Enter demo passcode (demo123)"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#3152E0]/30 focus:border-[#3152E0]"
                  autoFocus
                  required
                />
              </div>

              {loginError && (
                <div role="alert" className="bg-rose-50 border border-rose-200 rounded-lg p-3 text-sm text-rose-800 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{loginError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={loginLoading}
                className="w-full py-2.5 rounded-lg bg-[#3152E0] hover:bg-[#2541BA] disabled:opacity-60 text-white text-sm font-semibold pulse-transition"
              >
                {loginLoading ? 'Verifying…' : 'Unlock Dashboard'}
              </button>
            </form>

            <p className="mt-5 pt-4 border-t border-slate-100 text-xs text-slate-500 leading-relaxed">
              Demonstration gate: default demo passcode is <span className="font-mono font-semibold text-slate-700">demo123</span>. This is validated server-side for demo access and is not production-grade authentication.
            </p>
          </div>
        </main>
      </div>
    );
  }

  const activeSessions = sessions.filter((s) => s.status === 'active');
  const completedSessions = sessions.filter((s) => s.status === 'completed');
  const draftSessions = sessions.filter((s) => s.status === 'draft');

  return (
    <div className="min-h-screen bg-[#F7F8FC] flex flex-col">
      {/* 3-Zone Top Bar Contract */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <Link to="/" className="font-display text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            ClassPulse AI
          </Link>

          <nav aria-label="Dashboard sections" className="hidden md:flex items-center gap-6 text-sm font-medium">
            {(
              [
                { id: 'sessions', label: 'Sessions' },
                { id: 'live', label: 'Live Dashboard' },
                { id: 'report', label: 'AI Report' },
                { id: 'recovery', label: 'Recovery Loop' },
              ] as { id: TeacherTab; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setReviewSession(null);
                  setActiveTab(tab.id);
                }}
                className={`py-5 border-b-2 pulse-transition whitespace-nowrap shrink-0 ${
                  activeTab === tab.id && !reviewSession
                    ? 'border-[#3152E0] text-[#3152E0]'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={() => {
                setFollowUpParent(null);
                setCreateError(null);
                setShowCreator(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#3152E0] hover:bg-[#2541BA] text-white text-sm font-medium pulse-transition whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              Start New Session
            </button>
          </div>
        </div>
      </header>

      {/* Mobile tab bar */}
      <div className="md:hidden bg-white border-b border-slate-200 px-4 py-2 flex items-center gap-1 overflow-x-auto">
        {(
          [
            { id: 'sessions', label: 'Sessions' },
            { id: 'live', label: 'Live' },
            { id: 'report', label: 'AI Report' },
            { id: 'recovery', label: 'Recovery' },
          ] as { id: TeacherTab; label: string }[]
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              setReviewSession(null);
              setActiveTab(tab.id);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 ${
              activeTab === tab.id && !reviewSession
                ? 'bg-indigo-50 text-[#3152E0]'
                : 'text-slate-600'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <main className="flex-1 w-full max-w-7xl mx-auto px-6 py-8 space-y-6">
        {actionBanner && (
          <div
            role={actionBanner.kind === 'error' ? 'alert' : 'status'}
            className={`rounded-xl border px-4 py-3 text-sm flex items-center justify-between gap-4 ${
              actionBanner.kind === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-800'
                : 'bg-teal-50 border-teal-200 text-teal-900'
            }`}
          >
            <span>{actionBanner.text}</span>
            <button
              type="button"
              onClick={() => setActionBanner(null)}
              className="text-xs font-semibold underline whitespace-nowrap"
            >
              Dismiss
            </button>
          </div>
        )}

        {sessionsError && (
          <div role="alert" className="bg-rose-50 border border-rose-200 rounded-xl p-4 text-sm text-rose-800 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{sessionsError}</span>
          </div>
        )}

        {/* Question Review View (when reviewing newly generated or draft quiz) */}
        {reviewSession && (
          <QuestionReview
            session={reviewSession}
            questions={reviewQuestions}
            answerKeys={reviewAnswerKeys}
            regenerating={regeneratingQuiz}
            activating={activatingSession}
            error={reviewError}
            onUpdateDraft={handleUpdateDraft}
            onRegenerate={handleRegenerateReview}
            onApproveAndLaunch={handleApproveAndLaunch}
            onBack={() => setReviewSession(null)}
          />
        )}

        {/* TAB 1: Sessions Directory */}
        {!reviewSession && activeTab === 'sessions' && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 className="font-display text-2xl font-bold text-slate-900">
                  Classroom sessions
                </h1>
                <p className="text-sm text-slate-600 mt-0.5">
                  {demoNotice || 'Select any session to inspect live charts, QR code, or launch a follow-up quiz.'}
                </p>
              </div>

              <div className="flex items-center gap-3">
                {confirmingDemoReset ? (
                  <div className="flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5 text-xs text-amber-900">
                    <span>Reset all DEMO DATA?</span>
                    <button
                      type="button"
                      onClick={handleResetDemo}
                      disabled={resettingDemo}
                      className="font-semibold underline text-amber-950 whitespace-nowrap"
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmingDemoReset(false)}
                      className="text-slate-600 hover:text-slate-900 whitespace-nowrap"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmingDemoReset(true)}
                    disabled={resettingDemo}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 pulse-transition whitespace-nowrap"
                  >
                    <RotateCcw className={`w-3.5 h-3.5 ${resettingDemo ? 'animate-spin' : ''}`} />
                    Reset Demo Data
                  </button>
                )}
              </div>
            </div>

            {sessionsLoading && sessions.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center text-sm text-slate-500">
                <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-[#3152E0]" />
                Loading sessions from Firestore…
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* Active */}
                <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                  <h2 className="font-display text-sm font-bold text-slate-900 flex items-center justify-between">
                    <span>Active sessions</span>
                    <span className="font-mono text-xs text-teal-700">{activeSessions.length}</span>
                  </h2>
                  {activeSessions.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4">No active sessions right now.</p>
                  ) : (
                    activeSessions.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          setSelectedSessionId(s.id);
                          setActiveTab('live');
                        }}
                        className="w-full text-left rounded-xl border border-slate-200 hover:border-[#3152E0] p-4 pulse-transition bg-slate-50/40"
                      >
                        <p className="text-xs text-teal-700 font-medium">
                          Active{s.isDemo ? ' · DEMO DATA' : ''}{s.parentSessionId ? ' · Follow-up' : ''}
                        </p>
                        <p className="font-display font-bold text-slate-900 mt-0.5">{s.topic}</p>
                        <p className="text-xs text-slate-500 mt-1">
                          {s.subject} · {formatCoarseTime(s.createdAt)}
                        </p>
                        {joinCodes[s.id] && (
                          <p className="text-xs font-mono font-semibold text-[#3152E0] mt-1.5">
                            Code: {formatCode(joinCodes[s.id])}
                          </p>
                        )}
                      </button>
                    ))
                  )}
                </section>

                {/* Completed */}
                <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                  <h2 className="font-display text-sm font-bold text-slate-900 flex items-center justify-between">
                    <span>Previous sessions</span>
                    <span className="font-mono text-xs text-slate-500">{completedSessions.length}</span>
                  </h2>
                  {completedSessions.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4">No completed sessions yet.</p>
                  ) : (
                    completedSessions.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          setSelectedSessionId(s.id);
                          setActiveTab('live');
                        }}
                        className="w-full text-left rounded-xl border border-slate-200 hover:border-[#3152E0] p-4 pulse-transition"
                      >
                        <p className="text-xs text-slate-500 font-medium">
                          Completed{s.isDemo ? ' · DEMO DATA' : ''}{s.parentSessionId ? ' · Follow-up' : ''}
                        </p>
                        <p className="font-display font-bold text-slate-900 mt-0.5">{s.topic}</p>
                        <p className="text-xs text-slate-500 mt-1">
                          {s.subject} · {formatCoarseTime(s.createdAt)}
                        </p>
                        {joinCodes[s.id] && (
                          <p className="text-xs font-mono font-semibold text-[#3152E0] mt-1.5">
                            Code: {formatCode(joinCodes[s.id])}
                          </p>
                        )}
                      </button>
                    ))
                  )}
                </section>

                {/* Drafts */}
                <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                  <h2 className="font-display text-sm font-bold text-slate-900 flex items-center justify-between">
                    <span>Drafts awaiting review</span>
                    <span className="font-mono text-xs text-amber-700">{draftSessions.length}</span>
                  </h2>
                  {draftSessions.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4">No drafts waiting for review.</p>
                  ) : (
                    draftSessions.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => handleOpenDraftReview(s)}
                        className="w-full text-left rounded-xl border border-slate-200 hover:border-amber-400 p-4 pulse-transition"
                      >
                        <p className="text-xs text-amber-700 font-medium">Draft · Review questions</p>
                        <p className="font-display font-bold text-slate-900 mt-0.5">{s.topic}</p>
                        <p className="text-xs text-slate-500 mt-1">{s.subject}</p>
                      </button>
                    ))
                  )}
                </section>
              </div>
            )}

            <PrivacyGuardPanel stats={stats} />
          </div>
        )}

        {/* TAB 2: Live Teacher Dashboard */}
        {!reviewSession && activeTab === 'live' && selectedSession && stats && (
          <div className="space-y-6">
            {/* Session Header & Switcher */}
            <div className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
              <div className="space-y-2 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <label htmlFor="session-switcher" className="sr-only">
                    Select classroom session
                  </label>
                  <select
                    id="session-switcher"
                    value={selectedSession.id}
                    onChange={(e) => setSelectedSessionId(e.target.value)}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#3152E0]/30"
                  >
                    {sessions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.topic} ({s.status}){s.isDemo ? ' — DEMO' : ''}
                      </option>
                    ))}
                  </select>
                  <span aria-hidden="true">·</span>
                  <span>{selectedSession.subject}</span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={`font-semibold ${
                      selectedSession.status === 'active'
                        ? 'text-teal-700'
                        : selectedSession.status === 'draft'
                          ? 'text-amber-700'
                          : 'text-slate-600'
                    }`}
                  >
                    {selectedSession.status === 'active'
                      ? 'Live'
                      : selectedSession.status === 'draft'
                        ? 'Draft'
                        : 'Completed'}
                  </span>
                  {selectedSession.isDemo && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-amber-700">DEMO DATA</span>
                    </>
                  )}
                </div>

                <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-slate-900">
                  {selectedSession.topic}
                </h1>

                <p className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                  <Clock className="w-3.5 h-3.5 text-[#3152E0] shrink-0" />
                  <span>
                    {formatDoubtCountdown(selectedSession.doubtDeadline, nowMs)}
                    {isDoubtPortalOpen(selectedSession.doubtDeadline, nowMs) ? '' : ' (Closed)'}
                  </span>
                </p>

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  {selectedSession.status === 'draft' && (
                    <button
                      type="button"
                      onClick={() => handleOpenDraftReview(selectedSession)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#3152E0] text-white text-xs font-semibold whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5" />
                      Review &amp; Go Live
                    </button>
                  )}
                  {selectedSession.status === 'active' && (
                    <button
                      type="button"
                      onClick={() => handleToggleStatus('completed')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Complete Session
                    </button>
                  )}
                  {selectedSession.status === 'completed' && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setFollowUpParent(selectedSession);
                          setCreateError(null);
                          setShowCreator(true);
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#3152E0] hover:bg-[#2541BA] text-white text-xs font-semibold whitespace-nowrap"
                      >
                        <GitCompareArrows className="w-3.5 h-3.5" />
                        Start Follow-up Quiz
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleStatus('active')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium whitespace-nowrap"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Reopen Live
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveTab('report')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-[#3152E0] text-xs font-semibold whitespace-nowrap"
                  >
                    Generate AI Report
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowQrModal(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium whitespace-nowrap"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                    Project QR
                  </button>
                </div>
              </div>

              {/* Compact inline QR join panel */}
              <div className="flex items-center gap-4 border-t lg:border-t-0 lg:border-l border-slate-100 pt-4 lg:pt-0 lg:pl-6 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowQrModal(true)}
                  aria-label="Open full-screen QR code"
                  className="p-2 bg-white border border-slate-200 rounded-xl hover:border-[#3152E0] pulse-transition"
                >
                  <QRCodeSVG value={joinUrl} size={84} level="M" />
                </button>
                <div className="space-y-1.5 max-w-[260px]">
                  <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                    <QrCode className="w-3.5 h-3.5 text-[#3152E0]" />
                    Join code &amp; link
                  </p>
                  {selectedJoinCode ? (
                    <div className="flex items-center gap-2">
                      <span
                        data-testid="teacher-join-code"
                        className="font-mono text-lg font-extrabold tracking-[0.14em] text-[#3152E0] tabular-nums"
                      >
                        {formatCode(selectedJoinCode)}
                      </span>
                      <button
                        type="button"
                        onClick={handleCopyJoinCode}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-[11px] font-semibold text-[#3152E0] pulse-transition whitespace-nowrap"
                      >
                        {copiedCode ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        {copiedCode ? 'Copied' : 'Copy code'}
                      </button>
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-400">Generating 6-digit code…</p>
                  )}
                  <p
                    title={joinUrl}
                    className="font-mono text-[11px] text-slate-500 truncate"
                  >
                    /s/{selectedSession.id}
                  </p>
                  {joinInfo.isPreviewOnly && (
                    <p className="text-[11px] text-amber-800 leading-snug">
                      Preview URL — publish and open the live link before projecting to phones.
                    </p>
                  )}
                  <div className="flex items-center gap-3 pt-0.5">
                    <button
                      type="button"
                      onClick={handleCopyJoinUrl}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#3152E0] hover:underline whitespace-nowrap"
                    >
                      {copiedUrl ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedUrl ? 'Copied' : 'Copy link'}
                    </button>
                    <a
                      href={`/s/${selectedSession.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                    >
                      <ExternalLink className="w-3 h-3" />
                      Open
                    </a>
                  </div>
                </div>
              </div>
            </div>

            {/* 4-Column Calculated KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white border border-slate-200 rounded-2xl p-5">
                <p className="text-xs text-slate-500 mb-1">Quiz participants</p>
                <p className="font-mono tabular-nums text-3xl font-bold text-slate-900">
                  {participation.totalJoined}
                </p>
                <p className="text-xs text-slate-500 mt-1 tabular-nums">
                  {participation.completedCount} completed · {participation.inProgressCount} in progress
                  {participation.activeNowCount > 0 ? ` · ${participation.activeNowCount} active` : ''}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-2xl p-5">
                <p className="text-xs text-slate-500 mb-1">Average quiz score</p>
                <p className="font-mono tabular-nums text-3xl font-bold text-slate-900">
                  {stats.averageScore.toFixed(1)}
                  <span className="text-lg text-slate-400 font-normal">/{stats.questionCount}</span>
                </p>
                <p className="text-xs text-teal-700 font-medium mt-1 tabular-nums">
                  {stats.averageScorePercent}% class average
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-2xl p-5">
                <p className="text-xs text-slate-500 mb-1">Most difficult question</p>
                <p className="font-mono tabular-nums text-3xl font-bold text-rose-600">
                  {stats.hardestQuestion ? stats.hardestQuestion.label : '—'}
                </p>
                <p className="text-xs text-slate-500 mt-1 truncate">
                  {stats.hardestQuestion
                    ? `${stats.hardestQuestion.conceptTag} (${stats.hardestQuestion.accuracyPercent}%)`
                    : 'Waiting for answers'}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-2xl p-5">
                <p className="text-xs text-slate-500 mb-1">Submitted doubts</p>
                <p className="font-mono tabular-nums text-3xl font-bold text-slate-900">
                  {stats.totalDoubts}
                </p>
                <p className="text-xs text-slate-500 mt-1 tabular-nums">
                  {stats.allClusters.length} topic{stats.allClusters.length === 1 ? '' : 's'} · {stats.redactedDoubtCount} redacted
                </p>
              </div>
            </div>

            {/* Recharts Visualizations */}
            <QuizCharts stats={stats} />

            {/* Visible Privacy Guard Panel */}
            <PrivacyGuardPanel stats={stats} />

            {/* Real-time individual student doubts (EVERY doubt visible immediately, newest first) */}
            <section
              aria-label="Live submitted doubts"
              className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-indigo-50 text-[#3152E0] flex items-center justify-center shrink-0">
                    <MessageSquare className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="font-display text-lg font-bold text-slate-900">
                      Live submitted doubts
                    </h2>
                    <p className="text-xs text-slate-500">
                      Every anonymous doubt appears here immediately (newest first). Groups under 3 stay hidden from other students.
                    </p>
                  </div>
                </div>
                <span className="font-mono tabular-nums text-xs font-semibold text-[#3152E0] bg-indigo-50 border border-indigo-100 rounded-lg px-2.5 py-1 whitespace-nowrap">
                  {doubts.length} {doubts.length === 1 ? 'doubt' : 'doubts'}
                </span>
              </div>

              {doubtsError && (
                <div
                  role="alert"
                  className="bg-rose-50 border border-rose-200 rounded-xl p-3 text-xs text-rose-800 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{doubtsError}</span>
                </div>
              )}

              {doubtsLoading ? (
                <div className="py-8 flex items-center justify-center gap-2 text-sm text-slate-500">
                  <RefreshCw className="w-4 h-4 animate-spin text-[#3152E0]" />
                  Loading live doubts…
                </div>
              ) : sortedTeacherDoubts.length === 0 ? (
                <p className="text-sm text-slate-500 py-6 text-center">
                  No doubts submitted for this session yet. New questions will appear here automatically.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100 border-t border-slate-100">
                  {sortedTeacherDoubts.map((d) => {
                    const topic = d.concept || d.topicTag || 'General';
                    const cluster = topicClusterById.get(d.clusterId);
                    const similarCount = cluster?.count ?? 1;
                    const isTeacherOnly = similarCount < 3;
                    const showTranslation =
                      d.englishVersion.trim().toLowerCase() !== d.cleanedDoubt.trim().toLowerCase();
                    const topicKey = topic.trim().toLowerCase();
                    const aiMatch =
                      aiInsightByTopic.get(topicKey) ||
                      Array.from(aiInsightByTopic.entries()).find(
                        ([key]) => key.includes(topicKey) || topicKey.includes(key)
                      )?.[1];

                    return (
                      <li key={d.id} className="py-4 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-slate-800">{topic}</span>
                            <span aria-hidden="true">·</span>
                            <span>{d.language || 'English'}</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatCoarseTime(d.createdAt)}</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono tabular-nums text-[11px] font-medium text-slate-600 bg-slate-100 rounded-md px-2 py-0.5 whitespace-nowrap">
                              {similarCount} similar
                            </span>
                            {isTeacherOnly && (
                              <span className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2 py-0.5 whitespace-nowrap">
                                Teacher only
                              </span>
                            )}
                          </div>
                        </div>

                        <p className="text-sm font-medium text-slate-900 leading-relaxed">
                          {d.cleanedDoubt}
                        </p>
                        {showTranslation && (
                          <p className="text-xs text-slate-600 leading-relaxed">
                            English: {d.englishVersion}
                          </p>
                        )}
                        {d.unsure && (
                          <p className="text-[11px] text-amber-800">
                            Flagged as slightly ambiguous during automated cleanup.
                          </p>
                        )}
                        {aiMatch && (
                          <div className="rounded-lg bg-indigo-50/50 border border-indigo-100 px-3 py-2 text-xs text-slate-700 leading-relaxed space-y-0.5">
                            <p>
                              <strong className="font-semibold text-[#3152E0]">AI insight: </strong>
                              {aiMatch.misconception}
                            </p>
                            {aiMatch.confusionReason && (
                              <p className="text-slate-600">{aiMatch.confusionReason}</p>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {/* Semantic Gemini Doubt Clusters + Topic Groups (all groups >= 1 visible to teacher) */}
            <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    Grouped doubt themes
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    All grouped topics are shown to the teacher, including single submissions. Only groups with 3+ similar doubts appear on the student feed.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="inline-flex items-center gap-1.5 text-xs text-teal-700 font-medium">
                    <ShieldCheck className="w-4 h-4" />
                    Peer feed threshold: ≥ 3
                  </span>
                  <button
                    type="button"
                    onClick={handleGroupDoubts}
                    disabled={groupingDoubts || doubts.length === 0}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#3152E0] hover:bg-[#2541BA] disabled:opacity-50 text-white text-xs font-semibold pulse-transition whitespace-nowrap"
                  >
                    {groupingDoubts ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        Grouping…
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5" />
                        {doubtClustersDoc ? 'Re-group with Gemini' : 'Group Doubts with Gemini'}
                      </>
                    )}
                  </button>
                </div>
              </div>

              {groupingError && (
                <div role="alert" className="bg-rose-50 border border-rose-200 rounded-xl p-3 text-xs text-rose-800 flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    {groupingError}
                  </span>
                  <button type="button" onClick={handleGroupDoubts} className="underline font-semibold whitespace-nowrap">
                    Retry
                  </button>
                </div>
              )}

              {doubtClustersDoc && doubtClustersDoc.clusters.length > 0 && (
                <div className="space-y-3 pb-4 border-b border-slate-100">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs text-slate-600">
                    <span className="font-semibold text-[#3152E0]">
                      Gemini semantic clusters ({doubtClustersDoc.totalDoubtsAnalyzed} doubt submissions analyzed)
                    </span>
                    <span className="font-mono tabular-nums text-slate-500">
                      Updated {formatCoarseTime(doubtClustersDoc.generatedAt)}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {doubtClustersDoc.clusters.map((c, idx) => (
                      <article
                        key={`${c.topic}-${idx}`}
                        className="border border-indigo-100 bg-indigo-50/30 rounded-xl p-4 space-y-2.5"
                      >
                        <div className="flex items-baseline justify-between gap-2">
                          <h3 className="font-display text-sm font-bold text-slate-900">
                            {c.topic}
                          </h3>
                          <span className="font-mono tabular-nums text-xs font-semibold text-[#3152E0] whitespace-nowrap">
                            {c.doubtCount} {c.doubtCount === 1 ? 'submission' : 'submissions'}
                            {c.doubtCount < 3 ? ' · Teacher only' : ''}
                          </span>
                        </div>
                        <p className="text-xs text-slate-800 leading-relaxed">
                          <strong className="font-semibold">Misconception: </strong>
                          {c.misconception}
                        </p>
                        <p className="text-xs text-slate-600 leading-relaxed">
                          <strong className="font-semibold text-slate-700">Why it’s confusing: </strong>
                          {c.confusionReason}
                        </p>
                        {c.representativeDoubts.length > 0 && (
                          <div className="pt-2 border-t border-indigo-100 space-y-1">
                            {c.representativeDoubts.slice(0, 2).map((rep, rIdx) => (
                              <p key={rIdx} className="text-xs text-slate-600 italic">
                                “{rep}”
                              </p>
                            ))}
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                  {doubtClustersDoc.suppressedClusterCount > 0 && (
                    <p className="text-xs text-slate-500">
                      {doubtClustersDoc.suppressedClusterCount} small semantic cluster{doubtClustersDoc.suppressedClusterCount === 1 ? '' : 's'} ({doubtClustersDoc.suppressedDoubtCount} doubt submission{doubtClustersDoc.suppressedDoubtCount === 1 ? '' : 's'}) marked teacher-only (hidden from student peer feed).
                    </p>
                  )}
                </div>
              )}

              {stats.allClusters.length === 0 ? (
                <p className="text-sm text-slate-500 py-6 text-center">
                  No doubt topics yet. They will appear automatically once a student submits a doubt.
                </p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {stats.allClusters.map((cluster) => (
                    <article
                      key={cluster.clusterId}
                      className="border border-slate-200 rounded-xl p-4 space-y-3"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <h3 className="font-display text-sm font-bold text-slate-900">
                          {cluster.topicTag}
                        </h3>
                        <span className="font-mono tabular-nums text-xs text-slate-500 whitespace-nowrap">
                          {cluster.count} {cluster.count === 1 ? 'submission' : 'submissions'} · {cluster.totalUpvotes} {cluster.totalUpvotes === 1 ? 'upvote' : 'upvotes'}
                          {cluster.count < 3 ? ' · Teacher only' : ''}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500">
                        Languages: {cluster.languages.join(', ')}
                      </p>
                      <ul className="space-y-2 border-t border-slate-100 pt-2.5">
                        {cluster.sampleDoubts.slice(0, 3).map((d) => (
                          <li key={d.id} className="text-xs text-slate-700 leading-relaxed">
                            <p className="font-medium text-slate-900">{d.cleanedDoubt}</p>
                            {d.englishVersion.toLowerCase() !== d.cleanedDoubt.toLowerCase() && (
                              <p className="text-slate-500 mt-0.5">EN: {d.englishVersion}</p>
                            )}
                          </li>
                        ))}
                      </ul>
                    </article>
                  ))}
                </div>
              )}

              {stats.suppressedClustersCount > 0 && (
                <p className="text-xs text-slate-500 pt-2 border-t border-slate-100">
                  {stats.suppressedClustersCount} small topic group{stats.suppressedClustersCount === 1 ? '' : 's'} ({stats.suppressedDoubtsCount} doubt submission{stats.suppressedDoubtsCount === 1 ? '' : 's'}) shown only to the teacher and hidden from other students&apos; feeds.
                </p>
              )}
            </section>
          </div>
        )}

        {/* TAB 3: AI Report */}
        {!reviewSession && activeTab === 'report' && selectedSession && (
          <AiReportView
            reportDoc={reportDoc}
            loading={generatingReport}
            error={reportError}
            onGenerate={handleGenerateReport}
            disabled={!stats || (stats.participantCount === 0 && stats.totalDoubts === 0)}
          />
        )}

        {/* TAB 4: Learning Recovery Loop */}
        {!reviewSession && activeTab === 'recovery' && (
          <div className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 className="font-display text-2xl font-bold text-slate-900">
                  Learning Recovery Loop
                </h1>
                <p className="text-sm text-slate-600 mt-0.5">
                  Compare an initial lecture session against a follow-up revision quiz.
                </p>
              </div>

              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label htmlFor="parent-select" className="block text-xs font-medium text-slate-500 mb-1">
                    Class 1 (Original)
                  </label>
                  <select
                    id="parent-select"
                    value={parentCompId}
                    onChange={(e) => setParentCompId(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    {sessions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.topic} ({s.id === DEMO_SESSION_ID ? 'DEMO Class 1' : s.id.slice(0, 8)})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="followup-select" className="block text-xs font-medium text-slate-500 mb-1">
                    Class 2 (Follow-up)
                  </label>
                  <select
                    id="followup-select"
                    value={followUpCompId}
                    onChange={(e) => setFollowUpCompId(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    {sessions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.topic} ({s.id === DEMO_FOLLOWUP_ID ? 'DEMO Follow-up' : s.id.slice(0, 8)})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {parentCompSession && followUpCompSession && parentCompStats && followUpCompStats ? (
              <RecoveryComparison
                parentSession={parentCompSession}
                followUpSession={followUpCompSession}
                parentStats={parentCompStats}
                followUpStats={followUpCompStats}
                points={comparisonPoints}
                savedComparison={savedComparison}
                loadingVerdict={loadingVerdict}
                error={comparisonError}
                onGenerateVerdict={handleGenerateComparisonVerdict}
              />
            ) : (
              <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
                Select two sessions above or click “Start Follow-up Quiz” from a completed session.
              </div>
            )}
          </div>
        )}
      </main>

      <footer className="w-full max-w-7xl mx-auto px-6 py-6 border-t border-slate-200/80 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-4">
        <span>Class statistics calculated by ClassPulse AI. Learning insights powered by Google Gemini.</span>
        <span>Demo gate active · Teacher dashboard</span>
      </footer>

      {showCreator && (
        <SessionCreator
          title={followUpParent ? `Start follow-up quiz: ${followUpParent.topic}` : 'Create new session'}
          subtitle={
            followUpParent
              ? 'Creates a linked follow-up session with fresh diagnostic questions covering the same concepts.'
              : 'Choose question count and doubt portal duration, then review and edit generated questions before going live.'
          }
          initialSubject={followUpParent?.subject || ''}
          initialTopic={followUpParent?.topic || ''}
          initialMaterial={followUpParent?.learningMaterial || ''}
          initialQuestionCount={followUpParent?.questionCount || 5}
          isFollowUp={Boolean(followUpParent)}
          loading={creatingQuiz}
          error={createError}
          onCancel={() => {
            setShowCreator(false);
            setFollowUpParent(null);
            setCreateError(null);
          }}
          onSubmit={handleCreateSession}
        />
      )}

      {showQrModal && selectedSession && (
        <QrProjectionModal
          session={selectedSession}
          joinUrl={joinUrl}
          joinCode={selectedJoinCode}
          isPreviewUrl={joinInfo.isPreviewOnly}
          onClose={() => setShowQrModal(false)}
        />
      )}
    </div>
  );
}
