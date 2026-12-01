import { type FormEvent, useState } from 'react';
import { Loader2, Lock, Sparkles, User, X } from 'lucide-react';
import type { UserProfile } from './types';

interface AuthModalProps {
  open: boolean;
  allowRegister: boolean;
  onClose: () => void;
  onLogin: (username: string, password: string) => Promise<UserProfile>;
  onRegister: (payload: {
    username: string;
    password: string;
    nickname?: string;
    phone?: string;
  }) => Promise<UserProfile>;
}

export default function AuthModal({
  open,
  allowRegister,
  onClose,
  onLogin,
  onRegister,
}: AuthModalProps) {
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [nickname, setNickname] = useState('');
  const [phone, setPhone] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (tab === 'login') {
        await onLogin(username, password);
      } else {
        await onRegister({ username, password, nickname, phone });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败，请重试');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-3xl bg-slate-900 border border-slate-700/80 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-500 flex items-center justify-center">
              <Sparkles className="w-4 h-4 text-white" />
            </div>
            <h2 className="text-sm font-semibold text-white">
              {tab === 'login' ? '登录创作账户' : '注册新账户'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-slate-800 text-slate-400 hover:text-white flex items-center justify-center"
            aria-label="关闭"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-3.5">
          {allowRegister && (
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-800/70 border border-slate-700/60">
              <button
                type="button"
                onClick={() => {
                  setTab('login');
                  setError(null);
                }}
                className={`py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  tab === 'login' ? 'bg-indigo-500 text-white' : 'text-slate-400'
                }`}
              >
                账户登录
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab('register');
                  setError(null);
                }}
                className={`py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  tab === 'register' ? 'bg-indigo-500 text-white' : 'text-slate-400'
                }`}
              >
                新用户注册
              </button>
            </div>
          )}

          <label className="block space-y-1">
            <span className="text-[11px] text-slate-300">用户名</span>
            <div className="relative">
              <User className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="3~32 位字母/数字/下划线"
                className="w-full rounded-xl bg-slate-800 border border-slate-700 pl-8 pr-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
              />
            </div>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] text-slate-300">密码</span>
            <div className="relative">
              <Lock className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="至少 6 位密码"
                className="w-full rounded-xl bg-slate-800 border border-slate-700 pl-8 pr-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
              />
            </div>
          </label>

          {tab === 'register' && (
            <>
              <label className="block space-y-1">
                <span className="text-[11px] text-slate-300">昵称（可选）</span>
                <input
                  type="text"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder="用于页面展示"
                  className="w-full rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] text-slate-300">手机号（可选）</span>
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="便于管理员核对账户"
                  className="w-full rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
                />
              </label>
            </>
          )}

          {error && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 rounded-xl bg-gradient-to-r from-indigo-500 to-cyan-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{tab === 'login' ? '立即登录' : '注册并领取体验份数'}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
