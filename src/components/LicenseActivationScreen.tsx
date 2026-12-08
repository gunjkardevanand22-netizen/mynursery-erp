import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  FileKey2,
  Globe,
  KeyRound,
  ShieldAlert,
  Sprout,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { Lang } from '../i18n/translations.ts';

export interface LicenseStatusResponse {
  valid: boolean;
  required: boolean;
  publicKeyConfigured: boolean;
  statusCode: string;
  message: string;
  installationId: string;
  customerId: string;
  appVersion: string;
  desktopMode: boolean;
  daysRemaining: number | null;
  clockWarning: boolean;
  activatedAt: string | null;
  licenseKeyPreview: string | null;
  license: {
    schema: string;
    licenseId: string;
    customerCode: string;
    customerName: string;
    nurseryName: string;
    edition: string;
    status: string;
    issuedAt: string;
    activationDate: string;
    expiryDate: string;
    maxDevices: number;
    installationIds: string[];
    minAppVersion: string;
    maxAppVersion: string;
  } | null;
}

interface DesktopBridge {
  isDesktop?: boolean;
  getAppInfo?: () => Promise<{
    version: string;
    customerId: string;
    dataDir: string;
    platform: string;
    arch: string;
    isPackaged: boolean;
  }>;
  openLicenseFileDialog?: () => Promise<{
    canceled: boolean;
    filename: string | null;
    content: string | null;
  }>;
  openDataFolder?: () => Promise<boolean>;
  restartApp?: () => Promise<void>;
}

export function getDesktopBridge(): DesktopBridge | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as unknown as { anmDesktop?: DesktopBridge }).anmDesktop;
  return candidate && typeof candidate === 'object' ? candidate : null;
}

interface LicenseActivationScreenProps {
  status: LicenseStatusResponse;
  lang: Lang;
  onChangeLang: (lang: Lang) => void;
  onActivated: (nextStatus: LicenseStatusResponse) => void;
}

