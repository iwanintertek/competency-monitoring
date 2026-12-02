import { FormEvent, useState } from 'react';
import { UserPlus, Users } from 'lucide-react';
import { AppUser, UserRole } from '../types/training';
import { CURRENT_USER_BY_ROLE } from '../utils/fileHelpers';

interface UserManagementViewProps {
  users: AppUser[];
  onAddUser: (input: { username: string; name: string; password: string; role: UserRole }) => Promise<void>;
}

const ROLES: UserRole[] = ['hr_admin', 'supervisor', 'auditor', 'employee_self'];

export function UserManagementView({ users, onAddUser }: UserManagementViewProps) {
  const [username, setUsername] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('supervisor');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setSaving(true);
    try {
      await onAddUser({ username: username.trim(), name: name.trim(), password, role });
      setUsername('');
      setName('');
      setPassword('');
      setRole('supervisor');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not add this user.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-xl font-semibold text-slate-900">User Management</h1>
        <p className="mt-1 text-sm text-slate-500">Create accounts that can sign in to Competency Monitoring.</p>
      </div>

      <form onSubmit={submit} className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-2 lg:grid-cols-5">
        <label className="text-xs font-medium text-slate-700">
          Full name
          <input required value={name} onChange={(event) => setName(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" />
        </label>
        <label className="text-xs font-medium text-slate-700">
          Username
          <input required minLength={3} maxLength={64} autoComplete="off" value={username} onChange={(event) => setUsername(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" />
        </label>
        <label className="text-xs font-medium text-slate-700">
          Initial password
          <input required minLength={12} autoComplete="new-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" />
          <span className="mt-1 block font-normal text-slate-500">At least 12 characters.</span>
        </label>
        <label className="text-xs font-medium text-slate-700">
          Role
          <select value={role} onChange={(event) => setRole(event.target.value as UserRole)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal">
            {ROLES.map((item) => <option key={item} value={item}>{CURRENT_USER_BY_ROLE[item].label}</option>)}
          </select>
        </label>
        <div className="flex items-end">
          <button disabled={saving} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#E6AF2E] px-4 py-2.5 text-sm font-semibold text-[#282F44] hover:bg-[#F5D061] disabled:opacity-60">
            <UserPlus className="h-4 w-4" /> {saving ? 'Adding…' : 'Add User'}
          </button>
        </div>
        {error && <p role="alert" className="text-sm text-red-700 sm:col-span-2 lg:col-span-5">{error}</p>}
      </form>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-4">
          <Users className="h-4 w-4 text-[#8A640B]" />
          <h2 className="text-sm font-semibold text-slate-900">Accounts ({users.length})</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-5 py-3">Name</th><th className="px-5 py-3">Username</th><th className="px-5 py-3">Role</th><th className="px-5 py-3">Added</th></tr></thead>
            <tbody className="divide-y divide-slate-200">
              {users.map((user) => <tr key={user.id}><td className="px-5 py-3 font-medium text-slate-900">{user.name}</td><td className="px-5 py-3 font-mono text-xs text-slate-600">{user.username}</td><td className="px-5 py-3 text-slate-600">{CURRENT_USER_BY_ROLE[user.role].label}</td><td className="px-5 py-3 text-slate-500">{new Date(user.created_at).toLocaleDateString()}</td></tr>)}
              {!users.length && <tr><td colSpan={4} className="px-5 py-8 text-center text-sm text-slate-500">No user accounts yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
