import { FormEvent, useState } from 'react';
import { LockKeyhole } from 'lucide-react';

interface LoginViewProps {
  onLogin: (username: string, password: string) => Promise<void>;
  error: string;
}

export function LoginView({ onLogin, error }: LoginViewProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    try {
      await onLogin(username, password);
    } catch {
      // The parent displays the authentication error.
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="min-h-screen flex items-center justify-center bg-[#ECECEC] p-4">
      <form onSubmit={submit} className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="mb-6 flex h-12 w-12 items-center justify-center rounded-xl bg-[#282F44] text-[#F5D061]">
          <LockKeyhole className="h-5 w-5" />
        </div>
        <h1 className="font-display text-xl font-bold text-[#282F44]">Competency Monitoring</h1>
        <p className="mt-1 text-sm text-slate-600">Sign in to access personnel records and files.</p>
        <label className="mt-6 block text-xs font-medium text-slate-700" htmlFor="login-username">Username</label>
        <input id="login-username" autoComplete="username" required value={username} onChange={(event) => setUsername(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-[#282F44] outline-none focus:border-[#282F44] focus:ring-2 focus:ring-[#E6AF2E]/35" />
        <label className="mt-4 block text-xs font-medium text-slate-700" htmlFor="login-password">Password</label>
        <input id="login-password" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-[#282F44] outline-none focus:border-[#282F44] focus:ring-2 focus:ring-[#E6AF2E]/35" />
        {error && <p role="alert" className="mt-3 text-xs text-red-700">{error}</p>}
        <button disabled={submitting} className="mt-6 w-full rounded-lg bg-[#E6AF2E] px-4 py-2.5 text-sm font-semibold text-[#282F44] hover:bg-[#F5D061] disabled:opacity-60">
          {submitting ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </main>
  );
}
