import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Box,
  Download,
  Gem,
  History,
  Info,
  Loader2,
  RotateCcw,
  Sparkles,
  Upload,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import {
  compressImageFor3D,
  createSampleViewImage,
  type CompressedImage,
} from '../../shared/imageCompress';
import type { Model3DQuality, Model3DResult, TaskRecord } from '../../shared/types';
import { useTaskPolling } from '../../shared/useTaskPolling';

type ViewKey = 'front' | 'left' | 'back' | 'right';

const VIEW_SLOTS: {
  key: ViewKey;
  title: string;
  subtitle: string;
  required: boolean;
}[] = [
  { key: 'front', title: '正面 Front', subtitle: '必填 · 支持单图直出 3D', required: true },
  { key: 'left', title: '左侧面 Left', subtitle: '可选 · 观察者左侧', required: false },
  { key: 'back', title: '背面 Back', subtitle: '可选 · 提升背面细节', required: false },
  { key: 'right', title: '右侧面 Right', subtitle: '可选 · 提升侧面细节', required: false },
];

export default function Model3DApp() {
  const [title, setTitle] = useState('');
  const [quality, setQuality] = useState<Model3DQuality>('fast');
  const [views, setViews] = useState<Partial<Record<ViewKey, CompressedImage>>>({});
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [previewModel, setPreviewModel] = useState<{
    url: string;
    title: string;
    quality?: Model3DQuality;
    sizeBytes?: number;
  } | null>(null);
  const [viewerLoading, setViewerLoading] = useState(false);
  const [viewerProgress, setViewerProgress] = useState(0);
  const [viewerError, setViewerError] = useState<string | null>(null);
  const viewerRef = useRef<HTMLElement | null>(null);
  const [history, setHistory] = useState<TaskRecord<Model3DResult>[]>([]);

  useEffect(() => {
    if (!previewModel?.url) return;
    setViewerLoading(true);
    setViewerProgress(0);
    setViewerError(null);

    const el = viewerRef.current;
    if (!el) return;

    const handleProgress = (e: Event) => {
      const detail = (e as CustomEvent<{ totalProgress?: number }>).detail;
      if (typeof detail?.totalProgress === 'number') {
        setViewerProgress(Math.round(detail.totalProgress * 100));
      }
    };
    const handleLoad = () => {
      setViewerProgress(100);
      setViewerLoading(false);
      setViewerError(null);
    };
    const handleError = () => {
      setViewerLoading(false);
      setViewerError('3D 模型加载失败（网络超时或模型过大导致移动端 WebGL 内存不足），可点击右上角直接下载 .glb');
    };

    el.addEventListener('progress', handleProgress);
    el.addEventListener('load', handleLoad);
    el.addEventListener('error', handleError);
    return () => {
      el.removeEventListener('progress', handleProgress);
      el.removeEventListener('load', handleLoad);
      el.removeEventListener('error', handleError);
    };
  }, [previewModel?.url]);

  const loadHistory = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/tasks?type=3d&limit=10');
      if (!res.ok) return;
      const data = await res.json();
      setHistory(data.items || []);
    } catch {
      // 忽略首次加载网络波动
    }
  }, []);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const { task, error: pollError, isPolling } = useTaskPolling<Model3DResult>({
    taskId: activeTaskId,
    endpointPrefix: '/api/v1/tasks',
    intervalMs: 2000,
    onSuccess: (completed) => {
      if (completed.result?.glb_url) {
        setPreviewModel({
          url: completed.result.glb_url,
          title: completed.result.title || '3D 生成作品',
          quality: completed.result.quality,
          sizeBytes: completed.result.file_size_bytes,
        });
      }
      loadHistory();
    },
  });

  const handleFileChange = async (key: ViewKey, file: File | undefined) => {
    if (!file) return;
    setUploadError(null);
    try {
      const compressed = await compressImageFor3D(file);
      setViews((prev) => {
        const old = prev[key];
        if (old) URL.revokeObjectURL(old.previewUrl);
        return { ...prev, [key]: compressed };
      });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '图片处理失败');
    }
  };

  const handleRemoveView = (key: ViewKey) => {
    setViews((prev) => {
      const next = { ...prev };
      if (next[key]) URL.revokeObjectURL(next[key]!.previewUrl);
      delete next[key];
      return next;
    });
  };

  const handleFillSamples = async () => {
    setUploadError(null);
    const [front, left, back] = await Promise.all([
      createSampleViewImage('front', 'FRONT 正面', '#6366f1'),
      createSampleViewImage('left', 'LEFT 左侧', '#818cf8'),
      createSampleViewImage('back', 'BACK 背面', '#4f46e5'),
    ]);
    setViews((prev) => {
      Object.values(prev).forEach((v) => v && URL.revokeObjectURL(v.previewUrl));
      return { front, left, back };
    });
    if (!title.trim()) setTitle('测试水晶摆件');
  };

  const canSubmit = Boolean(views.front) && !submitting && !isPolling;

  const handleSubmit = async () => {
    if (!views.front) {
      setUploadError('请至少上传 1 张正面视图（Front）');
      return;
    }
    setUploadError(null);
    setSubmitting(true);
    try {
      const form = new FormData();
      form.append('front', views.front.file);
      if (quality === 'pro') {
        if (views.left) form.append('left', views.left.file);
        if (views.back) form.append('back', views.back.file);
        if (views.right) form.append('right', views.right.file);
      }
      form.append('title', title.trim() || '未命名 3D 作品');
      form.append('quality', quality);

      const res = await fetch('/api/v1/3d/tasks', { method: 'POST', body: form });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.detail || '提交任务失败');
      }
      const data = await res.json();
      setActiveTaskId(data.task_id);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '提交失败，请检查后端是否在线');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 flex justify-center">
      <div className="w-full max-w-md min-h-screen bg-slate-900 text-slate-100 flex flex-col shadow-2xl border-x border-slate-800/70">
        {/* 顶部栏 */}
        <header className="sticky top-0 z-20 bg-slate-900/90 backdrop-blur-md border-b border-slate-800 px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-500 flex items-center justify-center shadow-lg shadow-indigo-500/20">
              <Box className="w-4 h-4 text-white" />
            </div>
            <div>
              <h1 className="text-sm font-semibold">三视图转 3D 工坊</h1>
              <p className="text-[11px] text-slate-400">独立 H5 应用 · 异步 .glb 生成</p>
            </div>
          </div>
          <a
            href="/index.html"
            className="text-[11px] px-2.5 py-1 rounded-full bg-slate-800 text-slate-300 border border-slate-700 hover:bg-slate-700"
          >
            应用入口
          </a>
        </header>

        <main className="flex-1 px-4 py-4 pb-10 space-y-4">
          {/* 生成模式切换：极速 / 高精 */}
          <div className="rounded-2xl bg-slate-800/60 border border-slate-700/80 p-1.5 grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={submitting || isPolling}
              onClick={() => setQuality('fast')}
              className={`rounded-xl px-3 py-2 text-left transition-all ${
                quality === 'fast'
                  ? 'bg-gradient-to-r from-indigo-500/90 to-cyan-500/90 text-white shadow-md shadow-indigo-500/20'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Zap className="w-3.5 h-3.5" />
                <span>极速模式</span>
              </div>
              <p
                className={`text-[10px] mt-0.5 ${
                  quality === 'fast' ? 'text-indigo-50/90' : 'text-slate-400'
                }`}
              >
                单图快速出模 · 约 30~60 秒
              </p>
            </button>
            <button
              type="button"
              disabled={submitting || isPolling}
              onClick={() => setQuality('pro')}
              className={`rounded-xl px-3 py-2 text-left transition-all ${
                quality === 'pro'
                  ? 'bg-gradient-to-r from-violet-500/90 to-fuchsia-500/90 text-white shadow-md shadow-violet-500/20'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Gem className="w-3.5 h-3.5" />
                <span>高精模式</span>
              </div>
              <p
                className={`text-[10px] mt-0.5 ${
                  quality === 'pro' ? 'text-violet-50/90' : 'text-slate-400'
                }`}
              >
                多视图 + PBR 材质 · 约 2~4 分钟
              </p>
            </button>
          </div>

          {/* 光照与比例一致性提示 */}
          <div className="rounded-xl bg-indigo-500/10 border border-indigo-500/25 px-3 py-2.5 flex items-start gap-2">
            <Info className="w-4 h-4 text-indigo-300 shrink-0 mt-0.5" />
            <p className="text-[11px] text-indigo-100/90 leading-relaxed">
              {quality === 'fast' ? (
                <>
                  <strong>极速模式</strong>仅使用正面图即可快速生成并自动压缩 .glb 体积；如需三视图精细建模与 PBR 材质，请切换至<strong>高精模式</strong>。
                </>
              ) : (
                <>
                  <strong>高精模式</strong>支持多视图与 PBR 材质，请保持视图中<strong>物体比例一致、无强烈局部阴影</strong>；生成后自动压缩 .glb 贴图体积。
                </>
              )}
            </p>
          </div>

          {/* 作品名称 + 一键测试图 */}
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="给你的 3D 作品起个名字（可选）"
              className="flex-1 rounded-xl bg-slate-800/80 border border-slate-700 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
            />
            <button
              type="button"
              onClick={handleFillSamples}
              className="shrink-0 inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-indigo-300 hover:bg-slate-700"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>填入测试图</span>
            </button>
          </div>

          {/* 4 视角上传槽位 */}
          <div className="grid grid-cols-2 gap-3">
            {VIEW_SLOTS.map((slot) => {
              const item = views[slot.key];
              const isInactiveInFast = quality === 'fast' && slot.key !== 'front';
              return (
                <div
                  key={slot.key}
                  className={`relative aspect-square rounded-2xl overflow-hidden border-2 transition-all ${
                    item
                      ? 'border-indigo-500/60 bg-slate-800'
                      : 'border-dashed border-slate-700 bg-slate-800/40'
                  } ${isInactiveInFast ? 'opacity-45' : ''}`}
                >
                  {item ? (
                    <>
                      <img
                        src={item.previewUrl}
                        alt={slot.title}
                        className="w-full h-full object-contain bg-slate-100"
                      />
                      <button
                        type="button"
                        onClick={() => handleRemoveView(slot.key)}
                        className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-slate-900/80 text-white flex items-center justify-center"
                        aria-label="删除图片"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                      <div className="absolute bottom-0 inset-x-0 bg-slate-950/80 backdrop-blur-sm px-2 py-1 flex items-center justify-between text-[10px]">
                        <span className="font-medium text-white">{slot.title}</span>
                        <span className="text-slate-300">
                          {item.width}×{item.height} · {item.sizeKB}KB
                        </span>
                      </div>
                    </>
                  ) : (
                    <label className="w-full h-full flex flex-col items-center justify-center p-3 text-center cursor-pointer">
                      <Upload className="w-5 h-5 text-slate-400 mb-1.5" />
                      <span className="text-xs font-medium text-slate-200">
                        {slot.title}
                        {slot.required && <span className="text-rose-400 ml-0.5">*</span>}
                      </span>
                      <span className="text-[10px] text-slate-500 mt-0.5">{slot.subtitle}</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          handleFileChange(slot.key, e.target.files?.[0]);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  )}
                </div>
              );
            })}
          </div>

          {(uploadError || pollError) && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-300">
              {uploadError || pollError}
            </div>
          )}

          {/* 生成按钮 */}
          <button
            type="button"
            disabled={!canSubmit}
            onClick={handleSubmit}
            className="w-full py-3 rounded-2xl font-semibold text-sm flex items-center justify-center gap-2 transition-all bg-gradient-to-r from-indigo-500 to-cyan-500 text-white shadow-lg shadow-indigo-500/25 disabled:opacity-40 disabled:shadow-none"
          >
            {submitting || isPolling ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{task?.stage_label || '正在提交任务...'}</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                <span>{quality === 'fast' ? '极速生成 3D 模型' : '高精生成 3D 模型'}</span>
              </>
            )}
          </button>

          {/* 异步进度条 */}
          {task && task.status !== 'succeeded' && task.status !== 'failed' && (
            <div className="rounded-2xl bg-slate-800/70 border border-slate-700 p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-indigo-300 font-medium">{task.stage_label}</span>
                <span className="text-slate-400">{task.progress}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-900 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-indigo-500 to-cyan-400 transition-all duration-500"
                  style={{ width: `${task.progress}%` }}
                />
              </div>
              <p className="text-[10px] text-slate-500">任务 ID：{task.task_id}（每 1.5 秒自动轮询）</p>
            </div>
          )}

          {/* 3D 模型交互预览区 */}
          {previewModel && (
            <section className="rounded-2xl bg-slate-800/60 border border-indigo-500/30 overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-slate-700/80 flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-1.5">
                    <h2 className="text-xs font-semibold text-white">{previewModel.title}</h2>
                    {previewModel.quality && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300">
                        {previewModel.quality === 'pro' ? '高精' : '极速'}
                      </span>
                    )}
                    {previewModel.sizeBytes ? (
                      <span className="text-[10px] text-slate-400">
                        {(previewModel.sizeBytes / (1024 * 1024)).toFixed(1)} MB
                      </span>
                    ) : null}
                  </div>
                  <p className="text-[10px] text-slate-400">单指拖拽旋转 · 双指捏合缩放</p>
                </div>
                <a
                  href={previewModel.url}
                  download={`${previewModel.title}.glb`}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-500 text-white text-[11px] font-medium"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>下载 .glb</span>
                </a>
              </div>
              <div className="relative h-72 w-full bg-gradient-to-b from-slate-800 to-slate-950">
                <model-viewer
                  ref={viewerRef}
                  src={previewModel.url}
                  alt={previewModel.title}
                  auto-rotate
                  camera-controls
                  shadow-intensity="1"
                  exposure="1.1"
                  touch-action="pan-y"
                  style={{ width: '100%', height: '100%' }}
                />
                {viewerLoading && !viewerError && (
                  <div className="absolute inset-0 bg-slate-950/75 backdrop-blur-xs flex flex-col items-center justify-center gap-2 pointer-events-none px-6 text-center">
                    <Loader2 className="w-6 h-6 text-indigo-400 animate-spin" />
                    <p className="text-xs text-slate-200">
                      正在下载并渲染 3D 模型{viewerProgress > 0 ? ` (${viewerProgress}%)` : '...'}
                    </p>
                  </div>
                )}
                {viewerError && (
                  <div className="absolute inset-0 bg-slate-950/85 flex flex-col items-center justify-center gap-2 px-5 text-center">
                    <p className="text-xs text-rose-300 leading-relaxed">{viewerError}</p>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* 历史作品记录 */}
          <section className="space-y-2.5 pt-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-slate-400" />
                <span>最近生成的 3D 模型</span>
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

            {history.length === 0 ? (
              <p className="text-[11px] text-slate-500 text-center py-4 rounded-xl border border-dashed border-slate-800">
                还没有 3D 生成记录，点上方「填入测试图」试试吧
              </p>
            ) : (
              <div className="space-y-2">
                {history.map((item) => {
                  const titleText =
                    (item.result?.title as string) ||
                    (item.input?.title as string) ||
                    item.task_id;
                  return (
                    <button
                      key={item.task_id}
                      type="button"
                      disabled={item.status !== 'succeeded' || !item.result?.glb_url}
                      onClick={() =>
                        item.result?.glb_url &&
                        setPreviewModel({
                          url: item.result.glb_url,
                          title: titleText,
                          quality: item.result.quality,
                          sizeBytes: item.result.file_size_bytes,
                        })
                      }
                      className="w-full text-left rounded-xl bg-slate-800/50 border border-slate-800 px-3 py-2.5 flex items-center justify-between hover:border-indigo-500/40 disabled:opacity-50"
                    >
                      <div>
                        <p className="text-xs font-medium text-slate-200">{titleText}</p>
                        <p className="text-[10px] text-slate-500 mt-0.5">{item.stage_label}</p>
                      </div>
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-full ${
                          item.status === 'succeeded'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : item.status === 'failed'
                              ? 'bg-rose-500/15 text-rose-300'
                              : 'bg-indigo-500/15 text-indigo-300'
                        }`}
                      >
                        {item.status === 'succeeded' ? '点击预览' : `${item.progress}%`}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </main>
      </div>
    </div>
  );
}
