import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle,
  Key,
  Loader2,
  Shield,
  Sliders,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import type { PermissionKey, RolePermissions, UserAccount, UserRole } from '../types';
import {
  createUserApi,
  deleteUserApi,
  fetchUsersApi,
  updateRolePresetApi,
  updateUserApi,
} from '../services/geminiService';

const PERMISSION_META: Array<{ key: PermissionKey; label: string; short: string }> = [
  { key: 'canRunAi', label: 'Run AI Solve / Translate', short: 'Run AI' },
  { key: 'canEditMcq', label: 'Edit MCQ Cards & Outputs', short: 'Edit MCQ' },
  { key: 'canManageCourses', label: 'Create / Delete Courses & Chapters', short: 'Courses' },
  { key: 'canApproveGlossary', label: 'Edit / Verify Glossary & Memory', short: 'Glossary' },
  { key: 'canExportData', label: 'Export JSON & Markdown', short: 'Export' },
  { key: 'canBackupRestore', label: 'Backup & Import Full DB', short: 'Backup DB' },
  { key: 'canManageSettings', label: 'API Keys & Engine Settings', short: 'Settings' },
  { key: 'canManageUsers', label: 'Add / Edit Users & Roles', short: 'Users' },
];

const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Admin',
  sme_editor: 'SME Editor',
  translator: 'Translator',
  viewer: 'Viewer',
};

const EMPTY_PERMS: RolePermissions = {
  canRunAi: true,
  canEditMcq: true,
  canManageCourses: false,
  canApproveGlossary: false,
  canExportData: true,
  canManageSettings: false,
  canBackupRestore: false,
  canManageUsers: false,
};

interface UsersRolesPanelProps {
  currentUser: UserAccount;
  onCurrentUserUpdated?: (next: UserAccount) => void;
}

