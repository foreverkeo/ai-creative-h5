import {
  AudioLines,
  Box,
  Disc3,
  FileMusic,
  Gem,
  ImagePlus,
  Layers,
  Music,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import type { AppType, QuotaRules } from './types';

interface AppIntroModalProps {
  open: boolean;
  app: AppType;
  quotaRules?: QuotaRules | null;
  onClose: () => void;
}

export default function AppIntroModal({ open, app, quotaRules, onClose }: AppIntroModalProps) {
  if (!open) return null;

  const is3D = app === '3d';
  const fastPerUnit = quotaRules?.model3d_fast_per_unit ?? 10;
  const proPerUnit = quotaRules?.model3d_pro_per_unit ?? 3;
  const instPerUnit = quotaRules?.music_instrumental_per_unit ?? 20;
  const vocalPerUnit = quotaRules?.music_vocal_per_unit ?? 10;

  const config = is3D
    ? {
        badgeName: '灵构 3D',
        mainTitle: '灵构 三视图转3D生成',
        metaLine: '产品推出方：AI 创作工坊  |  产品类型：AI 3D 资产生成',
        tagline: '用单图或三视图 快速构建可交互 PBR 3D 模型',
        heroSrc: '/assets/intro-3d-hero.jpg',
        quotaHint: `1 份可生成 ${fastPerUnit} 个快速版 或 ${proPerUnit} 个高精版 3D 模型`,
        cards: [
          {
            icon: Users,
            title: '适合谁',
            desc: '电商商品展示、文创手办打样、游戏独立开发与希望零门槛做 3D 的用户。',
          },
          {
            icon: ImagePlus,
            title: '单图或三视图',
            desc: '只传一张正面照即可快速成模；补齐左、背、右视角细节还原更精准。',
          },
          {
            icon: Layers,
            title: '快速 / 高精双档',
            desc: '快速模式约 30~60 秒极速预览；高精模式支持多视角融合与真实 PBR 材质。',
          },
          {
            icon: Gem,
            title: '即看即用 .glb',
            desc: '生成后自动压缩优化体积，手机端 360° 触控旋转查看并一键导出标准 .glb 文件。',
          },
        ],
      }
    : {
        badgeName: '音织 AI',
        mainTitle: '音织 AI 词曲音乐生成',
        metaLine: '产品推出方：AI 创作工坊  |  产品类型：AI 音乐创作生成',
        tagline: '用一句话灵感或分段歌词 谱写广播级完整歌曲',
        heroSrc: '/assets/intro-music-hero.jpg',
        quotaHint: `1 份可生成 ${instPerUnit} 条纯音乐 或 ${vocalPerUnit} 条带歌词歌曲`,
        cards: [
          {
            icon: Users,
            title: '适合谁',
            desc: '短视频配乐创作者、播客自媒体、品牌活动企划与零乐理基础的音乐爱好者。',
          },
          {
            icon: Sparkles,
            title: '一句话出旋律',
            desc: '只需描述画面氛围、情绪或风格（如“雨夜咖啡馆爵士”），AI 自动完成词曲编排。',
          },
          {
            icon: FileMusic,
            title: '歌词精准定制',
            desc: '自由输入曲风标签与分段歌词，支持一键切换纯器乐伴奏或完整人声演唱。',
          },
          {
            icon: AudioLines,
            title: '波形试听与无损下载',
            desc: '支持 30 秒快速试听与完整歌曲输出，可视化波形拖拽定位并导出 MP3 / WAV 音频。',
          },
        ],
      };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex flex-col items-center justify-center p-4">
      <div
        className="relative w-full max-w-[360px] max-h-[86vh] rounded-[24px] overflow-hidden shadow-2xl border border-white/60 flex flex-col"
        style={{
          background: 'linear-gradient(180deg, #dceeff 0%, #c8e3ff 42%, #b5d8fb 100%)',
        }}
      >
        {/* 背景主视觉大图（无文字清底图） */}
        <img
          src={config.heroSrc}
          alt={config.mainTitle}
          className="absolute inset-x-0 top-0 w-full h-[90%] object-cover object-center pointer-events-none select-none"
        />
        {/* 顶部与底部柔和可读性渐变遮罩 */}
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'linear-gradient(180deg, rgba(226,242,255,0.92) 0%, rgba(226,242,255,0.42) 20%, rgba(226,242,255,0.0) 34%, rgba(226,242,255,0.0) 56%, rgba(188,220,252,0.72) 76%, rgba(181,216,251,1) 90%, rgba(181,216,251,1) 100%)',
          }}
        />

        <div className="relative z-10 flex flex-col justify-between h-full overflow-y-auto px-3.5 pt-3.5 pb-3">
          {/* 顶部品牌角标 + 主标题 */}
          <div className="text-center">
            <div className="flex items-center justify-start gap-1.5 mb-1.5">
              <div className="w-6 h-6 rounded-md bg-gradient-to-br from-sky-400 to-blue-600 flex items-center justify-center shadow-sm">
                {is3D ? (
                  <Box className="w-3.5 h-3.5 text-white" />
                ) : (
                  <Music className="w-3.5 h-3.5 text-white" />
                )}
              </div>
              <span className="text-[11px] font-extrabold tracking-wide text-[#0f3c7c]">
                {config.badgeName}
              </span>
            </div>

            <h2 className="text-[20px] leading-tight font-black tracking-tight text-[#0c3572]">
              {config.mainTitle}
            </h2>
            <p className="text-[9.5px] text-[#35629e] mt-0.5 font-medium">{config.metaLine}</p>
            <p className="text-[11px] font-bold text-[#103b7a] mt-0.5">{config.tagline}</p>

            <div className="mt-1.5 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white/80 border border-blue-200/80 text-[9.5px] font-semibold text-[#1755a8] shadow-sm">
              <Disc3 className="w-3 h-3" />
              <span>{config.quotaHint}</span>
            </div>
          </div>

          {/* 中部留白展示 3D 水晶底座主视觉 */}
          <div className="min-h-[215px] shrink-0" />

          {/* 底部 4 张半透明白底特性卡片（严格对齐昭见排版） */}
          <div className="space-y-1.5">
            {config.cards.map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.title}
                  className="rounded-[10px] px-2.5 py-1.5 flex items-center gap-2 shadow-sm border border-white/85 backdrop-blur-[2px]"
                  style={{ backgroundColor: 'rgba(255, 255, 255, 0.84)' }}
                >
                  <div className="w-6 h-6 rounded-full bg-gradient-to-br from-[#2d8cff] to-[#0f62da] text-white flex items-center justify-center shrink-0 shadow-sm">
                    <Icon className="w-3.5 h-3.5" />
                  </div>
                  <div className="min-w-0 text-left">
                    <h3 className="text-[11px] font-bold text-[#143d78] leading-tight">{card.title}</h3>
                    <p className="text-[9.5px] text-[#3f5d85] leading-[1.32] mt-0.5">{card.desc}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 底部圆形关闭按钮（对齐昭见弹窗交互） */}
      <button
        type="button"
        onClick={onClose}
        className="mt-3 w-9 h-9 rounded-full bg-white/85 text-slate-700 hover:bg-white shadow-lg flex items-center justify-center"
        aria-label="关闭应用介绍"
      >
        <X className="w-5 h-5" />
      </button>
    </div>
  );
}
