import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Clock,
  Download,
  HelpCircle,
  KeyRound,
  Loader2,
  Music,
  RefreshCw,
  Sparkles,
  Ticket,
} from 'lucide-react';
import AppIntroModal from '../../shared/AppIntroModal';
import type { MusicPassInfo, MusicResult } from '../../shared/types';
import { useTaskPolling } from '../../shared/useTaskPolling';
import LyricsSyncPanel from './LyricsSyncPanel';
import OnboardingGuide, { type GuideStep } from './OnboardingGuide';
import WaveformPlayer, { type PlaybackState } from './WaveformPlayer';

const QUICK_PROMPTS = [
  '雨夜咖啡馆的慵懒爵士抒情歌',
  '夏日海边微风的治愈系民谣歌曲',
  '霓虹街头的动感赛博流行歌曲',
  '烟雨江南古镇的国风笛箫抒情曲',
  '深夜独自开车听的复古合成器流行',
  '毕业季校园操场的温暖青春摇滚',
  '晨光书房伴读的轻柔钢琴 Lo-Fi',
  '史诗感星际航行的交响电影配乐',
  '周末市集漫步的轻快甜美原声流行',
  'Midnight city drive, dreamy 80s synthwave pop with warm female vocals',
  'Cozy rainy morning acoustic indie folk ballad, soft fingerpicked guitar',
  'Upbeat summer rooftop disco-funk pop groove, catchy chorus',
  'Emotional cinematic pop-rock anthem with soaring electric guitar and strings',
];

const DEFAULT_PROMPT = '雨夜咖啡馆的慵懒爵士抒情歌';
const MAX_PROMPT_LENGTH = 500;
const ONBOARDING_STORAGE_KEY = 'music_onboarding_v1_done';
const LAST_CODE_STORAGE_KEY = 'music_last_code_v1';
const PASS_CACHE_STORAGE_KEY = 'music_pass_cache_v1';
const CACHE_TASK_TTL_MS = 24 * 60 * 60 * 1000;

interface CachedPassState {
  task_id?: string | null;
  prompt?: string;
  instrumental?: boolean;
  updated_at: number;
}

function readLastCode(): string {
  try {
    return (localStorage.getItem(LAST_CODE_STORAGE_KEY) || '').trim().toUpperCase();
  } catch {
    return '';
  }
}

function saveLastCode(code: string): void {
  try {
    if (code) localStorage.setItem(LAST_CODE_STORAGE_KEY, code);
  } catch {
    // 忽略无痕模式或存储配额限制
  }
}

