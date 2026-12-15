import React, { useState } from 'react';
import { Download, WifiOff, X, CheckCircle2, AlertCircle } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall.ts';
import { tr, type Lang } from '../i18n/translations.ts';
import { getOfflineSyncSummary, type OfflineSyncSummary } from '../lib/offlineStore.ts';

export const SyncStatusIndicator: React.FC<{ userId: number; lang: Lang }> = ({ userId, lang }) => {
  const [summary, setSummary] = useState<OfflineSyncSummary>({
    pending: 0,
    syncing: 0,
    synced: 0,
    failed: 0,
  });

  React.useEffect(() => {
    let active = true;
    const refresh = () => {
      void getOfflineSyncSummary(userId).then((next) => {
        if (active) setSummary(next);
      }).catch((error: unknown) => {
        console.warn('[offline] Could not read sync status:', error);
      });
    };
    refresh();
    window.addEventListener('my-nursery-outbox-changed', refresh);
    const interval = window.setInterval(refresh, 5000);
    return () => {
      active = false;
      window.removeEventListener('my-nursery-outbox-changed', refresh);
      window.clearInterval(interval);
    };
  }, [userId]);

  const total = summary.pending + summary.syncing + summary.synced + summary.failed;
  if (!total) return null;
  const label = summary.syncing
    ? (lang === 'mr' ? 'सिंक सुरू' : 'Syncing')
    : summary.failed
      ? (lang === 'mr' ? 'सिंक अयशस्वी' : 'Failed')
      : summary.pending
        ? (lang === 'mr' ? 'प्रलंबित' : 'Pending')
        : (lang === 'mr' ? 'सिंक पूर्ण' : 'Synced');

  return (
    <span
      className={`inline-flex max-w-[74px] sm:max-w-none items-center truncate rounded-lg border px-1.5 sm:px-2 py-1.5 text-[9px] sm:text-[10px] font-medium ${
        summary.failed
          ? 'border-red-200 bg-red-50 text-red-700'
          : summary.pending || summary.syncing
            ? 'border-amber-200 bg-amber-50 text-amber-800'
            : 'border-green-200 bg-green-50 text-green-800'
      }`}
      title={`Pending ${summary.pending} · Syncing ${summary.syncing} · Synced ${summary.synced} · Failed ${summary.failed}`}
      aria-live="polite"
    >
      {label} {summary.syncing || summary.pending || summary.failed || summary.synced}
    </span>
  );
};

export const PWAInstallButton: React.FC<{ lang: Lang; compact?: boolean }> = ({ lang, compact }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex items-center justify-center gap-2 rounded-lg bg-green-700 px-3 py-2 text-xs font-semibold text-white hover:bg-green-800 transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
      >
        <Download className="w-4 h-4" />
        <span>{tr('installApp', lang)}</span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
        title={tr('installApp', lang)}
      >
        <Download className="w-3.5 h-3.5 text-green-700" />
        {!compact && <span>{tr('installApp', lang)}</span>}
      </button>
      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-sm rounded-xl bg-white border border-slate-200 p-5 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {lang === 'mr' ? 'अॅप मोबाईलवर इन्स्टॉल करा' : 'Install My Nursery App'}
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-2 text-slate-500 hover:text-slate-800 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              {isIOS
                ? lang === 'mr'
                  ? '१. Safari मधील Share बटण दाबा.\n२. खाली स्क्रोल करून "Add to Home Screen" निवडा.'
                  : '1. Tap the Share button in Safari.\n2. Scroll down and tap "Add to Home Screen".'
                : lang === 'mr'
                  ? 'Android Chrome मध्ये वरच्या उजव्या कोपऱ्यातील मेनू (⋮) उघडा आणि "Install app" किंवा "Add to Home screen" निवडा.'
                  : 'In Chrome on Android or Desktop, open the browser menu (⋮) and choose "Install app" or "Add to Home screen".'}
            </p>
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-4 w-full rounded-lg bg-green-700 py-2.5 text-sm font-medium text-white hover:bg-green-800"
            >
              {tr('close', lang)}
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineBanner: React.FC<{ lang: Lang }> = ({ lang }) => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;
  return (
    <div className="no-print bg-amber-600 text-white px-4 py-2 text-xs font-medium flex items-center justify-center gap-2">
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>{tr('offlineMsg', lang)}</span>
    </div>
  );
};

export interface ToastMessage {
  id: number;
  type: 'success' | 'error';
  text: string;
}

export const ToastContainer: React.FC<{ toasts: ToastMessage[]; onDismiss: (id: number) => void }> = ({
  toasts,
  onDismiss,
}) => {
  if (toasts.length === 0) return null;
  return (
    <div className="no-print fixed bottom-20 md:bottom-5 right-4 z-50 flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)]">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm shadow-lg ${
            t.type === 'success'
              ? 'bg-white border-green-200 text-slate-900'
              : 'bg-white border-red-200 text-slate-900'
          }`}
        >
          {t.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-green-700 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          )}
          <span className="flex-1 leading-snug">{t.text}</span>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            className="text-slate-400 hover:text-slate-700 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
};

export const ConfirmDialog: React.FC<{
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({ open, title, message, confirmLabel, cancelLabel, destructive, onConfirm, onCancel }) => {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="w-full max-w-md rounded-xl bg-white border border-slate-200 p-5 shadow-xl">
        <h3 className="text-base font-semibold text-slate-900">{title}</h3>
        <p className="mt-2 text-sm text-slate-600 leading-relaxed">{message}</p>
        <div className="mt-5 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 min-h-[42px]"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`rounded-lg px-4 py-2 text-sm font-semibold text-white min-h-[42px] ${
              destructive ? 'bg-red-600 hover:bg-red-700' : 'bg-green-700 hover:bg-green-800'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