export const UsersRolesPanel: React.FC<UsersRolesPanelProps> = ({
  currentUser,
  onCurrentUserUpdated,
}) => {
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [rolePresets, setRolePresets] = useState<Record<UserRole, RolePermissions> | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Add New User state
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('translator');
  const [newPerms, setNewPerms] = useState<RolePermissions>(EMPTY_PERMS);
  const [creating, setCreating] = useState(false);

  // Role Preset Checkbox Customizer state
  const [editingPresetRole, setEditingPresetRole] = useState<UserRole>('translator');
  const [presetDraft, setPresetDraft] = useState<RolePermissions>(EMPTY_PERMS);
  const [applyToExisting, setApplyToExisting] = useState(true);
  const [savingPreset, setSavingPreset] = useState(false);

  // Inline password reset modal/input
  const [resetPwdUserId, setResetPwdUserId] = useState<number | null>(null);
  const [resetPwdText, setResetPwdText] = useState('');

  const loadData = async () => {
    setLoading(true);
    try {
      const res = await fetchUsersApi();
      setUsers(res.users);
      setRolePresets(res.rolePresets);
      if (res.rolePresets[newRole]) {
        setNewPerms({ ...res.rolePresets[newRole] });
      }
      if (res.rolePresets[editingPresetRole]) {
        setPresetDraft({ ...res.rolePresets[editingPresetRole] });
      }
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Failed to load users.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleSelectNewRole = (role: UserRole) => {
    setNewRole(role);
    if (rolePresets?.[role]) {
      setNewPerms({ ...rolePresets[role] });
    }
  };

  const handleSelectPresetRole = (role: UserRole) => {
    setEditingPresetRole(role);
    if (rolePresets?.[role]) {
      setPresetDraft({ ...rolePresets[role] });
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    if (!newUsername.trim() || !newPassword) {
      setStatusMsg({ type: 'error', text: 'Username and password are required.' });
      return;
    }
    setCreating(true);
    try {
      const res = await createUserApi({
        username: newUsername.trim(),
        displayName: newDisplayName.trim() || newUsername.trim(),
        password: newPassword,
        role: newRole,
        permissions: newPerms,
      });
      setUsers((prev) => [...prev, res.user]);
      setNewUsername('');
      setNewDisplayName('');
      setNewPassword('');
      setStatusMsg({
        type: 'success',
        text: `Added user "${res.user.displayName}" (@${res.user.username}) as ${ROLE_LABELS[res.user.role]}.`,
      });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Could not add user.' });
    } finally {
      setCreating(false);
    }
  };

  const handleToggleUserPerm = async (user: UserAccount, key: PermissionKey) => {
    setSavingId(user.id);
    setStatusMsg(null);
    const nextPerms: RolePermissions = {
      ...user.permissions,
      [key]: !user.permissions[key],
    };
    try {
      const res = await updateUserApi(user.id, { permissions: nextPerms });
      setUsers((prev) => prev.map((u) => (u.id === user.id ? res.user : u)));
      if (user.id === currentUser.id) {
        onCurrentUserUpdated?.(res.user);
      }
      setStatusMsg({
        type: 'success',
        text: `Updated permission checkboxes for @${user.username}.`,
      });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Failed to update permission mark.' });
    } finally {
      setSavingId(null);
    }
  };

  const handleChangeUserRole = async (user: UserAccount, nextRole: UserRole) => {
    setSavingId(user.id);
    setStatusMsg(null);
    try {
      const res = await updateUserApi(user.id, { role: nextRole });
      setUsers((prev) => prev.map((u) => (u.id === user.id ? res.user : u)));
      if (user.id === currentUser.id) {
        onCurrentUserUpdated?.(res.user);
      }
      setStatusMsg({
        type: 'success',
        text: `Changed @${user.username} role to ${ROLE_LABELS[nextRole]} (checkboxes synced).`,
      });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Failed to change role.' });
    } finally {
      setSavingId(null);
    }
  };

  const handleToggleUserActive = async (user: UserAccount) => {
    setSavingId(user.id);
    setStatusMsg(null);
    try {
      const res = await updateUserApi(user.id, { isActive: !user.isActive });
      setUsers((prev) => prev.map((u) => (u.id === user.id ? res.user : u)));
      setStatusMsg({
        type: 'success',
        text: `${res.user.isActive ? 'Enabled' : 'Disabled'} @${user.username}.`,
      });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Failed to update user status.' });
    } finally {
      setSavingId(null);
    }
  };

  const handleSaveRolePreset = async () => {
    setSavingPreset(true);
    setStatusMsg(null);
    try {
      const res = await updateRolePresetApi(editingPresetRole, presetDraft, applyToExisting);
      setRolePresets(res.rolePresets);
      setUsers(res.users);
      const me = res.users.find((u) => u.id === currentUser.id);
      if (me) onCurrentUserUpdated?.(me);
      setStatusMsg({
        type: 'success',
        text: `Saved checkbox template for ${ROLE_LABELS[editingPresetRole]}${
          applyToExisting ? ' and applied to all users in this role' : ''
        }.`,
      });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Failed to save role checkboxes.' });
    } finally {
      setSavingPreset(false);
    }
  };

  const handleResetPassword = async (userId: number) => {
    if (!resetPwdText.trim() || resetPwdText.trim().length < 4) {
      setStatusMsg({ type: 'error', text: 'Password must be at least 4 characters.' });
      return;
    }
    setSavingId(userId);
    try {
      await updateUserApi(userId, { password: resetPwdText.trim() });
      setResetPwdUserId(null);
      setResetPwdText('');
      setStatusMsg({ type: 'success', text: 'Password updated cleanly.' });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Password update failed.' });
    } finally {
      setSavingId(null);
    }
  };

  const handleDeleteUser = async (user: UserAccount) => {
    if (!window.confirm(`Delete user "${user.displayName}" (@${user.username})?`)) return;
    setSavingId(user.id);
    try {
      await deleteUserApi(user.id);
      setUsers((prev) => prev.filter((u) => u.id !== user.id));
      setStatusMsg({ type: 'success', text: `Deleted @${user.username}.` });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Failed to delete user.' });
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="bg-blue-600 p-2 rounded-xl text-white">
            <Users className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-base font-black text-slate-900">
              Users &amp; Changeable Role Checkboxes
            </h2>
            <p className="text-xs text-slate-500">
              Add team members, change any role preset, or toggle individual permission checkboxes live.
            </p>
          </div>
        </div>
        <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
          {users.length} Users
        </span>
      </div>

      {statusMsg && (
        <div
          className={`flex items-start gap-2 p-3 rounded-2xl text-xs font-semibold border ${
            statusMsg.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-red-50 text-red-700 border-red-200'
          }`}
        >
          {statusMsg.type === 'success' ? (
            <CheckCircle className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span>{statusMsg.text}</span>
        </div>
      )}

      {/* 1. Customize Role Default Checkboxes */}
      <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-black text-slate-800 uppercase tracking-wider">
            <Sliders className="w-3.5 h-3.5 text-indigo-600" />
            Customize Role Default Checkboxes
          </div>

          <select
            value={editingPresetRole}
            onChange={(e) => handleSelectPresetRole(e.target.value as UserRole)}
            className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold bg-white"
          >
            {(['admin', 'sme_editor', 'translator', 'viewer'] as UserRole[]).map((r) => (
              <option key={r} value={r}>
                Role: {ROLE_LABELS[r]}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {PERMISSION_META.map((p) => {
            const lockedAdmin =
              editingPresetRole === 'admin' &&
              (p.key === 'canManageUsers' || p.key === 'canManageSettings');
            return (
              <label
                key={p.key}
                className={`flex items-center gap-2 p-2 rounded-xl border text-xs font-semibold cursor-pointer ${
                  presetDraft[p.key]
                    ? 'bg-white border-indigo-300 text-slate-900'
                    : 'bg-slate-100/70 border-slate-200 text-slate-500'
                }`}
              >
                <input
                  type="checkbox"
                  checked={Boolean(presetDraft[p.key])}
                  disabled={lockedAdmin}
                  onChange={() =>
                    setPresetDraft((prev) => ({ ...prev, [p.key]: !prev[p.key] }))
                  }
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span className="truncate">{p.short}</span>
              </label>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 cursor-pointer">
            <input
              type="checkbox"
              checked={applyToExisting}
              onChange={(e) => setApplyToExisting(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600"
            />
            Apply updated checkboxes to all existing {ROLE_LABELS[editingPresetRole]} users
          </label>
          <button
            type="button"
            disabled={savingPreset}
            onClick={handleSaveRolePreset}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold disabled:opacity-60"
          >
            {savingPreset && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Save Role Checkboxes
          </button>
        </div>
      </div>

      {/* 2. Add New User with Role & Custom Checkboxes */}
      <form
        onSubmit={handleCreateUser}
        className="border border-slate-200 rounded-2xl p-4 space-y-3"
      >
        <div className="flex items-center gap-2 text-xs font-black text-slate-800 uppercase tracking-wider">
          <UserPlus className="w-3.5 h-3.5 text-emerald-600" />
          Add New User
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
          <input
            type="text"
            value={newDisplayName}
            onChange={(e) => setNewDisplayName(e.target.value)}
            placeholder="Full Name (e.g. Krunal)"
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
          />
          <input
            type="text"
            value={newUsername}
            onChange={(e) => setNewUsername(e.target.value)}
            placeholder="Username (e.g. krunal)"
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
          />
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Password (min 4 chars)"
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
          />
          <select
            value={newRole}
            onChange={(e) => handleSelectNewRole(e.target.value as UserRole)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold bg-slate-50"
          >
            <option value="admin">Admin (Full)</option>
            <option value="sme_editor">SME Editor</option>
            <option value="translator">Translator</option>
            <option value="viewer">Viewer (Read-Only)</option>
          </select>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {PERMISSION_META.map((p) => (
            <label
              key={p.key}
              className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] font-semibold text-slate-700 cursor-pointer"
            >
              <input
                type="checkbox"
                checked={Boolean(newPerms[p.key])}
                onChange={() =>
                  setNewPerms((prev) => ({ ...prev, [p.key]: !prev[p.key] }))
                }
                className="rounded border-slate-300 text-blue-600"
              />
              <span className="truncate">{p.short}</span>
            </label>
          ))}
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={creating}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold disabled:opacity-60"
          >
            {creating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserPlus className="w-3.5 h-3.5" />}
            Create User
          </button>
        </div>
      </form>

      {/* 3. Existing Users & Live Toggleable Permission Checkboxes */}
      {loading ? (
        <div className="py-6 text-center text-xs text-slate-400">Loading user accounts...</div>
      ) : (
        <div className="space-y-2.5">
          {users.map((u) => (
            <div
              key={u.id}
              className={`rounded-2xl border p-3.5 space-y-3 transition-colors ${
                u.isActive ? 'bg-white border-slate-200' : 'bg-slate-50 border-slate-200 opacity-75'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Shield className="w-4 h-4 text-blue-600 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                      <span className="truncate">{u.displayName}</span>
                      <span className="text-slate-400 font-mono">@{u.username}</span>
                      {u.id === currentUser.id && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-700">
                          You
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <select
                    value={u.role}
                    disabled={savingId === u.id}
                    onChange={(e) => handleChangeUserRole(u, e.target.value as UserRole)}
                    className="rounded-xl border border-slate-200 px-2.5 py-1 text-[11px] font-bold bg-slate-50"
                  >
                    <option value="admin">Admin</option>
                    <option value="sme_editor">SME Editor</option>
                    <option value="translator">Translator</option>
                    <option value="viewer">Viewer</option>
                  </select>

                  <button
                    type="button"
                    disabled={savingId === u.id || u.id === currentUser.id}
                    onClick={() => handleToggleUserActive(u)}
                    className={`px-2.5 py-1 rounded-xl text-[11px] font-bold border disabled:opacity-50 ${
                      u.isActive
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-amber-50 text-amber-700 border-amber-200'
                    }`}
                  >
                    {u.isActive ? 'Active' : 'Disabled'}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setResetPwdUserId(resetPwdUserId === u.id ? null : u.id);
                      setResetPwdText('');
                    }}
                    className="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600"
                    title="Reset Password"
                  >
                    <Key className="w-3.5 h-3.5" />
                  </button>

                  {u.id !== currentUser.id && (
                    <button
                      type="button"
                      disabled={savingId === u.id}
                      onClick={() => handleDeleteUser(u)}
                      className="p-1.5 rounded-xl text-slate-400 hover:bg-red-50 hover:text-red-600"
                      title="Delete user"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {resetPwdUserId === u.id && (
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="password"
                    value={resetPwdText}
                    onChange={(e) => setResetPwdText(e.target.value)}
                    placeholder="New password (min 4 chars)"
                    className="flex-1 rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => handleResetPassword(u.id)}
                    className="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold"
                  >
                    Save Password
                  </button>
                </div>
              )}

              {/* Live Per-User Changeable Role Mark Checkboxes */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {PERMISSION_META.map((p) => {
                  const checked = Boolean(u.permissions?.[p.key]);
                  const preventSelfLockout = u.id === currentUser.id && p.key === 'canManageUsers';
                  return (
                    <label
                      key={p.key}
                      className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                        checked
                          ? 'bg-indigo-50/70 border-indigo-200 text-indigo-900'
                          : 'bg-slate-50 border-slate-200 text-slate-400'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={savingId === u.id || preventSelfLockout}
                        onChange={() => handleToggleUserPerm(u, p.key)}
                        className="rounded border-slate-300 text-indigo-600"
                      />
                      <span className="truncate">{p.short}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
