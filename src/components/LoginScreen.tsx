import React, { useState } from 'react';
import { Globe, Lock, Sprout, User, Eye, EyeOff } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api.ts';
import { saveOfflineSession } from '../lib/offlineStore.ts';
import type { Lang } from '../i18n/translations.ts';
import { PWAInstallButton } from './PWAComponents.tsx';

export interface AuthUser {
  id: number;
  name: string;
  username: string;
  email?: string;
  mobile: string;
  role: string;
  language: Lang;
  nurseryId?: number | null;
  nurseryName?: string | null;
  nurseries?: Array<{ id: number; name: string; role: string }>;
}

interface LoginScreenProps {
  lang: Lang;
  onChangeLang: (lang: Lang) => void;
  onAuthenticated: (user: AuthUser) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ lang, onChangeLang, onAuthenticated }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    if (!username.trim() || !password) {
      setError(lang === 'mr' ? 'कृपया युझरनेम किंवा ईमेल आणि पासवर्ड टाका.' : 'Enter your username or email and password.');
      return;
    }

    setLoading(true);
    try {
      const response = await apiFetch<{ token?: string; user?: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: username.trim(), password }),
      });
      if (!response.token || !response.user) throw new Error('Server did not return a valid session.');
      setAuthToken(response.token);
      void saveOfflineSession(response.token, response.user).catch((storageError: unknown) => {
        console.warn('[offline] Could not save this device session:', storageError);
      });
      onAuthenticated(response.user);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Sign in failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between p-4 sm:p-6">
      <div className="max-w-md w-full mx-auto flex items-center justify-between py-2">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-green-700 text-white flex items-center justify-center">
            <Sprout className="w-5 h-5" />
          </div>
          <div>
            <div className="text-base font-bold text-slate-900 leading-tight">
              {lang === 'mr' ? 'माझी नर्सरी' : 'My Nursery'}
            </div>
            <div className="text-xs text-slate-500">
              {lang === 'mr' ? 'नर्सरी व्यवस्थापन प्रणाली' : 'Nursery Management ERP'}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onChangeLang(lang === 'en' ? 'mr' : 'en')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[40px]"
          >
            <Globe className="w-3.5 h-3.5 text-green-700" />
            <span>{lang === 'en' ? 'मराठी' : 'English'}</span>
          </button>
          <PWAInstallButton lang={lang} compact />
        </div>
      </div>

      <div className="max-w-md w-full mx-auto bg-white border border-slate-200 rounded-xl p-6 sm:p-8 shadow-sm my-6">
        <h1 className="text-xl font-bold text-slate-900">{lang === 'mr' ? 'साइन इन करा' : 'Sign in'}</h1>
        <p className="mt-1 text-sm text-slate-600">
          {lang === 'mr' ? 'तुमचे खाते वापरून पुढे जा.' : 'Sign in with the credentials provided by your Super Admin.'}
        </p>

        {error && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">{error}</div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              {lang === 'mr' ? 'युझरनेम किंवा ईमेल *' : 'Username or Email *'}
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute left-3 top-3.5" />
              <input
                type="text"
                required
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2.5 text-sm focus:border-green-700 focus:outline-none focus:ring-1 focus:ring-green-700"
                autoComplete="username"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              {lang === 'mr' ? 'पासवर्ड *' : 'Password *'}
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3.5" />
              <input
                type={showPassword ? 'text' : 'password'}
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="w-full rounded-lg border border-slate-300 pl-9 pr-10 py-2.5 text-sm focus:border-green-700 focus:outline-none focus:ring-1 focus:ring-green-700"
                autoComplete="current-password"
              />
              <button
                type="button"
                onClick={() => setShowPassword((visible) => !visible)}
                className="absolute right-2.5 top-2.5 p-1 text-slate-400 hover:text-slate-600"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-green-700 py-2.5 px-4 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50 transition-colors min-h-[44px]"
          >
            {loading ? (lang === 'mr' ? 'प्रतीक्षा करा...' : 'Please wait...') : lang === 'mr' ? 'साइन इन' : 'Sign In'}
          </button>
        </form>
      </div>

      <div className="text-center text-xs text-slate-500 pb-2">
        {lang === 'mr'
          ? 'व्यावसायिक रोपवाटिका व्यवस्थापन प्रणाली · ऑनलाइन सिंक'
          : 'Commercial Plant Nursery Management System · Online Sync'}
      </div>
    </div>
  );
};
