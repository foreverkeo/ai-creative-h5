import { type FormEvent, useCallback, useEffect, useState } from 'react';
import {
  Ban,
  BarChart3,
  Box,
  CheckCircle2,
  Coins,
  Copy,
  Database,
  Download,
  ExternalLink,
  HardDrive,
  History,
  KeyRound,
  LogOut,
  Music,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Ticket,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { apiFetch, formatUnitCost, formatUnits } from '../../shared/api';
import type {
  AdminOverview,
  AdminUserRecord,
  AppType,
  QuotaLedgerItem,
  QuotaRules,
  RedeemCodeRecord,
  TaskRecord,
} from '../../shared/types';
import { useAuth } from '../../shared/useAuth';

type AdminTab = 'overview' | 'quota' | 'users' | 'redeem' | 'tasks' | 'ledger';

const ACTION_LABELS: Record<string, string> = {
  consume: '创作扣减',
  refund: '失败退还',
  redeem: '卡密兑换',
  admin_adjust: '后台调账',
  platform_grant: '平台购买',
  register_bonus: '注册赠送',
};

function formatMB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function AdminApp() {
  const { user, loading, login, logout, refreshMe } = useAuth();
  const [tab, setTab] = useState<AdminTab>('overview');
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // 登录表单
  const [loginUser, setLoginUser] = useState('admin');
  const [loginPass, setLoginPass] = useState('');
  const [loginErr, setLoginErr] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  // 总览
  const [overview, setOverview] = useState<AdminOverview | null>(null);

  // 配额设置
  const [settingsForm, setSettingsForm] = useState<QuotaRules | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);

  // 用户管理
  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [userQuery, setUserQuery] = useState('');
  const [newUserOpen, setNewUserOpen] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newNickname, setNewNickname] = useState('');
  const [newInit3d, setNewInit3d] = useState('1');
  const [newInitMusic, setNewInitMusic] = useState('1');
  const [adjustTarget, setAdjustTarget] = useState<AdminUserRecord | null>(null);
  const [adjustApp, setAdjustApp] = useState<AppType>('3d');
  const [adjustDelta, setAdjustDelta] = useState('1');
  const [adjustRemark, setAdjustRemark] = useState('管理员后台充值');

  // 兑换码
  const [codes, setCodes] = useState<RedeemCodeRecord[]>([]);
  const [codeApp, setCodeApp] = useState<AppType>('music');
  const [codeUnits, setCodeUnits] = useState('1');
  const [codeCount, setCodeCount] = useState('5');
  const [codeNote, setCodeNote] = useState('');
  const [latestGenerated, setLatestGenerated] = useState<RedeemCodeRecord[]>([]);
  const [codeFilterApp, setCodeFilterApp] = useState<string>('');
  const [codeFilterStatus, setCodeFilterStatus] = useState<string>('');
  const [exportingCodes, setExportingCodes] = useState(false);

  // 作品与数据管理
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [taskTypeFilter, setTaskTypeFilter] = useState<string>('');
  const [taskStatusFilter, setTaskStatusFilter] = useState<string>('');
  const [taskQuery, setTaskQuery] = useState('');

  // 用量流水
  const [ledger, setLedger] = useState<QuotaLedgerItem[]>([]);
  const [ledgerAppFilter, setLedgerAppFilter] = useState<string>('');

  const notify = (type: 'ok' | 'err', text: string) => {
    setToast({ type, text });
    window.setTimeout(() => setToast(null), 4000);
  };

  const isAdmin = Boolean(user && user.role === 'admin');

  const fetchOverview = useCallback(async () => {
    const res = await apiFetch('/api/v1/admin/overview');
    if (res.ok) setOverview(await res.json());
  }, []);

  const fetchSettings = useCallback(async () => {
    const res = await apiFetch('/api/v1/admin/settings');
    if (res.ok) setSettingsForm(await res.json());
  }, []);

  const fetchUsers = useCallback(async () => {
    const qs = userQuery.trim() ? `?q=${encodeURIComponent(userQuery.trim())}` : '';
    const res = await apiFetch(`/api/v1/admin/users${qs}`);
    if (res.ok) {
      const data = await res.json();
      setUsers(data.items || []);
    }
  }, [userQuery]);

  const fetchCodes = useCallback(async () => {
    const params = new URLSearchParams();
    if (codeFilterApp) params.set('app_type', codeFilterApp);
    if (codeFilterStatus) params.set('status', codeFilterStatus);
    params.set('limit', '200');
    const res = await apiFetch(`/api/v1/admin/redeem-codes?${params.toString()}`);
    if (res.ok) {
      const data = await res.json();
      setCodes(data.items || []);
    }
  }, [codeFilterApp, codeFilterStatus]);

  const fetchTasks = useCallback(async () => {
    const params = new URLSearchParams();
    if (taskTypeFilter) params.set('type', taskTypeFilter);
    if (taskStatusFilter) params.set('status', taskStatusFilter);
    if (taskQuery.trim()) params.set('q', taskQuery.trim());
    params.set('limit', '80');
    const res = await apiFetch(`/api/v1/admin/tasks?${params.toString()}`);
    if (res.ok) {
      const data = await res.json();
      setTasks(data.items || []);
    }
  }, [taskTypeFilter, taskStatusFilter, taskQuery]);

  const fetchLedger = useCallback(async () => {
    const params = new URLSearchParams();
    if (ledgerAppFilter) params.set('app_type', ledgerAppFilter);
    params.set('limit', '80');
    const res = await apiFetch(`/api/v1/admin/ledger?${params.toString()}`);
    if (res.ok) {
      const data = await res.json();
      setLedger(data.items || []);
    }
  }, [ledgerAppFilter]);

  useEffect(() => {
    if (!isAdmin) return;
    if (tab === 'overview') fetchOverview();
    if (tab === 'quota') fetchSettings();
    if (tab === 'users') fetchUsers();
    if (tab === 'redeem') fetchCodes();
    if (tab === 'tasks') fetchTasks();
    if (tab === 'ledger') fetchLedger();
  }, [isAdmin, tab, fetchOverview, fetchSettings, fetchUsers, fetchCodes, fetchTasks, fetchLedger]);

  const handleAdminLogin = async (e: FormEvent) => {
    e.preventDefault();
    setLoginErr(null);
    setLoggingIn(true);
    try {
      const logged = await login(loginUser, loginPass);
      if (logged.role !== 'admin') {
        logout();
        throw new Error('该账户不是管理员，无法进入后台');
      }
    } catch (err) {
      setLoginErr(err instanceof Error ? err.message : '登录失败');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (!settingsForm) return;
    setSavingSettings(true);
    try {
      const res = await apiFetch('/api/v1/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          music_instrumental_per_unit: Number(settingsForm.music_instrumental_per_unit),
          music_vocal_per_unit: Number(settingsForm.music_vocal_per_unit),
          model3d_fast_per_unit: Number(settingsForm.model3d_fast_per_unit),
          model3d_pro_per_unit: Number(settingsForm.model3d_pro_per_unit),
          register_bonus_3d_units: Number(settingsForm.register_bonus_3d_units),
          register_bonus_music_units: Number(settingsForm.register_bonus_music_units),
          allow_public_register: settingsForm.allow_public_register,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '保存失败');
      setSettingsForm(data);
      notify('ok', '份数配额规则已保存并立即生效');
      refreshMe();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : '保存失败');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    const res = await apiFetch('/api/v1/admin/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: newUsername,
        password: newPassword,
        nickname: newNickname,
        initial_3d_units: Number(newInit3d) || 0,
        initial_music_units: Number(newInitMusic) || 0,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify('err', data.detail || '创建用户失败');
      return;
    }
    notify('ok', `已创建用户 ${newUsername}`);
    setNewUsername('');
    setNewPassword('');
    setNewNickname('');
    setNewUserOpen(false);
    fetchUsers();
  };

  const handleAdjustUnits = async (e: FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    const res = await apiFetch(`/api/v1/admin/users/${adjustTarget.id}/adjust-units`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        app_type: adjustApp,
        delta_units: Number(adjustDelta),
        remark: adjustRemark,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify('err', data.detail || '调账失败');
      return;
    }
    notify('ok', `已更新 ${adjustTarget.username} 的份数余额`);
    setAdjustTarget(null);
    fetchUsers();
    refreshMe();
  };

  const handleToggleUserStatus = async (target: AdminUserRecord) => {
    const nextStatus = target.status === 'active' ? 'disabled' : 'active';
    const res = await apiFetch(`/api/v1/admin/users/${target.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: nextStatus }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify('err', data.detail || '操作失败');
      return;
    }
    notify('ok', `账户 ${target.username} 已${nextStatus === 'active' ? '启用' : '停用'}`);
    fetchUsers();
  };

  const handleResetPassword = async (target: AdminUserRecord) => {
    const newPassword = window.prompt(`请输入 @${target.username} 的新密码（至少 6 位）：`);
    if (!newPassword) return;
    if (newPassword.trim().length < 6) {
      notify('err', '新密码至少需要 6 位');
      return;
    }
    const res = await apiFetch(`/api/v1/admin/users/${target.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ new_password: newPassword.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify('err', data.detail || '重置密码失败');
      return;
    }
    notify('ok', `已重置 @${target.username} 的登录密码`);
  };

  const handleGenerateCodes = async (e: FormEvent) => {
    e.preventDefault();
    const res = await apiFetch('/api/v1/admin/redeem-codes/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        app_type: codeApp,
        units: Number(codeUnits),
        count: Number(codeCount),
        batch_note: codeNote,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify('err', data.detail || '生成失败');
      return;
    }
    const generated: RedeemCodeRecord[] = data.items || [];
    setLatestGenerated(generated);
    notify('ok', `成功生成 ${generated.length} 张兑换码`);
    fetchCodes();
  };

  const handleExportLatestCsv = () => {
    if (latestGenerated.length === 0) return;
    const header = '兑换码,访问链接,应用,面额/次数,备注\n';
    const rows = latestGenerated
      .map((item) => {
        const url = item.access_url || '';
        const note = (item.batch_note || '').replace(/"/g, '""');
        return `${item.code},${url},${item.app_type},${item.units},"${note}"`;
      })
      .join('\n');
    const blob = new Blob(['\ufeff' + header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `redeem-codes-${codeApp}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRevokeCode = async (code: string) => {
    const res = await apiFetch(`/api/v1/admin/redeem-codes/${code}/revoke`, { method: 'POST' });
    if (res.ok) {
      notify('ok', `已作废兑换码 ${code}`);
      fetchCodes();
    }
  };

  const handleReleaseCode = async (code: string) => {
    if (!window.confirm(`确认将卡滞的兑换码 ${code} 释放回「未使用」状态？`)) return;
    const res = await apiFetch(`/api/v1/admin/redeem-codes/${code}/release`, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify('err', data.detail || '释放失败');
      return;
    }
    notify('ok', `已释放兑换码 ${code} 回未使用状态`);
    fetchCodes();
  };

  const handleExportAllCodesCsv = async () => {
    setExportingCodes(true);
    try {
      const params = new URLSearchParams();
      if (codeFilterApp) params.set('app_type', codeFilterApp);
      if (codeFilterStatus) params.set('status', codeFilterStatus);
      const qs = params.toString();
      const res = await apiFetch(`/api/v1/admin/redeem-codes/export${qs ? `?${qs}` : ''}`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || '导出台账失败');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `redeem-codes-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      notify('ok', '已导出全量兑换码台账 CSV');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : '导出台账失败');
    } finally {
      setExportingCodes(false);
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    if (!window.confirm(`确认删除任务 ${taskId} 及其磁盘文件？`)) return;
    const res = await apiFetch(`/api/v1/admin/tasks/${taskId}`, { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify('err', data.detail || '删除失败');
      return;
    }
    notify('ok', `已删除任务，释放空间 ${formatMB(data.freed_bytes || 0)}`);
    fetchTasks();
    fetchOverview();
  };

  const handleBatchCleanup = async (payload: { status?: 'failed'; older_than_days?: number }, label: string) => {
    if (!window.confirm(`确认执行「${label}」？相关磁盘模型和音频将被永久清理。`)) return;
    const res = await apiFetch('/api/v1/admin/tasks/batch-cleanup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify('err', data.detail || '清理失败');
      return;
    }
    notify('ok', `清理完成：移除 ${data.deleted_count} 条任务，释放 ${formatMB(data.freed_bytes || 0)}`);
    fetchTasks();
    fetchOverview();
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-300 flex items-center justify-center text-sm">
        正在检查管理员会话...
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
        <form
          onSubmit={handleAdminLogin}
          className="w-full max-w-sm rounded-3xl bg-slate-900 border border-slate-800 p-6 space-y-4 shadow-2xl"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-amber-500 to-orange-500 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="text-base font-bold text-white">运营管理后台</h1>
              <p className="text-xs text-slate-400">份数配额设置 · 账户 · 数据管理</p>
            </div>
          </div>

          {user && user.role !== 'admin' && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 text-xs text-amber-200 flex items-center justify-between">
              <span>当前登录账号 @{user.username} 非管理员</span>
              <button type="button" onClick={logout} className="underline">
                退出
              </button>
            </div>
          )}

          <label className="block space-y-1">
            <span className="text-xs text-slate-300">管理员账号</span>
            <input
              type="text"
              required
              value={loginUser}
              onChange={(e) => setLoginUser(e.target.value)}
              className="w-full rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-xs text-white"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-slate-300">管理员密码</span>
            <input
              type="password"
              required
              value={loginPass}
              onChange={(e) => setLoginPass(e.target.value)}
              placeholder="默认可在 backend/.env 中查看或修改"
              className="w-full rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-xs text-white"
            />
          </label>
          {loginErr && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-300">
              {loginErr}
            </div>
          )}
          <button
            type="submit"
            disabled={loggingIn}
            className="w-full py-2.5 rounded-xl bg-gradient-to-r from-indigo-500 to-cyan-500 text-white text-xs font-semibold"
          >
            {loggingIn ? '登录中...' : '登录管理后台'}
          </button>
          <div className="text-center">
            <a href="/index.html" className="text-xs text-slate-400 hover:text-slate-200">
              返回 H5 应用入口
            </a>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* 顶栏 */}
      <header className="sticky top-0 z-20 bg-slate-900/95 backdrop-blur border-b border-slate-800 px-4 md:px-8 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-amber-500 to-orange-500 flex items-center justify-center">
            <ShieldCheck className="w-4 h-4 text-white" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-white">AI 创作工坊 · 运营管理后台</h1>
            <p className="text-[11px] text-slate-400">当前管理员：@{user?.username}</p>
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <a href="/3d.html" className="px-2.5 py-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-white">
            3D 工坊
          </a>
          <a href="/music.html" className="px-2.5 py-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-white">
            音乐工坊
          </a>
          <button
            type="button"
            onClick={logout}
            className="px-2.5 py-1.5 rounded-lg bg-rose-500/15 text-rose-300 inline-flex items-center gap-1"
          >
            <LogOut className="w-3.5 h-3.5" />
            退出
          </button>
        </div>
      </header>

      <div className="max-w-6xl mx-auto px-4 md:px-8 py-6 space-y-6">
        {toast && (
          <div
            className={`rounded-xl px-4 py-2.5 text-xs flex items-center gap-2 border ${
              toast.type === 'ok'
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-200'
                : 'bg-rose-500/15 border-rose-500/30 text-rose-200'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{toast.text}</span>
          </div>
        )}

        {/* 导航 Tabs */}
        <nav className="flex flex-wrap gap-2">
          {[
            { id: 'overview' as const, label: '总览仪表盘', icon: BarChart3 },
            { id: 'quota' as const, label: '份数配额设置', icon: Settings },
            { id: 'users' as const, label: '账户与充值', icon: Users },
            { id: 'redeem' as const, label: '兑换码管理', icon: Ticket },
            { id: 'tasks' as const, label: '作品与数据清理', icon: Database },
            { id: 'ledger' as const, label: '用量流水与对接', icon: History },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                  tab === item.id
                    ? 'bg-indigo-500 text-white shadow-lg shadow-indigo-500/20'
                    : 'bg-slate-900 border border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Tab 1: 总览 */}
        {tab === 'overview' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">平台运行概览</h2>
              <button
                type="button"
                onClick={fetchOverview}
                className="text-xs text-slate-400 hover:text-white inline-flex items-center gap-1"
              >
                <RefreshCw className="w-3.5 h-3.5" /> 刷新
              </button>
            </div>
            {overview && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4">
                  <p className="text-xs text-slate-400">注册用户数（启用中）</p>
                  <p className="text-2xl font-bold text-white mt-1">
                    {overview.total_users}
                    <span className="text-xs font-normal text-emerald-400 ml-1.5">
                      ({overview.active_users} 正常)
                    </span>
                  </p>
                </div>
                <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4">
                  <p className="text-xs text-slate-400">3D 生成任务（快速 / 高精）</p>
                  <p className="text-2xl font-bold text-indigo-300 mt-1">
                    {overview.breakdown.model3d_total}
                    <span className="text-xs font-normal text-slate-400 ml-1.5">
                      ({overview.breakdown.model3d_fast} / {overview.breakdown.model3d_pro})
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    净消耗 {formatUnits(overview.net_consumed_units['3d'])} 份
                  </p>
                </div>
                <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4">
                  <p className="text-xs text-slate-400">AI 音乐任务（纯音乐 / 带歌词）</p>
                  <p className="text-2xl font-bold text-fuchsia-300 mt-1">
                    {overview.breakdown.music_total}
                    <span className="text-xs font-normal text-slate-400 ml-1.5">
                      ({overview.breakdown.music_instrumental} / {overview.breakdown.music_vocal})
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    净消耗 {formatUnits(overview.net_consumed_units.music)} 份
                  </p>
                </div>
                <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4">
                  <p className="text-xs text-slate-400 flex items-center gap-1">
                    <HardDrive className="w-3.5 h-3.5" /> 媒体磁盘占用
                  </p>
                  <p className="text-2xl font-bold text-cyan-300 mt-1">
                    {formatMB(overview.storage_bytes)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    今日任务 {overview.today_tasks} · 失败 {overview.breakdown.failed_total}
                  </p>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tab 2: 份数配额设置 */}
        {tab === 'quota' && settingsForm && (
          <form onSubmit={handleSaveSettings} className="space-y-5">
            <div className="grid md:grid-cols-2 gap-4">
              {/* AI 音乐工坊 */}
              <div className="rounded-2xl bg-slate-900 border border-fuchsia-500/30 p-5 space-y-4">
                <div className="flex items-center gap-2">
                  <Music className="w-4 h-4 text-fuchsia-400" />
                  <h3 className="text-sm font-semibold text-white">AI 音乐工坊 · 1 份可生成条数</h3>
                </div>
                <label className="block space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">纯音乐（1 份可生成条数）</span>
                    <span className="text-fuchsia-300">
                      单条消耗 {formatUnitCost(settingsForm.music_instrumental_per_unit)} 份
                    </span>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={settingsForm.music_instrumental_per_unit}
                    onChange={(e) =>
                      setSettingsForm({
                        ...settingsForm,
                        music_instrumental_per_unit: Number(e.target.value),
                      })
                    }
                    className="w-full rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
                  />
                </label>

                <label className="block space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">带歌词歌曲（1 份可生成条数）</span>
                    <span className="text-fuchsia-300">
                      单条消耗 {formatUnitCost(settingsForm.music_vocal_per_unit)} 份
                    </span>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={settingsForm.music_vocal_per_unit}
                    onChange={(e) =>
                      setSettingsForm({
                        ...settingsForm,
                        music_vocal_per_unit: Number(e.target.value),
                      })
                    }
                    className="w-full rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
                  />
                </label>
              </div>

              {/* 3D 模型工坊 */}
              <div className="rounded-2xl bg-slate-900 border border-indigo-500/30 p-5 space-y-4">
                <div className="flex items-center gap-2">
                  <Box className="w-4 h-4 text-indigo-400" />
                  <h3 className="text-sm font-semibold text-white">三视图转 3D 工坊 · 1 份可生成个数</h3>
                </div>
                <label className="block space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">快速模式（1 份可生成个数）</span>
                    <span className="text-indigo-300">
                      单个消耗 {formatUnitCost(settingsForm.model3d_fast_per_unit)} 份
                    </span>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={settingsForm.model3d_fast_per_unit}
                    onChange={(e) =>
                      setSettingsForm({
                        ...settingsForm,
                        model3d_fast_per_unit: Number(e.target.value),
                      })
                    }
                    className="w-full rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
                  />
                </label>

                <label className="block space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">高精模式（1 份可生成个数）</span>
                    <span className="text-indigo-300">
                      单个消耗 {formatUnitCost(settingsForm.model3d_pro_per_unit)} 份
                    </span>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={settingsForm.model3d_pro_per_unit}
                    onChange={(e) =>
                      setSettingsForm({
                        ...settingsForm,
                        model3d_pro_per_unit: Number(e.target.value),
                      })
                    }
                    className="w-full rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
                  />
                </label>
              </div>
            </div>

            {/* 注册策略与新手体验份数 */}
            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-5 grid md:grid-cols-3 gap-4 items-end">
              <label className="block space-y-1.5">
                <span className="text-xs text-slate-300">新用户注册赠送 3D 份数</span>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={settingsForm.register_bonus_3d_units}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      register_bonus_3d_units: Number(e.target.value),
                    })
                  }
                  className="w-full rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs text-slate-300">新用户注册赠送音乐份数</span>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={settingsForm.register_bonus_music_units}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      register_bonus_music_units: Number(e.target.value),
                    })
                  }
                  className="w-full rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
                />
              </label>
              <label className="flex items-center justify-between rounded-xl bg-slate-800/70 border border-slate-700 px-3 py-2.5 cursor-pointer">
                <span className="text-xs text-slate-200">允许前台自主注册</span>
                <input
                  type="checkbox"
                  checked={settingsForm.allow_public_register}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      allow_public_register: e.target.checked,
                    })
                  }
                  className="w-4 h-4 accent-indigo-500"
                />
              </label>
            </div>

            <button
              type="submit"
              disabled={savingSettings}
              className="px-6 py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-semibold"
            >
              {savingSettings ? '保存中...' : '保存配额设置'}
            </button>
          </form>
        )}

        {/* Tab 3: 用户与充值 */}
        {tab === 'users' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 flex-1 max-w-sm">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={userQuery}
                    onChange={(e) => setUserQuery(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && fetchUsers()}
                    placeholder="搜索用户名 / 昵称 / 手机号"
                    className="w-full rounded-xl bg-slate-900 border border-slate-800 pl-8 pr-3 py-2 text-xs text-white"
                  />
                </div>
                <button
                  type="button"
                  onClick={fetchUsers}
                  className="px-3 py-2 rounded-xl bg-slate-800 text-xs text-slate-200"
                >
                  查询
                </button>
              </div>
              <button
                type="button"
                onClick={() => setNewUserOpen((v) => !v)}
                className="px-3.5 py-2 rounded-xl bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <UserPlus className="w-3.5 h-3.5" />
                新建账户
              </button>
            </div>

            {newUserOpen && (
              <form
                onSubmit={handleCreateUser}
                className="rounded-2xl bg-slate-900 border border-indigo-500/30 p-4 grid md:grid-cols-6 gap-3 items-end"
              >
                <input
                  type="text"
                  required
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  placeholder="用户名"
                  className="rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-xs text-white"
                />
                <input
                  type="password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="初始密码 (>=6位)"
                  className="rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-xs text-white"
                />
                <input
                  type="text"
                  value={newNickname}
                  onChange={(e) => setNewNickname(e.target.value)}
                  placeholder="昵称（可选）"
                  className="rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-xs text-white"
                />
                <input
                  type="number"
                  step="0.1"
                  value={newInit3d}
                  onChange={(e) => setNewInit3d(e.target.value)}
                  placeholder="初始 3D 份数"
                  className="rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-xs text-white"
                />
                <input
                  type="number"
                  step="0.1"
                  value={newInitMusic}
                  onChange={(e) => setNewInitMusic(e.target.value)}
                  placeholder="初始音乐份数"
                  className="rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-xs text-white"
                />
                <button
                  type="submit"
                  className="py-2 rounded-xl bg-indigo-500 text-white text-xs font-semibold"
                >
                  确认创建
                </button>
              </form>
            )}

            <div className="overflow-x-auto rounded-2xl bg-slate-900 border border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-800/70 text-slate-400">
                  <tr>
                    <th className="px-4 py-3">用户</th>
                    <th className="px-4 py-3">角色 / 状态</th>
                    <th className="px-4 py-3">3D 份数（约可生成）</th>
                    <th className="px-4 py-3">音乐份数（约可生成）</th>
                    <th className="px-4 py-3">任务数</th>
                    <th className="px-4 py-3">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-800/30">
                      <td className="px-4 py-3">
                        <p className="font-medium text-white">{u.nickname}</p>
                        <p className="text-[11px] text-slate-400">
                          @{u.username} {u.external_platform_uid ? `· 平台:${u.external_platform_uid}` : ''}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-full mr-1 ${
                            u.role === 'admin' ? 'bg-amber-500/20 text-amber-300' : 'bg-slate-800 text-slate-300'
                          }`}
                        >
                          {u.role === 'admin' ? '管理员' : '普通用户'}
                        </span>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-full ${
                            u.status === 'active'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-rose-500/15 text-rose-300'
                          }`}
                        >
                          {u.status === 'active' ? '正常' : '已停用'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-indigo-300">{formatUnits(u.model3d_units)} 份</p>
                        <p className="text-[10px] text-slate-500">
                          快 {u.remaining.model3d_fast} / 精 {u.remaining.model3d_pro}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-fuchsia-300">{formatUnits(u.music_units)} 份</p>
                        <p className="text-[10px] text-slate-500">
                          纯 {u.remaining.music_instrumental} / 词 {u.remaining.music_vocal}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-slate-300">{u.task_count}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setAdjustTarget(u);
                              setAdjustDelta('1');
                              setAdjustRemark('管理员后台充值');
                            }}
                            className="px-2.5 py-1 rounded-lg bg-cyan-500/15 text-cyan-300 hover:bg-cyan-500/25 inline-flex items-center gap-1"
                          >
                            <Coins className="w-3 h-3" /> 调份数
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleUserStatus(u)}
                            className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 hover:text-white"
                          >
                            {u.status === 'active' ? '停用' : '启用'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleResetPassword(u)}
                            className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 hover:text-white"
                          >
                            重置密码
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab 4: 兑换码管理 */}
        {tab === 'redeem' && (
          <div className="space-y-4">
            <form
              onSubmit={handleGenerateCodes}
              className="rounded-2xl bg-slate-900 border border-slate-800 p-4 grid md:grid-cols-5 gap-3 items-end"
            >
              <label className="block space-y-1">
                <span className="text-xs text-slate-300">适用应用</span>
                <select
                  value={codeApp}
                  onChange={(e) => {
                    const next = e.target.value as AppType;
                    setCodeApp(next);
                    if (next === 'music') setCodeUnits('1');
                  }}
                  className="w-full rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-xs text-white"
                >
                  <option value="music">AI 音乐工坊（一码一曲直达）</option>
                  <option value="3d">3D 模型工坊</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-slate-300">
                  {codeApp === 'music' ? '单码次数（1=1首歌）' : '单码面额（份数）'}
                </span>
                <input
                  type="number"
                  step={codeApp === 'music' ? '1' : '0.1'}
                  min={codeApp === 'music' ? '1' : '0.1'}
                  required
                  value={codeUnits}
                  onChange={(e) => setCodeUnits(e.target.value)}
                  className="w-full rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-xs text-white"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-slate-300">生成数量（最多 500 张）</span>
                <input
                  type="number"
                  min="1"
                  max="500"
                  required
                  value={codeCount}
                  onChange={(e) => setCodeCount(e.target.value)}
                  className="w-full rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-xs text-white"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-slate-300">批次备注</span>
                <input
                  type="text"
                  value={codeNote}
                  onChange={(e) => setCodeNote(e.target.value)}
                  placeholder="例如：首期体验包"
                  className="w-full rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-xs text-white"
                />
              </label>
              <button
                type="submit"
                className="py-2 rounded-xl bg-indigo-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> 批量生成卡密
              </button>
            </form>

            {latestGenerated.length > 0 && (
              <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/30 p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-emerald-200">
                    新生成的兑换码（共 {latestGenerated.length} 张，可直接复制链接或导出给算粒平台）
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(latestGenerated.map((x) => x.code).join('\n'));
                        notify('ok', '已复制全部兑换码');
                      }}
                      className="text-xs px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-200 inline-flex items-center gap-1"
                    >
                      <Copy className="w-3 h-3" /> 复制兑换码
                    </button>
                    {latestGenerated.some((x) => x.access_url) && (
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(
                            latestGenerated.map((x) => x.access_url || x.code).join('\n')
                          );
                          notify('ok', '已复制全部直达链接');
                        }}
                        className="text-xs px-2.5 py-1 rounded-lg bg-fuchsia-500/20 text-fuchsia-200 inline-flex items-center gap-1"
                      >
                        <ExternalLink className="w-3 h-3" /> 复制直达链接
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleExportLatestCsv}
                      className="text-xs px-2.5 py-1 rounded-lg bg-slate-800 text-slate-200 border border-slate-700 inline-flex items-center gap-1"
                    >
                      <Download className="w-3 h-3" /> 导出 CSV
                    </button>
                  </div>
                </div>
                <pre className="text-xs text-emerald-100 font-mono whitespace-pre-wrap max-h-64 overflow-y-auto">
                  {latestGenerated
                    .map((x) => (x.access_url ? `${x.code}  →  ${x.access_url}` : x.code))
                    .join('\n')}
                </pre>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={codeFilterApp}
                  onChange={(e) => setCodeFilterApp(e.target.value)}
                  className="rounded-xl bg-slate-900 border border-slate-800 px-3 py-2 text-xs text-slate-200"
                >
                  <option value="">全部应用</option>
                  <option value="music">AI 音乐</option>
                  <option value="3d">3D 模型</option>
                </select>
                <select
                  value={codeFilterStatus}
                  onChange={(e) => setCodeFilterStatus(e.target.value)}
                  className="rounded-xl bg-slate-900 border border-slate-800 px-3 py-2 text-xs text-slate-200"
                >
                  <option value="">全部状态</option>
                  <option value="unused">未使用</option>
                  <option value="in_use">生成中</option>
                  <option value="used">已核销</option>
                  <option value="revoked">已作废</option>
                </select>
                <button
                  type="button"
                  onClick={fetchCodes}
                  className="px-3 py-2 rounded-xl bg-slate-800 text-xs text-slate-200 inline-flex items-center gap-1"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> 刷新
                </button>
              </div>
              <button
                type="button"
                disabled={exportingCodes}
                onClick={handleExportAllCodesCsv}
                className="px-3.5 py-2 rounded-xl bg-emerald-500/20 text-emerald-200 border border-emerald-500/30 hover:bg-emerald-500/30 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                {exportingCodes ? '导出中...' : '导出全量台账 CSV'}
              </button>
            </div>

            <div className="overflow-x-auto rounded-2xl bg-slate-900 border border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-800/70 text-slate-400">
                  <tr>
                    <th className="px-4 py-3">兑换码</th>
                    <th className="px-4 py-3">应用</th>
                    <th className="px-4 py-3">面额</th>
                    <th className="px-4 py-3">状态 / 使用人</th>
                    <th className="px-4 py-3">备注</th>
                    <th className="px-4 py-3">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {codes.map((c) => (
                    <tr key={c.code}>
                      <td className="px-4 py-2.5 font-mono text-white">{c.code}</td>
                      <td className="px-4 py-2.5">
                        {c.app_type === '3d' ? '3D 模型' : 'AI 音乐'}
                      </td>
                      <td className="px-4 py-2.5 text-cyan-300 font-semibold">{formatUnits(c.units)} 份</td>
                      <td className="px-4 py-2.5">
                        {c.status === 'unused' ? (
                          <span className="text-emerald-300">未使用</span>
                        ) : c.status === 'in_use' ? (
                          <span className="text-amber-300">生成中 ({c.task_id})</span>
                        ) : c.status === 'used' ? (
                          <span className="text-slate-400">
                            已核销 ({c.task_id || c.used_by_username || c.used_by})
                          </span>
                        ) : (
                          <span className="text-rose-300">已作废</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-slate-400">{c.batch_note || '-'}</td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-3">
                          {c.access_url && (
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(c.access_url!);
                                notify('ok', `已复制 ${c.code} 的直达链接`);
                              }}
                              className="text-fuchsia-300 hover:underline inline-flex items-center gap-1"
                            >
                              <Copy className="w-3 h-3" /> 复制链接
                            </button>
                          )}
                          {c.status === 'unused' && (
                            <button
                              type="button"
                              onClick={() => handleRevokeCode(c.code)}
                              className="text-rose-300 hover:underline inline-flex items-center gap-1"
                            >
                              <Ban className="w-3 h-3" /> 作废
                            </button>
                          )}
                          {c.status === 'in_use' && c.app_type === 'music' && (
                            <button
                              type="button"
                              onClick={() => handleReleaseCode(c.code)}
                              className="text-amber-300 hover:underline inline-flex items-center gap-1"
                            >
                              <RefreshCw className="w-3 h-3" /> 释放回未使用
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab 5: 作品与数据清理 */}
        {tab === 'tasks' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={taskTypeFilter}
                  onChange={(e) => setTaskTypeFilter(e.target.value)}
                  className="rounded-xl bg-slate-900 border border-slate-800 px-3 py-2 text-xs text-white"
                >
                  <option value="">全部应用</option>
                  <option value="3d">3D 模型</option>
                  <option value="music">AI 音乐</option>
                </select>
                <select
                  value={taskStatusFilter}
                  onChange={(e) => setTaskStatusFilter(e.target.value)}
                  className="rounded-xl bg-slate-900 border border-slate-800 px-3 py-2 text-xs text-white"
                >
                  <option value="">全部状态</option>
                  <option value="succeeded">成功</option>
                  <option value="failed">失败</option>
                  <option value="generating">生成中</option>
                </select>
                <input
                  type="text"
                  value={taskQuery}
                  onChange={(e) => setTaskQuery(e.target.value)}
                  placeholder="搜索任务ID / 作品名 / 用户名"
                  className="rounded-xl bg-slate-900 border border-slate-800 px-3 py-2 text-xs text-white"
                />
                <button
                  type="button"
                  onClick={fetchTasks}
                  className="px-3 py-2 rounded-xl bg-slate-800 text-xs text-white"
                >
                  筛选
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleBatchCleanup({ status: 'failed' }, '清理全部失败任务')}
                  className="px-3 py-2 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs"
                >
                  清理全部失败任务
                </button>
                <button
                  type="button"
                  onClick={() => handleBatchCleanup({ older_than_days: 30 }, '清理 30 天前历史作品')}
                  className="px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-200 text-xs"
                >
                  清理 30 天前作品
                </button>
              </div>
            </div>

            <div className="overflow-x-auto rounded-2xl bg-slate-900 border border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-800/70 text-slate-400">
                  <tr>
                    <th className="px-4 py-3">任务 ID / 作品</th>
                    <th className="px-4 py-3">用户</th>
                    <th className="px-4 py-3">类型与规格</th>
                    <th className="px-4 py-3">计费</th>
                    <th className="px-4 py-3">状态</th>
                    <th className="px-4 py-3">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {tasks.map((t) => {
                    const titleText =
                      (t.result?.title as string) || (t.input?.title as string) || t.task_id;
                    const downloadUrl =
                      (t.result?.glb_url as string) || (t.result?.lossless_url as string);
                    return (
                      <tr key={t.task_id}>
                        <td className="px-4 py-2.5">
                          <p className="font-medium text-white max-w-[220px] truncate">{titleText}</p>
                          <p className="text-[10px] text-slate-500 font-mono">{t.task_id}</p>
                        </td>
                        <td className="px-4 py-2.5 text-slate-300">
                          {t.username ? `@${t.username}` : '匿名历史'}
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-200">
                            {t.type === '3d'
                              ? t.sub_type === 'pro'
                                ? '3D · 高精'
                                : '3D · 快速'
                              : t.sub_type === 'instrumental'
                                ? '音乐 · 纯音乐'
                                : '音乐 · 带歌词'}
                          </span>
                        </td>
                        <td className="px-4 py-2.5">
                          {t.cost_units ? (
                            <span className={t.refunded ? 'text-amber-300' : 'text-slate-200'}>
                              {formatUnits(t.cost_units)} 份{t.refunded ? ' (已退还)' : ''}
                            </span>
                          ) : (
                            '-'
                          )}
                        </td>
                        <td className="px-4 py-2.5">
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded-full ${
                              t.status === 'succeeded'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : t.status === 'failed'
                                  ? 'bg-rose-500/15 text-rose-300'
                                  : 'bg-indigo-500/15 text-indigo-300'
                            }`}
                          >
                            {t.status}
                          </span>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2">
                            {downloadUrl && (
                              <a
                                href={downloadUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="text-cyan-300 hover:underline inline-flex items-center gap-0.5"
                              >
                                <ExternalLink className="w-3 h-3" /> 下载
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDeleteTask(t.task_id)}
                              className="text-rose-300 hover:underline inline-flex items-center gap-0.5"
                            >
                              <Trash2 className="w-3 h-3" /> 删除
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab 6: 用量流水与算力平台对接 */}
        {tab === 'ledger' && (
          <div className="space-y-5">
            <div className="rounded-2xl bg-slate-900 border border-indigo-500/30 p-4 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-300">
                <KeyRound className="w-4 h-4" />
                <span>算力平台（h5-suanli.hnicae.com）上架对接接口说明</span>
              </div>
              <p className="text-[11px] text-slate-300 leading-relaxed">
                在 <code>backend/.env</code> 中设置 <code>PLATFORM_API_KEY</code> 后，平台下单购买份数或免登跳转时可携带请求头 <code>X-Platform-Key</code> 调用以下标准接口（支持按 <code>order_no</code> 幂等发份）：
              </p>
              <div className="grid md:grid-cols-2 gap-3 text-[11px] font-mono text-slate-300">
                <div className="rounded-xl bg-slate-950 p-3 border border-slate-800">
                  <p className="text-cyan-300 font-semibold mb-1">1) 购买发份回调 POST /api/v1/platform/grant</p>
                  <pre className="whitespace-pre-wrap">{`{
  "external_user_id": "plat_u1001",
  "app_type": "3d", // 或 "music"
  "units": 10,
  "order_no": "ORD20261201001"
}`}</pre>
                </div>
                <div className="rounded-xl bg-slate-950 p-3 border border-slate-800">
                  <p className="text-cyan-300 font-semibold mb-1">2) 免登直达 POST /api/v1/platform/sso</p>
                  <pre className="whitespace-pre-wrap">{`{
  "external_user_id": "plat_u1001",
  "nickname": "平台用户"
}
-> 返回 urls.model3d / urls.music`}</pre>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={ledgerAppFilter}
                onChange={(e) => setLedgerAppFilter(e.target.value)}
                className="rounded-xl bg-slate-900 border border-slate-800 px-3 py-2 text-xs text-white"
              >
                <option value="">全部应用</option>
                <option value="3d">3D 模型</option>
                <option value="music">AI 音乐</option>
              </select>
              <button
                type="button"
                onClick={fetchLedger}
                className="px-3 py-2 rounded-xl bg-slate-800 text-xs text-white"
              >
                刷新流水
              </button>
            </div>

            <div className="overflow-x-auto rounded-2xl bg-slate-900 border border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-800/70 text-slate-400">
                  <tr>
                    <th className="px-4 py-3">用户</th>
                    <th className="px-4 py-3">应用 / 动作</th>
                    <th className="px-4 py-3">份数变动</th>
                    <th className="px-4 py-3">变动后余额</th>
                    <th className="px-4 py-3">备注</th>
                    <th className="px-4 py-3">时间</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {ledger.map((l) => (
                    <tr key={l.id}>
                      <td className="px-4 py-2.5 text-white">@{l.username || l.user_id}</td>
                      <td className="px-4 py-2.5">
                        <span className="mr-1 text-slate-400">{l.app_type === '3d' ? '3D' : '音乐'}</span>
                        <span>{ACTION_LABELS[l.action] || l.action}</span>
                      </td>
                      <td
                        className={`px-4 py-2.5 font-semibold ${
                          l.delta_units >= 0 ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {l.delta_units >= 0 ? `+${formatUnits(l.delta_units)}` : formatUnits(l.delta_units)} 份
                      </td>
                      <td className="px-4 py-2.5 text-slate-300">{formatUnits(l.balance_after_units)} 份</td>
                      <td className="px-4 py-2.5 text-slate-400">{l.remark}</td>
                      <td className="px-4 py-2.5 text-slate-500">{l.created_at.slice(0, 19).replace('T', ' ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* 调账弹窗 */}
      {adjustTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleAdjustUnits}
            className="w-full max-w-sm rounded-3xl bg-slate-900 border border-slate-700 p-5 space-y-3.5"
          >
            <h3 className="text-sm font-semibold text-white">
              调整 @{adjustTarget.username} 的份数余额
            </h3>
            <label className="block space-y-1">
              <span className="text-xs text-slate-300">选择应用钱包</span>
              <select
                value={adjustApp}
                onChange={(e) => setAdjustApp(e.target.value as AppType)}
                className="w-full rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-xs text-white"
              >
                <option value="3d">3D 模型工坊（当前 {formatUnits(adjustTarget.model3d_units)} 份）</option>
                <option value="music">AI 音乐工坊（当前 {formatUnits(adjustTarget.music_units)} 份）</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-slate-300">增减份数（正数为充值，负数为扣减）</span>
              <input
                type="number"
                step="0.01"
                required
                value={adjustDelta}
                onChange={(e) => setAdjustDelta(e.target.value)}
                className="w-full rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-xs text-white"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-slate-300">调账说明</span>
              <input
                type="text"
                value={adjustRemark}
                onChange={(e) => setAdjustRemark(e.target.value)}
                className="w-full rounded-xl bg-slate-800 border border-slate-700 px-3 py-2 text-xs text-white"
              />
            </label>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="flex-1 py-2 rounded-xl bg-slate-800 text-xs text-slate-300"
              >
                取消
              </button>
              <button
                type="submit"
                className="flex-1 py-2 rounded-xl bg-indigo-500 text-white text-xs font-semibold"
              >
                确认调整
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
