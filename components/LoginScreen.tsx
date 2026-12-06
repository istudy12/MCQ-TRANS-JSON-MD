import React, { useState } from 'react';
import { AlertCircle, BookOpen, Loader2, Lock, ShieldCheck, UserPlus } from 'lucide-react';
import type { UserAccount } from '../types';
import { loginApi, setupInitialAdminApi } from '../services/geminiService';

interface LoginScreenProps {
  needsInitialSetup: boolean;
  onAuthenticated: (user: UserAccount) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  needsInitialSetup,
  onAuthenticated,
}) => {
  const [username, setUsername] = useState(needsInitialSetup ? 'admin' : '');
  const [displayName, setDisplayName] = useState(needsInitialSetup ? 'Administrator' : '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!username.trim() || !password) {
      setError('Please enter both username and password.');
      return;
    }

    if (needsInitialSetup) {
      if (password.length < 4) {
        setError('Admin password must be at least 4 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = needsInitialSetup
        ? await setupInitialAdminApi({
            username: username.trim(),
            displayName: displayName.trim() || 'Administrator',
            password,
          })
        : await loginApi(username.trim(), password);

      onAuthenticated(res.user);
    } catch (err: any) {
      setError(err?.message || 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200 shadow-lg p-6 sm:p-8 space-y-6">
        <div className="flex items-center gap-3">
          <div className="bg-blue-600 p-2.5 rounded-2xl text-white shadow-sm">
            {needsInitialSetup ? <ShieldCheck className="w-6 h-6" /> : <BookOpen className="w-6 h-6" />}
          </div>
          <div>
            <h1 className="text-xl font-black text-slate-900 tracking-tight">
              SME <span className="text-blue-600">NCERT</span> Studio
            </h1>
            <p className="text-xs text-slate-500">
              {needsInitialSetup
                ? 'Create the first Administrator account to lock workspace access.'
                : 'Sign in with your team account and role permissions.'}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {needsInitialSetup && (
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                Admin Display Name
              </label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Mahesh Patel"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          )}

          <div>
            <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
              Username
            </label>
            <input
              type="text"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. admin or ramesh_sme"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
              Password
            </label>
            <input
              type="password"
              autoComplete={needsInitialSetup ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {needsInitialSetup && (
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                Confirm Password
              </label>
              <input
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2 p-3 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold shadow-sm disabled:opacity-60"
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : needsInitialSetup ? (
              <UserPlus className="w-4 h-4" />
            ) : (
              <Lock className="w-4 h-4" />
            )}
            {needsInitialSetup ? 'Create Admin & Sign In' : 'Sign In'}
          </button>
        </form>
      </div>
    </div>
  );
};
