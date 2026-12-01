import { type FormEvent, useEffect, useState } from 'react';
import {
  Box,
  CheckCircle2,
  Coins,
  KeyRound,
  LogOut,
  Music,
  ShieldCheck,
  Ticket,
  X,
} from 'lucide-react';
import { apiFetch, formatUnits } from './api';
import type { AppType, QuotaLedgerItem, QuotaRules, UserProfile } from './types';

interface AccountModalProps {
  open: boolean;
  appType?: AppType;
  user: UserProfile | null;
  quotaRules: QuotaRules | null;
  onClose: () => void;
  onRedeem: (code: string, expectedAppType?: AppType) => Promise<{ app_type: AppType; units: number }>;
  onLogout: () => void;
}

const ACTION_LABELS: Record<string, string> = {
  consume: '创作扣减',
  refund: '失败退还',
  redeem: '卡密兑换',
  admin_adjust: '后台调账',
  platform_grant: '平台购买',
  register_bonus: '注册赠送',
};

export default function AccountModal({
  open,
  appType,
  user,
  quotaRules,
  onClose,
  onRedeem,
  onLogout,
}: AccountModalProps) {
  const [tab, setTab] = useState<'wallet' | 'ledger' | 'security'>('wallet');
  const [code, setCode] = useState('');
  const [redeeming, setRedeeming] = useState(false);
  const [redeemMsg, setRedeemMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [ledger, setLedger] = useState<QuotaLedgerItem[]>([]);
  const [loadingLedger, setLoadingLedger] = useState(false);

  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwMsg, setPwMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!open || tab !== 'ledger' || !user) return;
    setLoadingLedger(true);
    const appQuery = appType ? `&app_type=${appType}` : '';
    apiFetch(`/api/v1/auth/ledger?limit=30${appQuery}`)
      .then((res) => (res.ok ? res.json() : { items: [] }))
      .then((data) => setLedger(data.items || []))
      .catch(() => setLedger([]))
      .finally(() => setLoadingLedger(false));
  }, [open, tab, user, appType]);

  if (!open || !user) return null;

  const handleRedeem = async (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;
    setRedeeming(true);
    setRedeemMsg(null);
    try {
      const res = await onRedeem(code.trim(), appType);
      const appName = res.app_type === '3d' ? '3D 模型' : 'AI 音乐';
      setRedeemMsg({
        type: 'ok',
        text: `兑换成功！已充入 ${appName} ${formatUnits(res.units)} 份`,
      });
      setCode('');
    } catch (err) {
      setRedeemMsg({
        type: 'err',
        text: err instanceof Error ? err.message : '兑换失败',
      });
    } finally {
      setRedeeming(false);
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    setPwMsg(null);
    try {
      const res = await apiFetch('/api/v1/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ old_password: oldPassword, new_password: newPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '修改失败');
      setPwMsg({ type: 'ok', text: '密码已更新，下次登录请使用新密码' });
      setOldPassword('');
      setNewPassword('');
    } catch (err) {
      setPwMsg({ type: 'err', text: err instanceof Error ? err.message : '修改失败' });
    }
  };

  const show3D = !appType || appType === '3d';
  const showMusic = !appType || appType === 'music';
  const redeemPlaceholder =
    appType === '3d'
      ? '输入 3D 工坊兑换码，例如 3D-ABCD-EFGH'
      : appType === 'music'
        ? '输入音乐工坊兑换码，例如 MU-ABCD-EFGH'
        : '例如：3D-ABCD-EFGH 或 MU-...';

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md max-h-[88vh] rounded-3xl bg-slate-900 border border-slate-700/80 shadow-2xl flex flex-col overflow-hidden">
        {/* 头部用户信息 */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-white">{user.nickname}</h2>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
                @{user.username}
              </span>
              {user.role === 'admin' && (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300">
                  管理员
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5">
              独立商品按份数计量 · 任务失败自动退还
            </p>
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

        {/* Tab 栏 */}
        <div className="px-5 pt-3 grid grid-cols-3 gap-1.5">
          {[
            { id: 'wallet' as const, label: '份数与兑换' },
            { id: 'ledger' as const, label: '用量明细' },
            { id: 'security' as const, label: '账户设置' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`py-1.5 rounded-xl text-xs font-medium transition-colors ${
                tab === item.id
                  ? 'bg-indigo-500 text-white'
                  : 'bg-slate-800/70 text-slate-400 hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {tab === 'wallet' && (
            <>
              <div className={`grid ${show3D && showMusic ? 'grid-cols-2' : 'grid-cols-1'} gap-3`}>
                {show3D && (
                  <div className="rounded-2xl bg-indigo-500/10 border border-indigo-500/30 p-3.5">
                    <div className="flex items-center gap-1.5 text-xs text-indigo-300 font-medium">
                      <Box className="w-3.5 h-3.5" />
                      <span>灵构 · 3D 模型工坊</span>
                    </div>
                    <p className="text-xl font-bold text-white mt-1.5">
                      {formatUnits(user.model3d_units)}
                      <span className="text-xs font-normal text-slate-400 ml-1">份</span>
                    </p>
                    <div className="text-[10px] text-slate-300 mt-1.5 space-y-0.5">
                      <p>快速版可约生成 {user.remaining.model3d_fast} 个</p>
                      <p>高精版可约生成 {user.remaining.model3d_pro} 个</p>
                      {quotaRules && (
                        <p className="text-slate-500">
                          规则：1 份 = {quotaRules.model3d_fast_per_unit} 快速 / {quotaRules.model3d_pro_per_unit} 高精
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {showMusic && (
                  <div className="rounded-2xl bg-fuchsia-500/10 border border-fuchsia-500/30 p-3.5">
                    <div className="flex items-center gap-1.5 text-xs text-fuchsia-300 font-medium">
                      <Music className="w-3.5 h-3.5" />
                      <span>音织 · AI 音乐工坊</span>
                    </div>
                    <p className="text-xl font-bold text-white mt-1.5">
                      {formatUnits(user.music_units)}
                      <span className="text-xs font-normal text-slate-400 ml-1">份</span>
                    </p>
                    <div className="text-[10px] text-slate-300 mt-1.5 space-y-0.5">
                      <p>纯音乐可约生成 {user.remaining.music_instrumental} 条</p>
                      <p>带歌词可约生成 {user.remaining.music_vocal} 条</p>
                      {quotaRules && (
                        <p className="text-slate-500">
                          规则：1 份 = {quotaRules.music_instrumental_per_unit} 纯音乐 / {quotaRules.music_vocal_per_unit} 带歌词
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* 兑换码充值 */}
              <form
                onSubmit={handleRedeem}
                className="rounded-2xl bg-slate-800/60 border border-slate-700/80 p-3.5 space-y-2.5"
              >
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
                  <Ticket className="w-3.5 h-3.5 text-cyan-400" />
                  <span>
                    {appType === '3d'
                      ? '兑换 3D 模型份数卡密'
                      : appType === 'music'
                        ? '兑换 AI 音乐份数卡密'
                        : '使用兑换码 / 卡密充值份数'}
                  </span>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder={redeemPlaceholder}
                    className="flex-1 rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white uppercase placeholder:normal-case placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
                  />
                  <button
                    type="submit"
                    disabled={redeeming || !code.trim()}
                    className="px-3.5 py-2 rounded-xl bg-cyan-500 text-slate-950 text-xs font-semibold disabled:opacity-40"
                  >
                    {redeeming ? '兑换中' : '立即兑换'}
                  </button>
                </div>
                {redeemMsg && (
                  <p
                    className={`text-[11px] flex items-center gap-1 ${
                      redeemMsg.type === 'ok' ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    {redeemMsg.type === 'ok' && <CheckCircle2 className="w-3.5 h-3.5" />}
                    <span>{redeemMsg.text}</span>
                  </p>
                )}
              </form>

              {user.role === 'admin' && (
                <a
                  href="/admin.html"
                  className="flex items-center justify-between rounded-2xl bg-amber-500/10 border border-amber-500/30 px-4 py-3 text-xs text-amber-200 hover:bg-amber-500/20"
                >
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <ShieldCheck className="w-4 h-4" />
                    进入运营管理后台（配置份数 / 用户 / 数据）
                  </span>
                  <span>→</span>
                </a>
              )}
            </>
          )}

          {tab === 'ledger' && (
            <div className="space-y-2">
              {loadingLedger ? (
                <p className="text-xs text-slate-400 text-center py-6">加载明细中...</p>
              ) : ledger.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-6">暂无份数变动记录</p>
              ) : (
                ledger.map((item) => {
                  const positive = item.delta_units >= 0;
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl bg-slate-800/60 border border-slate-800 px-3 py-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded ${
                              item.app_type === '3d'
                                ? 'bg-indigo-500/20 text-indigo-300'
                                : 'bg-fuchsia-500/20 text-fuchsia-300'
                            }`}
                          >
                            {item.app_type === '3d' ? '3D' : '音乐'}
                          </span>
                          <span className="text-xs text-slate-200 font-medium">
                            {ACTION_LABELS[item.action] || item.action}
                          </span>
                        </div>
                        <p className="text-[10px] text-slate-400 truncate mt-0.5">{item.remark}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <p
                          className={`text-xs font-semibold ${
                            positive ? 'text-emerald-300' : 'text-rose-300'
                          }`}
                        >
                          {positive ? `+${formatUnits(item.delta_units)}` : formatUnits(item.delta_units)} 份
                        </p>
                        <p className="text-[10px] text-slate-500">
                          余 {formatUnits(item.balance_after_units)} 份
                        </p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {tab === 'security' && (
            <div className="space-y-4">
              <form
                onSubmit={handleChangePassword}
                className="rounded-2xl bg-slate-800/60 border border-slate-700/80 p-3.5 space-y-2.5"
              >
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
                  <KeyRound className="w-3.5 h-3.5 text-indigo-300" />
                  <span>修改登录密码</span>
                </div>
                <input
                  type="password"
                  required
                  value={oldPassword}
                  onChange={(e) => setOldPassword(e.target.value)}
                  placeholder="当前密码"
                  className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white placeholder:text-slate-500"
                />
                <input
                  type="password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="新密码（至少 6 位）"
                  className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white placeholder:text-slate-500"
                />
                {pwMsg && (
                  <p className={`text-[11px] ${pwMsg.type === 'ok' ? 'text-emerald-300' : 'text-rose-300'}`}>
                    {pwMsg.text}
                  </p>
                )}
                <button
                  type="submit"
                  className="w-full py-2 rounded-xl bg-indigo-500 text-white text-xs font-semibold"
                >
                  保存新密码
                </button>
              </form>

              <button
                type="button"
                onClick={() => {
                  onLogout();
                  onClose();
                }}
                className="w-full py-2.5 rounded-2xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-medium flex items-center justify-center gap-1.5"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>退出当前账户</span>
              </button>
            </div>
          )}
        </div>

        <div className="px-5 py-2.5 bg-slate-950/60 border-t border-slate-800 flex items-center justify-between text-[10px] text-slate-500">
          <span className="inline-flex items-center gap-1">
            <Coins className="w-3 h-3" />
            算力按份数计量 · 任务失败自动退还
          </span>
          <span>ID: {user.id}</span>
        </div>
      </div>
    </div>
  );
}
