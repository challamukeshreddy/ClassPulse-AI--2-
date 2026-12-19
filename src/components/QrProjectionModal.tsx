import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Check, Copy, ExternalLink, X } from 'lucide-react';
import type { SessionDoc } from '../types/classpulse';

interface QrProjectionModalProps {
  session: SessionDoc;
  joinUrl: string;
  onClose: () => void;
}

export function QrProjectionModal({ session, joinUrl, onClose }: QrProjectionModalProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API fallback not needed beyond inline display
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

        <div className="inline-flex items-center justify-center p-5 bg-white border border-slate-200 rounded-2xl mb-6">
          <QRCodeSVG value={joinUrl} size={240} level="M" />
        </div>

        <p className="text-sm text-slate-600 mb-3">
          Scan with your phone camera to join anonymously — no login required.
        </p>

        <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 font-mono text-xs text-slate-700 break-all mb-5">
          {joinUrl}
        </div>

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
