import { useEffect, useState } from 'react';
import { ArrowRight, Box, CheckCircle2, Music, Sparkles } from 'lucide-react';

export default function App() {
  const [online, setOnline] = useState(false);

  useEffect(() => {
    fetch('/api/health')
      .then((res) => setOnline(res.ok))
      .catch(() => setOnline(false));
  }, []);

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
                <p className="text-xs text-slate-400">两个独立 H5 应用 · 共享一套异步后端</p>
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
            <a
              href="/3d.html"
              className="block rounded-2xl bg-gradient-to-br from-indigo-500/20 via-slate-800/90 to-slate-800/70 border border-indigo-500/30 p-5 hover:border-indigo-400 transition-all"
            >
              <div className="flex items-start justify-between">
                <div className="w-11 h-11 rounded-2xl bg-indigo-500/20 text-indigo-300 flex items-center justify-center">
                  <Box className="w-6 h-6" />
                </div>
                <span className="text-[11px] text-indigo-300 inline-flex items-center gap-1">
                  进入应用 <ArrowRight className="w-3.5 h-3.5" />
                </span>
              </div>
              <h2 className="text-base font-semibold text-white mt-3">应用 1：三视图转 3D 工坊</h2>
              <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                独立 H5 地址 <code className="text-indigo-300">/3d.html</code>
                。支持前端压缩上传、异步轮询、360° 拖拽预览与 .glb 模型下载。
              </p>
            </a>

            <a
              href="/music.html"
              className="block rounded-2xl bg-gradient-to-br from-fuchsia-500/20 via-slate-800/90 to-slate-800/70 border border-fuchsia-500/30 p-5 hover:border-fuchsia-400 transition-all"
            >
              <div className="flex items-start justify-between">
                <div className="w-11 h-11 rounded-2xl bg-fuchsia-500/20 text-fuchsia-300 flex items-center justify-center">
                  <Music className="w-6 h-6" />
                </div>
                <span className="text-[11px] text-fuchsia-300 inline-flex items-center gap-1">
                  进入应用 <ArrowRight className="w-3.5 h-3.5" />
                </span>
              </div>
              <h2 className="text-base font-semibold text-white mt-3">应用 2：AI 音乐工坊</h2>
              <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                独立 H5 地址 <code className="text-fuchsia-300">/music.html</code>
                。支持灵感/歌词双模式、中文标签自动清洗、波形拖拽播放与无损 WAV 下载。
              </p>
            </a>
          </div>
        </div>

        <p className="text-[11px] text-slate-500 text-center pt-6">
          打包后 3d.html 与 music.html 可各自独立部署上线
        </p>
      </div>
    </div>
  );
}
