import { useEffect, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Box,
  CheckCircle2,
  Music,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import AppIntroModal from './shared/AppIntroModal';
import type { AppType } from './shared/types';
import { useAuth } from './shared/useAuth';

export default function App() {
  const [online, setOnline] = useState(false);
  const [introApp, setIntroApp] = useState<AppType | null>(null);
  const { quotaRules } = useAuth();

  useEffect(() => {
    fetch('/api/health')
      .then((res) => setOnline(res.ok))
      .catch(() => setOnline(false));
  }, []);

  const fastPerUnit = quotaRules?.model3d_fast_per_unit ?? 10;
  const proPerUnit = quotaRules?.model3d_pro_per_unit ?? 3;
  const instPerUnit = quotaRules?.music_instrumental_per_unit ?? 20;
  const vocalPerUnit = quotaRules?.music_vocal_per_unit ?? 10;

  return (
    <div className="min-h-screen bg-slate-950 flex justify-center">
      <div className="w-full max-w-md min-h-screen bg-slate-900 text-slate-100 px-5 py-8 flex flex-col justify-between border-x border-slate-800/70 shadow-2xl">
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-indigo-500 to-fuchsia-500 flex items-center justify-center">
                <Sparkles className="w-5 h-5 text-white" />
              </div>
              <div>
                <h1 className="text-base font-bold">AI 创作 H5 应用中心</h1>
                <p className="text-xs text-slate-400">独立 H5 应用 · 统一账户与份数计量</p>
              </div>
            </div>
            {online && (
              <span className="inline-flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-300 border border-emerald-500/30">
                <CheckCircle2 className="w-3.5 h-3.5" />
                在线
              </span>
            )}
          </div>

          <div className="space-y-4">
            <div className="rounded-2xl bg-gradient-to-br from-indigo-500/20 via-slate-800/90 to-slate-800/70 border border-indigo-500/30 p-5 space-y-3">
              <div className="flex items-start justify-between">
                <div className="w-11 h-11 rounded-2xl bg-indigo-500/20 text-indigo-300 flex items-center justify-center">
                  <Box className="w-6 h-6" />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIntroApp('3d')}
                    className="text-[11px] px-2.5 py-1 rounded-full bg-slate-900/70 text-indigo-200 border border-indigo-400/30 inline-flex items-center gap-1"
                  >
                    <BookOpen className="w-3 h-3" />
                    应用介绍
                  </button>
                  <a
                    href="/3d.html"
                    className="text-[11px] px-2.5 py-1 rounded-full bg-indigo-500 text-white inline-flex items-center gap-1"
                  >
                    进入 <ArrowRight className="w-3 h-3" />
                  </a>
                </div>
              </div>
              <div>
                <h2 className="text-base font-semibold text-white">应用 1：灵构 · 三视图转 3D 工坊</h2>
                <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                  1 份可生成 {fastPerUnit} 个快速版 或 {proPerUnit} 个高精版 3D 模型。支持单图/四视图、360° 预览与 .glb 导出。
                </p>
              </div>
            </div>

            <div className="rounded-2xl bg-gradient-to-br from-fuchsia-500/20 via-slate-800/90 to-slate-800/70 border border-fuchsia-500/30 p-5 space-y-3">
              <div className="flex items-start justify-between">
                <div className="w-11 h-11 rounded-2xl bg-fuchsia-500/20 text-fuchsia-300 flex items-center justify-center">
                  <Music className="w-6 h-6" />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIntroApp('music')}
                    className="text-[11px] px-2.5 py-1 rounded-full bg-slate-900/70 text-fuchsia-200 border border-fuchsia-400/30 inline-flex items-center gap-1"
                  >
                    <BookOpen className="w-3 h-3" />
                    应用介绍
                  </button>
                  <a
                    href="/music.html"
                    className="text-[11px] px-2.5 py-1 rounded-full bg-fuchsia-500 text-white inline-flex items-center gap-1"
                  >
                    进入 <ArrowRight className="w-3 h-3" />
                  </a>
                </div>
              </div>
              <div>
                <h2 className="text-base font-semibold text-white">应用 2：音织 · AI 音乐工坊</h2>
                <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                  1 份可生成 {instPerUnit} 条纯音乐 或 {vocalPerUnit} 条带歌词歌曲。支持一句话灵感/歌词定制、波形试听与下载。
                </p>
              </div>
            </div>

            <a
              href="/admin.html"
              className="block rounded-2xl bg-slate-800/60 border border-slate-700/80 p-4 hover:border-amber-400/50 transition-all"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-300 flex items-center justify-center">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-white">运营管理后台</h2>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      账户管理 · 份数配额设置 · 卡密生成 · 作品数据清理
                    </p>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-slate-400" />
              </div>
            </a>
          </div>
        </div>

        <p className="text-[11px] text-slate-500 text-center pt-6">
          支持独立 H5 部署及算力平台按份数对接
        </p>
      </div>

      <AppIntroModal
        open={introApp !== null}
        app={introApp || '3d'}
        quotaRules={quotaRules}
        onClose={() => setIntroApp(null)}
      />
    </div>
  );
}