export const LicenseActivationScreen: React.FC<LicenseActivationScreenProps> = ({
  status,
  lang,
  onChangeLang,
  onActivated,
}) => {
  const [customerName, setCustomerName] = useState(status.license?.customerName || '');
  const [nurseryName, setNurseryName] = useState(status.license?.nurseryName || '');
  const [licenseKey, setLicenseKey] = useState('');
  const [loadedFileName, setLoadedFileName] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const isMr = lang === 'mr';
  const bridge = getDesktopBridge();

  const copyInstallationId = async () => {
    try {
      await navigator.clipboard.writeText(status.installationId);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored in restricted contexts
    }
  };

  const handleBrowserFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    if (file.size > 128 * 1024) {
      setError(isMr ? 'परवाना फाइल खूप मोठी आहे (कमाल 128 KB).' : 'License file is too large (max 128 KB).');
      return;
    }
    const content = await file.text();
    setLicenseKey(content.trim());
    setLoadedFileName(file.name);
    e.target.value = '';
  };

  const handleChooseFile = async () => {
    setError(null);
    if (bridge?.openLicenseFileDialog) {
      try {
        const res = await bridge.openLicenseFileDialog();
        if (!res.canceled && res.content) {
          setLicenseKey(res.content.trim());
          setLoadedFileName(res.filename || 'license.anmlic');
        }
        return;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to open license file.');
        return;
      }
    }
    fileInputRef.current?.click();
  };

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = licenseKey.trim();
    if (!trimmed) {
      setError(
        isMr
          ? 'कृपया परवाना की पेस्ट करा किंवा .anmlic फाइल निवडा.'
          : 'Please paste your signed license key or load a .anmlic license file.'
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{ ok: boolean; status: LicenseStatusResponse }>('/api/license/activate', {
        method: 'POST',
        body: JSON.stringify({
          customerName: customerName.trim(),
          nurseryName: nurseryName.trim(),
          licenseKey: trimmed,
        }),
      });
      onActivated(res.status);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'License activation failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 flex flex-col justify-center items-center p-4 sm:p-6">
      <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
        <div className="bg-green-800 text-white px-6 py-5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-lg bg-white/15 flex items-center justify-center shrink-0">
              <Sprout className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold tracking-tight truncate">
                {isMr ? 'माय नर्सरी (ANM) — परवाना सक्रियकरण' : 'My Nursery (ANM) — License Activation'}
              </h1>
              <p className="text-xs text-green-100 truncate">
                {isMr
                  ? 'ऑफलाइन Ed25519 स्वाक्षरीकृत व्यावसायिक डेस्कटॉप परवाना'
                  : 'Offline Ed25519 Signed Commercial Desktop License'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onChangeLang(isMr ? 'en' : 'mr')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 hover:bg-white/25 px-3 py-1.5 text-xs font-semibold shrink-0"
          >
            <Globe className="w-3.5 h-3.5" />
            <span>{isMr ? 'English' : 'मराठी'}</span>
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Status Banner */}
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-900 space-y-1 min-w-0">
              <div className="font-bold flex flex-wrap items-center gap-2">
                <span>{isMr ? 'स्थिती:' : 'Status:'}</span>
                <span className="font-mono px-1.5 py-0.5 rounded bg-amber-200/70 text-amber-950 text-[11px]">
                  {status.statusCode}
                </span>
                <span className="font-mono text-amber-800">v{status.appVersion}</span>
              </div>
              <p className="leading-relaxed">{status.message}</p>
            </div>
          </div>

          {/* Installation ID box */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700">
                {isMr ? 'इन्स्टॉलेशन आयडी (Installation ID)' : 'Installation ID (Share with Axiomate Publisher)'}
              </span>
              <span className="text-[11px] font-mono text-slate-500">
                {isMr ? 'ग्राहक:' : 'Instance:'} {status.customerId}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <code className="flex-1 bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono font-bold text-slate-900 select-all">
                {status.installationId}
              </code>
              <button
                type="button"
                onClick={copyInstallationId}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700 min-h-[38px]"
              >
                {copied ? <CheckCircle2 className="w-3.5 h-3.5 text-green-700" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? (isMr ? 'कॉपी झाले' : 'Copied') : isMr ? 'कॉपी' : 'Copy'}</span>
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              {isMr
                ? 'हा डिव्हाइस आयडी ऑफलाइन परवाना की किंवा .anmlic फाइल मिळवण्यासाठी विक्रेत्याला पाठवा. इंटरनेट आवश्यक नाही.'
                : 'Send this Installation ID to your software provider to receive a device-bound license key or .anmlic file. No internet required.'}
            </p>
          </div>

          <form onSubmit={handleActivate} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {isMr ? 'ग्राहकाचे नाव *' : 'Customer Name *'}
                </label>
                <input
                  type="text"
                  required
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder={isMr ? 'उदा. राजेश पाटील' : 'e.g. Rajesh Patil'}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-green-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {isMr ? 'नर्सरीचे नाव *' : 'Nursery Name *'}
                </label>
                <input
                  type="text"
                  required
                  value={nurseryName}
                  onChange={(e) => setNurseryName(e.target.value)}
                  placeholder={isMr ? 'उदा. सह्याद्री हाय-टेक नर्सरी' : 'e.g. Sahyadri Hi-Tech Nursery'}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-green-700 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-green-700" />
                  <span>
                    {isMr
                      ? 'स्वाक्षरीकृत परवाना की (ANM1…) किंवा .anmlic मजकूर *'
                      : 'Signed License Key (ANM1…) or .anmlic Content *'}
                  </span>
                </label>

                <button
                  type="button"
                  onClick={handleChooseFile}
                  className="inline-flex items-center gap-1.5 rounded-md border border-green-700/30 bg-green-50 hover:bg-green-100 px-2.5 py-1 text-[11px] font-semibold text-green-800"
                >
                  <Upload className="w-3 h-3" />
                  <span>{isMr ? '.anmlic फाइल निवडा' : 'Load .anmlic File'}</span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".anmlic,.json,.txt"
                  onChange={handleBrowserFile}
                  className="hidden"
                />
              </div>

              <textarea
                rows={4}
                required
                value={licenseKey}
                onChange={(e) => {
                  setLicenseKey(e.target.value);
                  setLoadedFileName(null);
                }}
                placeholder="ANM1.eyJzY2hlbWEiOiJhbm0tbGljZW5zZS12MSIuLi59.signature..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono focus:border-green-700 focus:outline-none"
              />
              {loadedFileName && (
                <div className="mt-1 flex items-center gap-1.5 text-[11px] text-green-700 font-medium">
                  <FileKey2 className="w-3.5 h-3.5" />
                  <span>
                    {isMr ? 'लोड केलेली फाइल:' : 'Loaded file:'} {loadedFileName}
                  </span>
                </div>
              )}
            </div>

            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 font-medium">
                {error}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="text-[11px] text-slate-500">
                {status.publicKeyConfigured
                  ? isMr
                    ? 'पब्लिक की पडताळणी तयार आहे.'
                    : 'Ed25519 public verification key embedded.'
                  : isMr
                    ? 'चेतावणी: पब्लिक की कॉन्फिगर केलेली नाही.'
                    : 'Warning: Public verification key missing (config/license-public-key.pem).'}
              </span>

              <button
                type="submit"
                disabled={submitting || !status.publicKeyConfigured}
                className="rounded-lg bg-green-700 hover:bg-green-800 disabled:opacity-50 px-5 py-2.5 text-sm font-semibold text-white min-h-[42px]"
              >
                {submitting
                  ? isMr
                    ? 'तपासत आहे…'
                    : 'Verifying…'
                  : isMr
                    ? 'परवाना सक्रिय करा'
                    : 'Activate License Offline'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
