import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Check, Copy, ExternalLink, X } from 'lucide-react';
import type { SessionDoc } from '../types/classpulse';

interface QrProjectionModalProps {
  session: SessionDoc;
  joinUrl: string;
  joinCode?: string | null;
  isPreviewUrl?: boolean;
  onClose: () => void;
}

export function QrProjectionModal({
  session,
  joinUrl,
  joinCode,
  isPreviewUrl = false,
  onClose,
}: QrProjectionModalProps) {
  const [copied, setCopied] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const formattedCode = joinCode && /^\d{6}$/.test(joinCode)
    ? `${joinCode.slice(0, 3)} ${joinCode.slice(3)}`
    : joinCode;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API fallback not needed beyond inline display
    }
  };

  const handleCopyCode = async () => {
    if (!joinCode) return;
    try {
      await navigator.clipboard.writeText(joinCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Scan to join classroom session"
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-3xl max-w-lg w-full p-8 text-center relative border border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close QR projection"
          className="absolute top-5 right-5 w-10 h-10 rounded-xl hover:bg-slate-100 flex items-center justify-center text-slate-500 hover:text-slate-900 pulse-transition"
        >
          <X className="w-5 h-5" />
        </button>

        <p className="text-xs font-semibold text-[#3152E0] mb-1">
          {session.subject}
        </p>
        <h2 className="font-display text-2xl font-bold text-slate-900 mb-6">
          {session.topic}
        </h2>

        <div className="inline-flex items-center justify-center p-5 bg-white border border-slate-200 rounded-2xl mb-5">
          <QRCodeSVG value={joinUrl} size={220} level="M" />
        </div>

        {formattedCode && (
          <div className="bg-indigo-50/70 border border-indigo-200 rounded-2xl px-5 py-4 mb-5 flex flex-col items-center gap-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#3152E0]">
              Or join with 6-digit code
            </p>
            <div className="flex items-center gap-3">
              <span
                data-testid="modal-join-code"
                className="font-mono text-4xl font-extrabold tracking-[0.18em] text-slate-900 tabular-nums"
              >
                {formattedCode}
              </span>
              <button
                type="button"
                onClick={handleCopyCode}
                aria-label="Copy 6-digit joining code"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-indigo-200 hover:bg-indigo-100 text-[#3152E0] text-xs font-semibold pulse-transition whitespace-nowrap"
              >
                {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedCode ? 'Copied' : 'Copy code'}
              </button>
            </div>
          </div>
        )}

        <p className="text-sm text-slate-600 mb-3">
          Scan with your phone camera or enter the code on the home page — no login required.
        </p>

        <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 font-mono text-xs text-slate-700 break-all mb-4">
          {joinUrl}
        </div>

        {isPreviewUrl && (
          <p className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 text-xs text-amber-900 mb-5">
            This is a preview/local URL that other phones may not reach. Publish the app and open the teacher dashboard from your public URL before projecting this QR code.
          </p>
        )}

        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#3152E0] hover:bg-[#2541BA] text-white text-sm font-medium pulse-transition whitespace-nowrap"
          >
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            {copied ? 'Link copied' : 'Copy join link'}
          </button>
          <a
            href={`/s/${session.id}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-sm font-medium pulse-transition whitespace-nowrap"
          >
            <ExternalLink className="w-4 h-4" />
            Open student view
          </a>
        </div>
      </div>
    </div>
  );
}
