import { type MouseEvent, useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  Coins,
  Download,
  History,
  Loader2,
  LogIn,
  Music,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserCircle2,
} from 'lucide-react';
import AccountModal from '../../shared/AccountModal';
import { apiFetch, formatUnitCost, formatUnits } from '../../shared/api';
import AppIntroModal from '../../shared/AppIntroModal';
import AuthModal from '../../shared/AuthModal';
import type { MusicResult, TaskRecord } from '../../shared/types';
import { useAuth } from '../../shared/useAuth';
import { useTaskPolling } from '../../shared/useTaskPolling';
import WaveformPlayer from './WaveformPlayer';

const QUICK_PROMPTS = [
  '雨夜咖啡馆的慵懒爵士钢琴曲',
  '夏日海边微风的治愈系民谣吉他',
  '赛博朋克霓虹街头的电子舞曲',
];

const METATAG_BUTTONS = ['[Intro]', '[Verse]', '[Chorus]', '[Bridge]', '[Outro]'];

export default function MusicApp() {
  const {
    user,
    quotaRules,
    allowRegister,
    refreshMe,
    login,
    register,
    logout,
    redeemCode,
  } = useAuth();

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [introModalOpen, setIntroModalOpen] = useState(false);
  const [needQuotaHint, setNeedQuotaHint] = useState(false);

  const [mode, setMode] = useState<'simple' | 'custom'>('simple');
  const [modelVariant, setModelVariant] = useState<'clip' | 'full'>('clip');
  const [audioFormat, setAudioFormat] = useState<'mp3' | 'wav'>('mp3');
  const [prompt, setPrompt] = useState('雨夜咖啡馆的慵懒爵士钢琴曲');
  const [instrumental, setInstrumental] = useState(false);
  const [styleTags, setStyleTags] = useState('lofi jazz, warm piano, chill');
  const [lyrics, setLyrics] = useState(
    '【前奏】\n\n[Verse]\n2026年的雨夜落在玻璃窗\n咖啡香气在灯光下慢慢晃\n\n【副歌】\n给忙碌的心情放100%的假\n听这一段旋律陪你慢慢长大'
  );

  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [currentTrack, setCurrentTrack] = useState<MusicResult | null>(null);
  const [history, setHistory] = useState<TaskRecord<MusicResult>[]>([]);

  const loadHistory = useCallback(async () => {
    if (!user) {
      setHistory([]);
      return;
    }
    try {
      const res = await apiFetch('/api/v1/tasks?type=music&limit=10');
      if (!res.ok) return;
      const data = await res.json();
      setHistory(data.items || []);
    } catch {
      // 忽略首次加载波动
    }
  }, [user]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const { task, error: pollError, isPolling } = useTaskPolling<MusicResult>({
    taskId: activeTaskId,
    endpointPrefix: '/api/v1/music/tasks',
    intervalMs: 2000,
    onSuccess: (completed) => {
      if (completed.result) {
        setCurrentTrack(completed.result);
      }
      loadHistory();
      refreshMe();
    },
    onFail: () => {
      loadHistory();
      refreshMe();
    },
  });

  const insertTag = (tag: string) => {
    setLyrics((prev) => `${prev.trimEnd()}\n\n${tag}\n`);
  };

  const handleDeleteTask = async (taskId: string, e: MouseEvent) => {
    e.stopPropagation();
    if (!window.confirm('确认删除该音乐作品及音频文件？')) return;
    const res = await apiFetch(`/api/v1/tasks/${taskId}`, { method: 'DELETE' });
    if (res.ok) {
      loadHistory();
    }
  };

  const instPerUnit = quotaRules?.music_instrumental_per_unit ?? 20;
  const vocalPerUnit = quotaRules?.music_vocal_per_unit ?? 10;
  const currentCostText = instrumental
    ? formatUnitCost(instPerUnit)
    : formatUnitCost(vocalPerUnit);

  const handleSubmit = async () => {
    if (!user) {
      setAuthModalOpen(true);
      return;
    }
    setSubmitError(null);
    setNeedQuotaHint(false);
    setSubmitting(true);
    try {
      const res = await apiFetch('/api/v1/music/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          prompt,
          instrumental,
          style_tags: styleTags,
          lyrics,
          model_variant: modelVariant,
          audio_format: modelVariant === 'full' ? audioFormat : 'mp3',
        }),
      });
      if (res.status === 401) {
        setAuthModalOpen(true);
        throw new Error('请先登录后再开始生成音乐');
      }
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        if (res.status === 402) setNeedQuotaHint(true);
        throw new Error(errBody.detail || '提交音乐任务失败');
      }
      const data = await res.json();
      setActiveTaskId(data.task_id);
      refreshMe();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : '提交失败，请检查后端是否在线');
    } finally {
      setSubmitting(false);
    }
  };

  const loadIntoCustomMode = (track: MusicResult) => {
    setMode('custom');
    setStyleTags(track.style_tags);
    setLyrics(track.lyrics);
    setInstrumental(track.instrumental);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen bg-slate-950 flex justify-center">
      <div className="w-full max-w-md min-h-screen bg-slate-900 text-slate-100 flex flex-col shadow-2xl border-x border-slate-800/70">
        {/* 顶部栏 */}
        <header className="sticky top-0 z-20 bg-slate-900/90 backdrop-blur-md border-b border-slate-800 px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-fuchsia-500 to-violet-500 flex items-center justify-center shadow-lg shadow-fuchsia-500/20 shrink-0">
              <Music className="w-4 h-4 text-white" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-semibold truncate">AI 音乐工坊</h1>
              <p className="text-[10.5px] text-slate-400 truncate">按份数计费 · 波形试听与下载</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setIntroModalOpen(true)}
              className="text-[11px] px-2.5 py-1 rounded-full bg-fuchsia-500/15 text-fuchsia-300 border border-fuchsia-500/30 hover:bg-fuchsia-500/25 inline-flex items-center gap-1"
            >
              <BookOpen className="w-3 h-3" />
              <span>介绍</span>
            </button>
            {user ? (
              <button
                type="button"
                onClick={() => setAccountModalOpen(true)}
                className="text-[11px] px-2.5 py-1 rounded-full bg-slate-800 text-slate-200 border border-slate-700 hover:border-fuchsia-400 inline-flex items-center gap-1"
              >
                <UserCircle2 className="w-3.5 h-3.5 text-fuchsia-400" />
                <span>{formatUnits(user.music_units)} 份</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="text-[11px] px-2.5 py-1 rounded-full bg-fuchsia-500 text-white font-medium inline-flex items-center gap-1"
              >
                <LogIn className="w-3 h-3" />
                <span>登录</span>
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 px-4 py-4 pb-10 space-y-4">
          {/* 账户与份数条 */}
          {user ? (
            <div className="rounded-2xl bg-slate-800/70 border border-slate-700/80 px-3.5 py-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] text-slate-200 font-medium flex items-center gap-1.5">
                  <Coins className="w-3.5 h-3.5 text-fuchsia-400 shrink-0" />
                  <span>
                    剩余 <strong>{formatUnits(user.music_units)}</strong> 份
                  </span>
                  <span className="text-slate-400 font-normal">
                    （纯音乐约 {user.remaining.music_instrumental} 条 / 带歌词约 {user.remaining.music_vocal} 条）
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAccountModalOpen(true)}
                className="shrink-0 text-[11px] px-2.5 py-1 rounded-lg bg-fuchsia-500/15 text-fuchsia-300 border border-fuchsia-500/30"
              >
                兑换/明细
              </button>
            </div>
          ) : (
            <div className="rounded-2xl bg-fuchsia-500/10 border border-fuchsia-500/25 px-3.5 py-2.5 flex items-center justify-between gap-2">
              <p className="text-[11px] text-fuchsia-100/90">
                登录后按份数生成（1 份 = {instPerUnit} 纯音乐 / {vocalPerUnit} 带歌词）
              </p>
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="shrink-0 text-[11px] px-2.5 py-1 rounded-lg bg-fuchsia-500 text-white font-medium"
              >
                去登录
              </button>
            </div>
          )}

          {/* 双模式切换 */}
          <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-slate-800/70 border border-slate-800">
            <button
              type="button"
              onClick={() => setMode('simple')}
              className={`py-2 rounded-xl text-xs font-medium transition-colors ${
                mode === 'simple'
                  ? 'bg-fuchsia-500 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              灵感模式（一句话）
            </button>
            <button
              type="button"
              onClick={() => setMode('custom')}
              className={`py-2 rounded-xl text-xs font-medium transition-colors ${
                mode === 'custom'
                  ? 'bg-fuchsia-500 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              歌词定制模式
            </button>
          </div>

          {/* 表单区 */}
          <section className="rounded-2xl bg-slate-800/40 border border-slate-800 p-3.5 space-y-3">
            {mode === 'simple' ? (
              <>
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-300">描述你想要的画面或氛围</span>
                  <textarea
                    rows={3}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    placeholder="例如：雨夜咖啡馆的慵懒爵士钢琴曲"
                    className="w-full rounded-xl bg-slate-900/90 border border-slate-700 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-fuchsia-400"
                  />
                </label>

                <div className="flex flex-wrap gap-1.5">
                  {QUICK_PROMPTS.map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      onClick={() => setPrompt(sample)}
                      className="text-[10px] px-2.5 py-1 rounded-full bg-slate-800 border border-slate-700 text-slate-300 hover:border-fuchsia-400/50"
                    >
                      {sample}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-300">曲风标签（Style Tags）</span>
                  <input
                    type="text"
                    value={styleTags}
                    onChange={(e) => setStyleTags(e.target.value)}
                    placeholder="pop, female vocal, acoustic guitar"
                    className="w-full rounded-xl bg-slate-900/90 border border-slate-700 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-fuchsia-400"
                  />
                </label>

                {!instrumental && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-300">分段歌词</span>
                      <span className="text-[10px] text-slate-500">自动清洗【副歌】与数字</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {METATAG_BUTTONS.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => insertTag(tag)}
                          className="text-[10px] px-2 py-1 rounded-lg bg-fuchsia-500/15 text-fuchsia-300 border border-fuchsia-500/30 hover:bg-fuchsia-500/25"
                        >
                          + {tag}
                        </button>
                      ))}
                    </div>
                    <textarea
                      rows={6}
                      value={lyrics}
                      onChange={(e) => setLyrics(e.target.value)}
                      className="w-full rounded-xl bg-slate-900/90 border border-slate-700 px-3 py-2 text-xs text-white leading-relaxed focus:outline-none focus:border-fuchsia-400"
                    />
                  </div>
                )}
              </>
            )}

            {/* 模型时长、格式与纯音乐/带歌词计费切换 */}
            <div className="pt-2 border-t border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-300">生成版本</span>
                <div className="inline-flex rounded-xl bg-slate-900 p-0.5 border border-slate-700 text-[11px]">
                  <button
                    type="button"
                    onClick={() => {
                      setModelVariant('clip');
                      setAudioFormat('mp3');
                    }}
                    className={`px-2.5 py-1 rounded-lg transition-colors ${
                      modelVariant === 'clip'
                        ? 'bg-fuchsia-500 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    30秒快速试听
                  </button>
                  <button
                    type="button"
                    onClick={() => setModelVariant('full')}
                    className={`px-2.5 py-1 rounded-lg transition-colors ${
                      modelVariant === 'full'
                        ? 'bg-fuchsia-500 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    完整歌曲 (3.5)
                  </button>
                </div>
              </div>

              {modelVariant === 'full' && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-300">音频格式</span>
                  <div className="inline-flex rounded-xl bg-slate-900 p-0.5 border border-slate-700 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setAudioFormat('mp3')}
                      className={`px-2.5 py-1 rounded-lg ${
                        audioFormat === 'mp3' ? 'bg-slate-700 text-white' : 'text-slate-400'
                      }`}
                    >
                      MP3（轻量）
                    </button>
                    <button
                      type="button"
                      onClick={() => setAudioFormat('wav')}
                      className={`px-2.5 py-1 rounded-lg ${
                        audioFormat === 'wav' ? 'bg-slate-700 text-white' : 'text-slate-400'
                      }`}
                    >
                      WAV（无损）
                    </button>
                  </div>
                </div>
              )}

              {/* 纯音乐 vs 带歌词开关（带实时份数单价） */}
              <label className="flex items-center justify-between pt-0.5 cursor-pointer gap-2">
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-medium text-slate-200">纯器乐（纯音乐）</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-fuchsia-500/15 text-fuchsia-300">
                      {instrumental
                        ? `1 份=${instPerUnit}条 · 耗 ${formatUnitCost(instPerUnit)} 份`
                        : `带歌词 1 份=${vocalPerUnit}条 · 耗 ${formatUnitCost(vocalPerUnit)} 份`}
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-500">开启后只生成伴奏，不含人声演唱</p>
                </div>
                <input
                  type="checkbox"
                  checked={instrumental}
                  onChange={(e) => setInstrumental(e.target.checked)}
                  className="w-4 h-4 accent-fuchsia-500 rounded shrink-0"
                />
              </label>
            </div>
          </section>

          {(submitError || pollError) && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-300 flex items-center justify-between gap-2">
              <span>{submitError || pollError}</span>
              {needQuotaHint && (
                <button
                  type="button"
                  onClick={() => setAccountModalOpen(true)}
                  className="shrink-0 px-2 py-1 rounded-lg bg-rose-500/20 text-rose-200 text-[11px] font-medium"
                >
                  去兑换
                </button>
              )}
            </div>
          )}

          {/* 生成按钮 */}
          <button
            type="button"
            disabled={submitting || isPolling}
            onClick={handleSubmit}
            className="w-full py-3 rounded-2xl font-semibold text-sm flex items-center justify-center gap-2 transition-all bg-gradient-to-r from-fuchsia-500 to-violet-500 text-white shadow-lg shadow-fuchsia-500/25 disabled:opacity-40"
          >
            {submitting || isPolling ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{task?.stage_label || '正在提交任务...'}</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                <span>
                  生成{instrumental ? '纯音乐' : '带歌词音乐'}（消耗 {currentCostText} 份）
                </span>
              </>
            )}
          </button>

          <p className="text-[10px] text-slate-500 text-center leading-relaxed -mt-1.5">
            请勿输入违法违规、低俗涉政或侵权歌词，提交与生成内容将自动进行合规审核
          </p>

          {/* 异步进度条 */}
          {task && task.status !== 'succeeded' && task.status !== 'failed' && (
            <div className="rounded-2xl bg-slate-800/70 border border-slate-700 p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-fuchsia-300 font-medium">{task.stage_label}</span>
                <span className="text-slate-400">{task.progress}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-900 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-fuchsia-500 to-violet-400 transition-all duration-500"
                  style={{ width: `${task.progress}%` }}
                />
              </div>
              <p className="text-[10px] text-slate-500">任务 ID：{task.task_id}（每 2 秒自动轮询）</p>
            </div>
          )}

          {/* 波形播放与结果区 */}
          {currentTrack && (
            <section className="rounded-2xl bg-slate-800/60 border border-fuchsia-500/30 p-3.5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5">
                    <h2 className="text-xs font-semibold text-white">{currentTrack.title}</h2>
                    <span className="text-[9px] px-1.5 py-0.5 rounded bg-fuchsia-500/20 text-fuchsia-300 border border-fuchsia-500/30">
                      AI 生成内容
                    </span>
                  </div>
                  <p className="text-[10px] text-fuchsia-300/90 mt-0.5">{currentTrack.style_tags}</p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <a
                    href={currentTrack.lossless_url}
                    download={`${currentTrack.title}.${currentTrack.preview_format || 'mp3'}`}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-fuchsia-500 text-white text-[10px] font-medium"
                  >
                    <Download className="w-3 h-3" />
                    <span>
                      {currentTrack.preview_format === 'wav' ? '下载无损 WAV' : '下载 MP3'}
                    </span>
                  </a>
                </div>
              </div>

              <WaveformPlayer audioUrl={currentTrack.preview_url} />

              {/* 展示后端扩写/清洗后的歌词 */}
              <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-300">
                    清洗 / 扩写后的最终歌词
                  </span>
                  <button
                    type="button"
                    onClick={() => loadIntoCustomMode(currentTrack)}
                    className="inline-flex items-center gap-1 text-[10px] text-fuchsia-300 hover:underline"
                  >
                    <SlidersHorizontal className="w-3 h-3" />
                    载入定制模式微调
                  </button>
                </div>
                <pre className="text-[11px] text-slate-400 whitespace-pre-wrap font-sans leading-relaxed">
                  {currentTrack.lyrics}
                </pre>
              </div>
            </section>
          )}

          {/* 历史作品记录 */}
          <section className="space-y-2.5 pt-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-slate-400" />
                <span>我的音乐生成记录</span>
              </h3>
              <button
                type="button"
                onClick={loadHistory}
                className="text-[11px] text-slate-400 hover:text-slate-200 inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" />
                刷新
              </button>
            </div>

            {!user ? (
              <p className="text-[11px] text-slate-500 text-center py-4 rounded-xl border border-dashed border-slate-800">
                登录后可查看自己的音乐作品与份数明细
              </p>
            ) : history.length === 0 ? (
              <p className="text-[11px] text-slate-500 text-center py-4 rounded-xl border border-dashed border-slate-800">
                还没有音乐生成记录，点上方「开始生成音乐」试试吧
              </p>
            ) : (
              <div className="space-y-2">
                {history.map((item) => {
                  const titleText =
                    item.result?.title ||
                    (item.input?.title as string) ||
                    item.task_id;
                  const isInst = item.sub_type === 'instrumental' || item.result?.instrumental;
                  return (
                    <div
                      key={item.task_id}
                      onClick={() =>
                        item.status === 'succeeded' && item.result && setCurrentTrack(item.result)
                      }
                      className={`w-full text-left rounded-xl bg-slate-800/50 border border-slate-800 px-3 py-2.5 flex items-center justify-between gap-2 ${
                        item.status === 'succeeded' ? 'cursor-pointer hover:border-fuchsia-500/40' : ''
                      }`}
                    >
                      <div className="min-w-0 pr-2">
                        <div className="flex items-center gap-1.5">
                          <p className="text-xs font-medium text-slate-200 truncate">{titleText}</p>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-700/70 text-slate-300 shrink-0">
                            {isInst ? '纯音乐' : '带歌词'}
                          </span>
                          {item.cost_units ? (
                            <span className="text-[10px] text-slate-400 shrink-0">
                              {item.refunded ? '已退还' : `-${formatUnits(item.cost_units)}份`}
                            </span>
                          ) : null}
                        </div>
                        <p className="text-[10px] text-slate-500 mt-0.5 truncate">
                          {item.result?.style_tags || item.stage_label}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-full ${
                            item.status === 'succeeded'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : item.status === 'failed'
                                ? 'bg-rose-500/15 text-rose-300'
                                : 'bg-fuchsia-500/15 text-fuchsia-300'
                          }`}
                        >
                          {item.status === 'succeeded' ? '点击播放' : item.status === 'failed' ? '失败' : `${item.progress}%`}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => handleDeleteTask(item.task_id, e)}
                          className="p-1 text-slate-500 hover:text-rose-400"
                          aria-label="删除作品"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </main>
      </div>

      <AuthModal
        open={authModalOpen}
        allowRegister={allowRegister}
        onClose={() => setAuthModalOpen(false)}
        onLogin={login}
        onRegister={register}
      />
      <AccountModal
        open={accountModalOpen}
        appType="music"
        user={user}
        quotaRules={quotaRules}
        onClose={() => setAccountModalOpen(false)}
        onRedeem={redeemCode}
        onLogout={logout}
      />
      <AppIntroModal
        open={introModalOpen}
        app="music"
        quotaRules={quotaRules}
        onClose={() => setIntroModalOpen(false)}
      />
    </div>
  );
}