function readPassCacheMap(): Record<string, CachedPassState> {
  try {
    const raw = localStorage.getItem(PASS_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function getCachedPassState(code: string): CachedPassState | null {
  if (!code) return null;
  const map = readPassCacheMap();
  return map[code] || null;
}

function upsertCachedPassState(code: string, patch: Partial<CachedPassState>): void {
  if (!code) return;
  try {
    const map = readPassCacheMap();
    const prev = map[code] || { updated_at: Date.now() };
    map[code] = { ...prev, ...patch, updated_at: Date.now() };
    const entries = Object.entries(map)
      .sort((a, b) => (b[1]?.updated_at || 0) - (a[1]?.updated_at || 0))
      .slice(0, 20);
    localStorage.setItem(PASS_CACHE_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // 忽略本地存储异常
  }
}

function getFreshCachedTaskId(code: string): string | null {
  const cached = getCachedPassState(code);
  if (!cached?.task_id) return null;
  if (Date.now() - (cached.updated_at || 0) > CACHE_TASK_TTL_MS) return null;
  return cached.task_id;
}

function removeCachedPassState(code: string): void {
  if (!code) return;
  try {
    const map = readPassCacheMap();
    if (!(code in map)) return;
    delete map[code];
    localStorage.setItem(PASS_CACHE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // 忽略本地存储异常
  }
}

function PassStatusBadge({ status }: { status: MusicPassInfo['status'] }) {
  if (status === 'unused') {
    return (
      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px]">
        有效 · 可生成 1 首
      </span>
    );
  }
  if (status === 'in_use') {
    return (
      <span className="px-1.5 py-0.5 rounded bg-fuchsia-500/15 text-fuchsia-300 text-[10px]">
        正在创作中
      </span>
    );
  }
  if (status === 'used') {
    return (
      <span className="px-1.5 py-0.5 rounded bg-slate-700 text-slate-300 text-[10px]">
        已核销 · 可回听下载
      </span>
    );
  }
  return (
    <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[10px]">
      {status === 'expired' ? '已过期' : '已作废'}
    </span>
  );
}

const GUIDE_STEPS: GuideStep[] = [
  {
    target: 'prompt-area',
    title: '第一步：输入创作灵感',
    description: '用一句话描述你想要的歌曲主题、情绪或场景（例如“雨夜咖啡馆爵士”），也可以直接点击下方示例一键填入。',
  },
  {
    target: 'options-area',
    title: '第二步：选择带歌词人声或纯器乐',
    description: '默认选中「带歌词人声」，自动创作完整歌词并人声演唱；如需纯音乐伴奏，可点右侧切换为「纯器乐伴奏」。',
  },
  {
    target: 'submit-btn',
    title: '第三步：开始生成完整歌曲',
    description: '点击按钮即可开始 AI 创作（大约需要 1 分钟左右）。每个兑换码支持成功生成 1 首完整歌曲，若失败将自动退回额度。',
  },
  {
    target: 'result-area',
    title: '第四步：试听与下载保存',
    description: '生成完成后可在此拖拽波形试听、查看歌词并导出 MP3 音频。注意：音乐素材仅保留 6 个月，请生成后尽快下载保存。',
  },
];

const PROGRESS_STAGES = [
  '正在解析创作灵感...',
  '正在构思旋律与歌词...',
  '正在编曲与人声合成...',
  '正在进行音频母带处理...',
];

function readCodeFromUrl(): string {
  const params = new URLSearchParams(window.location.search);
  return (params.get('code') || '').trim().toUpperCase();
}

export default function MusicApp() {
  const [lockedByUrlCode] = useState<boolean>(() => Boolean(readCodeFromUrl()));
  const [passCode, setPassCode] = useState<string>(() => readCodeFromUrl() || readLastCode());
  const [codeInput, setCodeInput] = useState<string>(() => readCodeFromUrl() || readLastCode());
  const [passInfo, setPassInfo] = useState<MusicPassInfo | null>(null);
  const [passLoading, setPassLoading] = useState(false);
  const [passError, setPassError] = useState<string | null>(null);
  const [showCodeSwitcher, setShowCodeSwitcher] = useState(false);

  const [introModalOpen, setIntroModalOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  const [prompt, setPrompt] = useState(DEFAULT_PROMPT);
  const [instrumental, setInstrumental] = useState(false);

  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [currentTrack, setCurrentTrack] = useState<MusicResult | null>(null);
  const [assetsPurged, setAssetsPurged] = useState(false);
  const loadSeqRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);
  const [playback, setPlayback] = useState<PlaybackState>({
    currentTime: 0,
    duration: 0,
    isPlaying: false,
  });
  const [seekRequest, setSeekRequest] = useState<{ time: number; nonce: number } | null>(null);

  useEffect(() => {
    setPlayback({ currentTime: 0, duration: 0, isPlaying: false });
    setSeekRequest(null);
  }, [currentTrack, passInfo?.task_id]);

  useEffect(() => {
    return () => {
      loadAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!lockedByUrlCode && passCode) {
      saveLastCode(passCode);
    }
  }, [lockedByUrlCode, passCode]);

  useEffect(() => {
    if (!passCode || passInfo?.status !== 'unused') return;
    upsertCachedPassState(passCode, { prompt, instrumental });
  }, [passCode, passInfo?.status, prompt, instrumental]);

  // 客户端平滑进度估算（完全隐藏底层模型名称与技术细节）
  const [displayProgress, setDisplayProgress] = useState(0);
  const [displayStageIndex, setDisplayStageIndex] = useState(0);

  const loadPass = useCallback(async (targetCode: string) => {
    const cleaned = targetCode.trim().toUpperCase();
    const seq = ++loadSeqRef.current;
    loadAbortRef.current?.abort();

    if (!cleaned) {
      loadAbortRef.current = null;
      setPassLoading(false);
      setPassInfo(null);
      setPassError(null);
      setActiveTaskId(null);
      setCurrentTrack(null);
      setAssetsPurged(false);
      return;
    }

    const controller = new AbortController();
    loadAbortRef.current = controller;

    setPassLoading(true);
    setPassError(null);
    try {
      const res = await fetch(`/api/v1/music/pass/${encodeURIComponent(cleaned)}`, {
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (seq !== loadSeqRef.current) return;

      if (!res.ok) {
        setPassInfo(null);
        setActiveTaskId(null);
        setCurrentTrack(null);
        setAssetsPurged(false);
        setPassError(data.detail || '兑换码无效，请核对后重试');
        return;
      }

      const info = data as MusicPassInfo;
      setPassInfo(info);
      setShowCodeSwitcher(false);

      if (info.task) {
        setAssetsPurged(Boolean(info.task.assets_purged));
        if (info.task.status === 'succeeded' && info.task.result) {
          setCurrentTrack(info.task.result);
          setActiveTaskId(null);
        } else if (
          info.status === 'in_use' &&
          info.task.status !== 'failed' &&
          info.task.status !== 'succeeded'
        ) {
          setActiveTaskId(info.task.task_id);
          upsertCachedPassState(cleaned, { task_id: info.task.task_id });
        } else {
          setActiveTaskId(null);
          if (info.status === 'unused') {
            upsertCachedPassState(cleaned, { task_id: null });
          }
        }
      } else {
        setCurrentTrack(null);
        setAssetsPurged(false);
        if (info.status === 'in_use') {
          setActiveTaskId(getFreshCachedTaskId(cleaned));
        } else {
          setActiveTaskId(null);
          if (info.status === 'unused') {
            upsertCachedPassState(cleaned, { task_id: null });
          }
        }
      }

      if (info.status === 'used' || info.status === 'revoked' || info.status === 'expired') {
        removeCachedPassState(cleaned);
      } else if (info.status === 'unused') {
        const cached = getCachedPassState(cleaned);
        if (cached?.prompt && cached.prompt.trim()) {
          setPrompt(cached.prompt);
        } else {
          setPrompt(DEFAULT_PROMPT);
        }
        if (typeof cached?.instrumental === 'boolean') {
          setInstrumental(cached.instrumental);
        } else {
          setInstrumental(false);
        }
      }

      if (
        info.status === 'unused' &&
        localStorage.getItem(ONBOARDING_STORAGE_KEY) !== '1'
      ) {
        setGuideOpen(true);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (seq !== loadSeqRef.current) return;

      const cachedTaskId = getFreshCachedTaskId(cleaned);
      if (cachedTaskId) {
        setActiveTaskId(cachedTaskId);
      }
      setPassError('网络异常，暂时无法校验兑换码，请稍后重试');
    } finally {
      if (seq === loadSeqRef.current) {
        setPassLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (passCode) {
      loadPass(passCode);
    }
  }, [passCode, loadPass]);

  const { task, error: pollError, isPolling } = useTaskPolling<MusicResult>({
    taskId: activeTaskId,
    endpointPrefix: '/api/v1/music/tasks',
    queryString: passCode ? `?code=${encodeURIComponent(passCode)}` : '',
    intervalMs: 2500,
    onSuccess: (completed) => {
      if (activeTaskId && completed.task_id !== activeTaskId) return;
      if (completed.redeem_code && completed.redeem_code.toUpperCase() !== passCode) return;
      if (completed.result) {
        setCurrentTrack(completed.result);
      }
      setAssetsPurged(Boolean(completed.assets_purged));
      setDisplayProgress(100);
      removeCachedPassState(passCode);
      loadPass(passCode);
    },
    onFail: (failed) => {
      if (activeTaskId && failed.task_id !== activeTaskId) return;
      if (failed.redeem_code && failed.redeem_code.toUpperCase() !== passCode) return;
      // 失败后后端已自动释放兑换码，仅清理 task_id 保留草稿并刷新状态
      upsertCachedPassState(passCode, { task_id: null });
      loadPass(passCode);
    },
  });

  const isGenerating = submitting || isPolling;

  useEffect(() => {
    if (!isGenerating) {
      setDisplayProgress(0);
      setDisplayStageIndex(0);
      return;
    }

    const base = Math.max(12, task?.progress ?? 12);
    setDisplayProgress((prev) => Math.max(prev, Math.min(base, 94)));

    const timer = window.setInterval(() => {
      setDisplayProgress((prev) => {
        if (prev >= 94) return 94;
        const step = prev < 45 ? 3 : prev < 75 ? 2 : 1;
        return Math.min(94, prev + step);
      });
    }, 1500);

    return () => window.clearInterval(timer);
  }, [isGenerating, task?.progress]);

  useEffect(() => {
    if (displayProgress < 25) setDisplayStageIndex(0);
    else if (displayProgress < 50) setDisplayStageIndex(1);
    else if (displayProgress < 80) setDisplayStageIndex(2);
    else setDisplayStageIndex(3);
  }, [displayProgress]);

  const applyNewCode = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = codeInput.trim().toUpperCase();
    if (!cleaned) {
      setPassError('请输入有效的兑换码');
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.set('code', cleaned);
    window.history.replaceState({}, '', url.toString());
    setSubmitError(null);
    setPassError(null);
    setActiveTaskId(null);
    setCurrentTrack(null);
    setAssetsPurged(false);
    setPassInfo(null);
    setPrompt(DEFAULT_PROMPT);
    setInstrumental(false);
    if (cleaned === passCode) {
      loadPass(cleaned);
    } else {
      setPassCode(cleaned);
    }
  };

  const handleCloseGuide = () => {
    localStorage.setItem(ONBOARDING_STORAGE_KEY, '1');
    setGuideOpen(false);
  };

  const handleSubmit = async () => {
    if (!passCode || !passInfo || passInfo.status !== 'unused') {
      setSubmitError(
        lockedByUrlCode
          ? '当前兑换码不可用，请确认链接是否有效或联系平台客服'
          : '当前兑换码不可用，请核对或更换新兑换码',
      );
      return;
    }
    if (!prompt.trim()) {
      setSubmitError('请输入你想要的歌曲灵感或场景描述');
      return;
    }
    if (prompt.length > MAX_PROMPT_LENGTH) {
      setSubmitError(`创作灵感最多 ${MAX_PROMPT_LENGTH} 字，当前已超出 ${prompt.length - MAX_PROMPT_LENGTH} 字`);
      return;
    }

    setSubmitError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/v1/music/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: passCode,
          prompt: prompt.trim(),
          instrumental,
          audio_format: 'mp3',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || '提交音乐生成任务失败');
      }
      upsertCachedPassState(passCode, {
        task_id: data.task_id,
        prompt: prompt.trim(),
        instrumental,
      });
      setActiveTaskId(data.task_id);
      setPassInfo((prev) => (prev ? { ...prev, status: 'in_use', task_id: data.task_id } : prev));
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : '提交失败，请稍后重试');
      loadPass(passCode);
    } finally {
      setSubmitting(false);
    }
  };

  const promptTooLong = prompt.length > MAX_PROMPT_LENGTH;
  const canCreate = Boolean(passInfo && passInfo.status === 'unused') && !isGenerating;
  const isInputLocked = !canCreate;
  const canSubmit = canCreate && !promptTooLong;
  const retentionDays = passInfo?.retention_days ?? 180;
  const retentionMonths = Math.max(1, Math.round(retentionDays / 30));

  return (
    <div className="min-h-[max(420px,100vh)] w-full bg-slate-950 flex justify-center overflow-x-hidden">
      <div className="w-full max-w-[1440px] min-h-[max(420px,100vh)] bg-slate-900 text-slate-100 flex flex-col shadow-2xl md:border-x border-slate-800/70">
        {/* 顶部栏 */}
        <header className="sticky top-0 z-20 bg-slate-900/90 backdrop-blur-md border-b border-slate-800 px-4 md:px-6 py-2.5 md:py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-fuchsia-500 to-violet-500 flex items-center justify-center shadow-lg shadow-fuchsia-500/20 shrink-0">
              <Music className="w-4 h-4 text-white" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-semibold truncate">AI 音乐工坊</h1>
              <p className="text-[10.5px] text-slate-400 truncate">一码一曲 · 约 3.5 分钟完整歌曲</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setGuideOpen(true)}
              className="text-[11px] px-2.5 py-1 rounded-full bg-slate-800 text-slate-200 border border-slate-700 hover:border-fuchsia-400 inline-flex items-center gap-1"
            >
              <HelpCircle className="w-3 h-3 text-fuchsia-300" />
              <span>使用指南</span>
            </button>
            <button
              type="button"
              onClick={() => setIntroModalOpen(true)}
              className="text-[11px] px-2.5 py-1 rounded-full bg-fuchsia-500/15 text-fuchsia-300 border border-fuchsia-500/30 hover:bg-fuchsia-500/25 inline-flex items-center gap-1"
            >
              <BookOpen className="w-3 h-3" />
              <span>介绍</span>
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 md:px-6 py-3 md:py-4 pb-6 md:pb-5 flex flex-col gap-3 md:gap-4">
          {/* 兑换码通道状态条 */}
          {lockedByUrlCode ? (
            passLoading && !passInfo ? (
              <div className="rounded-2xl bg-slate-800/60 border border-slate-800 px-3.5 py-3 flex items-center gap-2 text-xs text-slate-300">
                <Loader2 className="w-4 h-4 animate-spin text-fuchsia-400" />
                <span>正在校验兑换码状态...</span>
              </div>
            ) : passError ? (
              <div className="rounded-2xl bg-slate-800/70 border border-rose-500/30 px-3.5 py-3 flex items-center justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-300">
                    <Ticket className="w-3.5 h-3.5 text-fuchsia-400 shrink-0" />
                    <span className="font-mono text-slate-200 truncate">{passCode}</span>
                  </div>
                  <p className="text-[11px] text-rose-300 flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>{passError}</span>
                  </p>
                </div>
                <button
                  type="button"
                  disabled={passLoading}
                  onClick={() => loadPass(passCode)}
                  className="shrink-0 text-[11px] px-2.5 py-1.5 rounded-lg bg-slate-900 text-slate-200 border border-slate-700 hover:border-fuchsia-400 disabled:opacity-50 inline-flex items-center gap-1"
                >
                  <RefreshCw className={`w-3 h-3 ${passLoading ? 'animate-spin' : ''}`} />
                  <span>重试校验</span>
                </button>
              </div>
            ) : passInfo ? (
              <div className="rounded-2xl bg-slate-800/70 border border-slate-700/80 px-3.5 py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium flex-wrap">
                    <Ticket className="w-3.5 h-3.5 text-fuchsia-400 shrink-0" />
                    <span className="font-mono text-slate-200">{passInfo.code}</span>
                    <PassStatusBadge status={passInfo.status} />
                  </div>
                </div>
              </div>
            ) : null
          ) : !passCode || showCodeSwitcher || passError ? (
            <section className="rounded-2xl bg-slate-800/70 border border-fuchsia-500/30 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-fuchsia-400" />
                  <span>输入单曲兑换码开启创作</span>
                </span>
                {passInfo && showCodeSwitcher && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowCodeSwitcher(false);
                      setPassError(null);
                    }}
                    className="text-[11px] text-slate-400 hover:text-white"
                  >
                    取消
                  </button>
                )}
              </div>
              <form onSubmit={applyNewCode} className="flex items-center gap-2">
                <input
                  type="text"
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                  placeholder="例如：MU-ABCD-1234"
                  className="flex-1 rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-fuchsia-400"
                />
                <button
                  type="submit"
                  disabled={passLoading}
                  className="shrink-0 px-3.5 py-2 rounded-xl bg-fuchsia-500 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {passLoading ? '校验中...' : '确认进入'}
                </button>
              </form>
              {passError && (
                <p className="text-[11px] text-rose-300 flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{passError}</span>
                </p>
              )}
              <p className="text-[10.5px] text-slate-400 leading-relaxed">
                在算力平台购买兑换码并点击直达链接，即可自动免登录进入；每个兑换码支持生成 1 首约 3.5 分钟完整歌曲。
              </p>
            </section>
          ) : passLoading && !passInfo ? (
            <div className="rounded-2xl bg-slate-800/60 border border-slate-800 px-3.5 py-3 flex items-center gap-2 text-xs text-slate-300">
              <Loader2 className="w-4 h-4 animate-spin text-fuchsia-400" />
              <span>正在校验兑换码状态...</span>
            </div>
          ) : passInfo ? (
            <div className="rounded-2xl bg-slate-800/70 border border-slate-700/80 px-3.5 py-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] font-medium">
                  <Ticket className="w-3.5 h-3.5 text-fuchsia-400 shrink-0" />
                  <span className="font-mono text-slate-200">{passInfo.code}</span>
                  <PassStatusBadge status={passInfo.status} />
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCodeInput('');
                  setShowCodeSwitcher(true);
                }}
                className="shrink-0 text-[11px] px-2.5 py-1 rounded-lg bg-slate-900 text-slate-300 border border-slate-700 hover:border-fuchsia-400 inline-flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" />
                <span>更换兑换码</span>
              </button>
            </div>
          ) : null}

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 md:gap-5 flex-1 items-stretch">
            <div className="md:col-span-6 lg:col-span-5 flex flex-col gap-3 min-w-0">
              {/* 灵感输入区（仅保留灵感模式，生成约 3.5 分钟完整歌曲） */}
              <section className="rounded-2xl bg-slate-800/40 border border-slate-800 p-3.5 space-y-3">
                <div data-tour="prompt-area" className="space-y-2">
                  <label className="block space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-200">输入你的音乐灵感</span>
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[10px] ${
                            promptTooLong ? 'text-rose-400 font-medium' : 'text-slate-400'
                          }`}
                        >
                          {prompt.length} / {MAX_PROMPT_LENGTH} 字
                        </span>
                        <span className="text-[10px] text-fuchsia-300">自动作词编曲 · 约 3.5 分钟完整版</span>
                      </div>
                    </div>
                    <textarea
                      rows={4}
                      disabled={isInputLocked}
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                      placeholder="例如：雨夜咖啡馆的慵懒爵士抒情歌，温暖治愈"
                      className="w-full rounded-xl bg-slate-900/90 border border-slate-700 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-fuchsia-400 disabled:opacity-60 disabled:cursor-not-allowed"
                    />
                  </label>
                  {promptTooLong && (
                    <p className="text-[11px] text-rose-400">
                      已超出 {prompt.length - MAX_PROMPT_LENGTH} 字，请精简至 {MAX_PROMPT_LENGTH} 字以内后再生成
                    </p>
                  )}

                  <div className="space-y-1.5">
                    <span className="text-[10.5px] text-slate-400 block">灵感示例（点击一键填入）</span>
                    <div className="flex flex-wrap gap-1.5">
                      {QUICK_PROMPTS.map((sample) => (
                        <button
                          key={sample}
                          type="button"
                          disabled={isInputLocked}
                          onClick={() => setPrompt(sample)}
                          className="text-[10px] px-2.5 py-1 rounded-full bg-slate-800 border border-slate-700 text-slate-300 hover:border-fuchsia-400/50 disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          {sample}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* 创作形式：带歌词人声 / 纯器乐伴奏 */}
                <div data-tour="options-area" className="pt-2.5 border-t border-slate-800 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-200">创作形式</span>
                    <span className="text-[10px] text-slate-400">
                      {instrumental ? '仅生成纯器乐伴奏，不含人声歌词' : '将自动创作歌词并由人声演唱'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-900 p-1 border border-slate-700">
                    <button
                      type="button"
                      disabled={isInputLocked}
                      onClick={() => setInstrumental(false)}
                      className={`py-2 rounded-lg text-xs transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
                        !instrumental
                          ? 'bg-fuchsia-500 text-white font-semibold shadow'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      带歌词人声
                    </button>
                    <button
                      type="button"
                      disabled={isInputLocked}
                      onClick={() => setInstrumental(true)}
                      className={`py-2 rounded-lg text-xs transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
                        instrumental
                          ? 'bg-fuchsia-500 text-white font-semibold shadow'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      纯器乐伴奏
                    </button>
                  </div>
                </div>
              </section>

              {(submitError || pollError) && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-300">
                  {submitError || pollError}
                </div>
              )}

              {/* 生成按钮 */}
              <div data-tour="submit-btn" className="space-y-2">
                <button
                  type="button"
                  disabled={!canSubmit}
                  onClick={handleSubmit}
                  className="w-full py-3 rounded-2xl font-semibold text-sm flex items-center justify-center gap-2 transition-all bg-gradient-to-r from-fuchsia-500 to-violet-500 text-white shadow-lg shadow-fuchsia-500/25 disabled:opacity-40 disabled:shadow-none"
                >
                  {isGenerating ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{PROGRESS_STAGES[displayStageIndex]}</span>
                    </>
                  ) : passInfo?.status === 'used' ? (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>本兑换码已完成创作（1 码 1 首）</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" />
                      <span>
                        {instrumental ? '生成约 3.5 分钟纯器乐伴奏' : '生成约 3.5 分钟带歌词完整歌曲'}
                      </span>
                    </>
                  )}
                </button>

                <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3 py-2 flex items-start gap-2 text-[10.5px] text-amber-200/90 leading-relaxed">
                  <Clock className="w-3.5 h-3.5 text-amber-300 shrink-0 mt-0.5" />
                  <span>
                    音乐素材保留 {retentionMonths} 个月，请生成后尽快下载保存。请勿输入违法违规或侵权内容，系统将自动进行合规审核。
                  </span>
                </div>
              </div>

              {/* 创作灵感小贴士：充实左侧底部空间 */}
              <div className="flex-1 flex flex-col justify-between rounded-2xl bg-slate-800/35 border border-slate-800/90 p-3.5 space-y-2.5">
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
                    <Sparkles className="w-3.5 h-3.5 text-fuchsia-400 shrink-0" />
                    <span>创作灵感小贴士</span>
                  </div>
                  <ul className="space-y-1.5 text-[11px] text-slate-400 leading-relaxed">
                    <li>
                      <span className="text-slate-200 font-medium">描述公式：</span>
                      「场景 + 情绪 + 曲风/乐器」，例如「秋日落叶公园的温暖木吉他民谣」或「燃系开场电子摇滚」。
                    </li>
                    <li>
                      <span className="text-slate-200 font-medium">人声与伴奏：</span>
                      想要完整唱词选「带歌词人声」；视频配乐或背景伴奏选「纯器乐伴奏」。
                    </li>
                    <li>
                      <span className="text-slate-200 font-medium">完整编曲：</span>
                      每次生成约 3.5 分钟完整歌曲（含前奏、主歌、副歌与尾声），预计耗时约 1 分钟。
                    </li>
                    <li>
                      <span className="text-slate-200 font-medium">回听与保存：</span>
                      生成后可通过当前链接随时回听与导出 MP3，建议尽快下载本地留存。
                    </li>
                  </ul>
                </div>
              </div>
            </div>

            <div className="md:col-span-6 lg:col-span-7 flex flex-col gap-3 min-w-0">
              {/* 平滑大概进度条（不展示任何模型名称或内部任务参数） */}
              {isGenerating && (
                <div className="rounded-2xl bg-slate-800/70 border border-slate-700 p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-fuchsia-300 font-medium">{PROGRESS_STAGES[displayStageIndex]}</span>
                    <span className="text-slate-300 font-medium">{displayProgress}%</span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-slate-900 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-fuchsia-500 to-violet-400 transition-all duration-700"
                      style={{ width: `${displayProgress}%` }}
                    />
                  </div>
                  <p className="text-[10px] text-slate-400">
                    完整歌曲在云端编曲与人声合成（约 1 分钟），刷新或关闭页面不会中断，稍后重新打开本链接即可查看与下载
                  </p>
                </div>
              )}

              {/* 波形播放与下载区 */}
              <section
                data-tour="result-area"
                className="flex-1 flex flex-col rounded-2xl bg-slate-800/60 border border-fuchsia-500/30 p-3.5 space-y-3"
              >
                {assetsPurged ? (
                  <div className="py-5 text-center space-y-2">
                    <Clock className="w-7 h-7 text-amber-300 mx-auto" />
                    <p className="text-xs font-medium text-amber-200">该作品音频已超过 {retentionMonths} 个月保留期并自动清理</p>
                    {currentTrack?.lyrics && (
                      <pre className="max-h-60 overflow-y-auto lyrics-scroll text-left text-xs text-slate-300/90 whitespace-pre-wrap font-sans leading-relaxed bg-slate-900/70 rounded-xl p-3 mt-2">
                        {currentTrack.lyrics}
                      </pre>
                    )}
                  </div>
                ) : currentTrack ? (
                  <>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <h2 className="text-xs font-semibold text-white truncate">{currentTrack.title}</h2>
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-fuchsia-500/20 text-fuchsia-300 border border-fuchsia-500/30 shrink-0">
                            AI 生成内容
                          </span>
                        </div>
                        <p className="text-[10px] text-fuchsia-300/90 mt-0.5 truncate">{currentTrack.style_tags}</p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <a
                          href={currentTrack.preview_url}
                          download={`${currentTrack.title}.mp3`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-fuchsia-500 text-white text-[10px] font-medium shadow"
                        >
                          <Download className="w-3 h-3" />
                          <span>导出 MP3</span>
                        </a>
                      </div>
                    </div>

                    <WaveformPlayer
                      audioUrl={currentTrack.preview_url}
                      onPlaybackChange={setPlayback}
                      seekToTime={seekRequest}
                    />

                    <p className="text-[10px] text-amber-200/85 bg-amber-500/10 border border-amber-500/20 rounded-lg px-2.5 py-1.5 leading-relaxed">
                      提示：音乐素材保留 {retentionMonths} 个月，请尽快点击右上角导出保存（微信内若无法直接下载，请点右上角「在浏览器打开」）。
                    </p>

                    {currentTrack.lyrics && (
                      <LyricsSyncPanel
                        lyrics={currentTrack.lyrics}
                        currentTime={playback.currentTime}
                        duration={playback.duration}
                        isPlaying={playback.isPlaying}
                        onSeek={(time) => setSeekRequest({ time, nonce: Date.now() })}
                      />
                    )}
                  </>
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center py-6 text-center space-y-1.5">
                    <Music className="w-6 h-6 text-slate-500 mx-auto" />
                    <p className="text-xs font-medium text-slate-300">作品试听与下载区</p>
                    <p className="text-[11px] text-slate-500 leading-relaxed max-w-sm">
                      输入灵感并点击生成后，将在此展示完整歌曲波形、歌词并支持导出 MP3（素材保留 {retentionMonths} 个月）
                    </p>
                  </div>
                )}
              </section>
            </div>
          </div>
        </main>
      </div>

      <OnboardingGuide open={guideOpen} steps={GUIDE_STEPS} onClose={handleCloseGuide} />

      <AppIntroModal
        open={introModalOpen}
        app="music"
        onClose={() => setIntroModalOpen(false)}
      />
    </div>
  );
}
