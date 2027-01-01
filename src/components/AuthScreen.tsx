import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, Lock, User } from 'lucide-react';
import { signInWithUsername } from '../lib/backend';
import type { Profile } from '../types';

interface AuthScreenProps {
  onAuthenticated: (profile: Profile) => void;
  notice?: string | null;
}

export function AuthScreen({ onAuthenticated, notice }: AuthScreenProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const profile = await signInWithUsername(username, password);
      onAuthenticated(profile);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col justify-center bg-[#FFFC00] text-zinc-950 px-7 pt-[calc(var(--safe-top)+24px)] pb-[calc(var(--safe-bottom)+24px)]">
      {/* Logo */}
      <div className="flex flex-col items-center text-center mb-10">
        <div className="w-20 h-20 rounded-[26px] bg-white shadow-[0_10px_30px_rgba(0,0,0,0.12)] flex items-center justify-center mb-3">
          <img src={`${import.meta.env.BASE_URL}icon-192.png`} alt="DuoSnap" className="w-16 h-16 rounded-2xl object-cover shadow-md" />
        </div>
        <h1 className="text-3xl font-black tracking-tight text-black">DuoSnap</h1>
      </div>

      {/* Form */}
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div className="bg-white rounded-2xl px-4 py-3.5 flex items-center gap-3 shadow-sm">
          <User className="w-5 h-5 text-zinc-400 shrink-0" />
          <input
            type="text"
            placeholder="Username"
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
            className="w-full bg-transparent text-base font-medium text-zinc-900 placeholder:text-zinc-400 outline-none"
          />
        </div>

        <div className="bg-white rounded-2xl px-4 py-3.5 flex items-center gap-3 shadow-sm">
          <Lock className="w-5 h-5 text-zinc-400 shrink-0" />
          <input
            type={showPass ? 'text' : 'password'}
            placeholder="Password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            className="w-full bg-transparent text-base font-medium text-zinc-900 placeholder:text-zinc-400 outline-none"
          />
          <button
            type="button"
            onClick={() => setShowPass((v) => !v)}
            className="text-zinc-400 active:scale-95"
            aria-label="Toggle password"
          >
            {showPass ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
          </button>
        </div>

        {notice && !error && (
          <div className="bg-zinc-900 text-[#FFFC00] text-xs font-semibold px-4 py-2.5 rounded-xl">
            {notice}
          </div>
        )}

        {error && (
          <div className="bg-red-600 text-white text-xs font-semibold px-4 py-2.5 rounded-xl">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className="w-full py-3.5 mt-2 rounded-full bg-black text-[#FFFC00] font-extrabold text-base tracking-wide shadow-lg active:scale-[0.98] transition disabled:opacity-60"
        >
          {loading ? 'Logging in...' : 'Log In'}
        </button>
      </form>
    </div>
  );
}
