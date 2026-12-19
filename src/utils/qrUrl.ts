/**
 * Pure URL helpers for generating safe, shareable student QR join links.
 */

const INTERNAL_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\.0\.0\.1$/,
  /^0\.0\.0\.0$/,
  /^\[?::1\]?$/,
  /\.local$/i,
  /^ais-dev-/i,
  /^ais-pre-/i,
];

export function normalizeOrigin(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function isInternalOrPreviewOrigin(rawOrigin?: string | null): boolean {
  const origin = normalizeOrigin(rawOrigin);
  if (!origin) return true;
  try {
    const { hostname } = new URL(origin);
    return INTERNAL_HOST_PATTERNS.some((re) => re.test(hostname));
  } catch {
    return true;
  }
}

export function isValidPublicAppUrl(rawUrl?: string | null): boolean {
  const origin = normalizeOrigin(rawUrl);
  if (!origin) return false;
  if (!origin.startsWith('https://')) return false;
  return !isInternalOrPreviewOrigin(origin);
}

/**
 * Resolves the absolute student QR URL for a session.
 * Prefers a verified public HTTPS origin (from server config or current browser origin).
 * If only a localhost / AI Studio preview origin is available, flags isPreviewOnly=true
 * so the teacher dashboard can warn before projecting the QR code to students' phones.
 */
export function resolveStudentJoinUrl(
  sessionId: string,
  currentOrigin: string,
  configuredPublicUrl?: string | null
): { url: string; origin: string; isPreviewOnly: boolean } {
  const cleanSessionId = encodeURIComponent(sessionId.trim());
  const configuredOrigin = isValidPublicAppUrl(configuredPublicUrl)
    ? normalizeOrigin(configuredPublicUrl)!
    : null;
  const browserOrigin = normalizeOrigin(currentOrigin) || '';

  // When already visiting a real public HTTPS deployment, always match it.
  // Otherwise prefer the server-configured public deployment URL.
  const chosenOrigin =
    browserOrigin && !isInternalOrPreviewOrigin(browserOrigin) && browserOrigin.startsWith('https://')
      ? browserOrigin
      : configuredOrigin || browserOrigin;

  const isPreviewOnly = isInternalOrPreviewOrigin(chosenOrigin);
  return {
    url: chosenOrigin ? `${chosenOrigin}/s/${cleanSessionId}` : `/s/${cleanSessionId}`,
    origin: chosenOrigin,
    isPreviewOnly,
  };
}
