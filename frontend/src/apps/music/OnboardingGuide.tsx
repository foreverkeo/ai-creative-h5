import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Sparkles, X } from 'lucide-react';

export interface GuideStep {
  target: string;
  title: string;
  description: string;
}

interface OnboardingGuideProps {
  open: boolean;
  steps: GuideStep[];
  onClose: () => void;
}

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export default function OnboardingGuide({ open, steps, onClose }: OnboardingGuideProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<Rect | null>(null);

  useEffect(() => {
    if (!open) {
      setStepIndex(0);
      return;
    }

    const updateRect = () => {
      const current = steps[stepIndex];
      if (!current) return;
      const el = document.querySelector(`[data-tour="${current.target}"]`) as HTMLElement | null;
      if (!el) {
        setTargetRect(null);
        return;
      }
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const r = el.getBoundingClientRect();
      setTargetRect({
        top: Math.max(8, r.top - 6),
        left: Math.max(8, r.left - 6),
        width: Math.min(window.innerWidth - 16, r.width + 12),
        height: r.height + 12,
      });
    };

    const timer = window.setTimeout(updateRect, 120);
    window.addEventListener('resize', updateRect);
    window.addEventListener('scroll', updateRect, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', updateRect);
      window.removeEventListener('scroll', updateRect, true);
    };
  }, [open, stepIndex, steps]);

  if (!open || steps.length === 0) return null;

  const current = steps[stepIndex];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === steps.length - 1;

  // 智能计算气泡卡片位置：目标在下半屏时卡片放上方，否则放下方
  const placeAbove =
    targetRect !== null &&
    targetRect.top + targetRect.height + 190 > window.innerHeight &&
    targetRect.top > 180;

  const cardStyle = targetRect
    ? placeAbove
      ? {
          bottom: `${Math.max(16, window.innerHeight - targetRect.top + 12)}px`,
        }
      : {
          top: `${Math.min(window.innerHeight - 200, targetRect.top + targetRect.height + 12)}px`,
        }
    : undefined;

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="新手引导">
      {/* 遮罩层：有目标元素时用超大阴影挖空高亮框，无目标时全屏半透明蒙板 */}
      {targetRect ? (
        <div
          className="fixed rounded-2xl border-2 border-fuchsia-400 transition-all duration-300 pointer-events-none"
          style={{
            top: `${targetRect.top}px`,
            left: `${targetRect.left}px`,
            width: `${targetRect.width}px`,
            height: `${targetRect.height}px`,
            boxShadow: '0 0 0 9999px rgba(2, 6, 23, 0.80)',
          }}
        />
      ) : (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-xs" />
      )}

      {/* 引导说明卡片 */}
      <div
        className={`fixed left-1/2 -translate-x-1/2 w-[calc(100%-2rem)] max-w-sm rounded-2xl bg-slate-900 border border-fuchsia-500/40 shadow-2xl p-4 space-y-3 z-10 ${
          targetRect ? '' : 'top-1/2 -translate-y-1/2'
        }`}
        style={cardStyle}
      >
        <div className="flex items-center justify-between">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-fuchsia-300">
            <Sparkles className="w-3.5 h-3.5" />
            <span>
              使用指南 · 第 {stepIndex + 1} / {steps.length} 步
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[11px] text-slate-400 hover:text-white inline-flex items-center gap-0.5"
          >
            <span>跳过</span>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div>
          <h3 className="text-sm font-bold text-white">{current.title}</h3>
          <p className="text-xs text-slate-300 mt-1 leading-relaxed">{current.description}</p>
        </div>

        <div className="flex items-center justify-between pt-1">
          <div className="flex items-center gap-1">
            {steps.map((s, idx) => (
              <span
                key={s.target}
                className={`h-1.5 rounded-full transition-all ${
                  idx === stepIndex ? 'w-4 bg-fuchsia-400' : 'w-1.5 bg-slate-700'
                }`}
              />
            ))}
          </div>
          <div className="flex items-center gap-2">
            {!isFirst && (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                className="px-2.5 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-xs text-slate-200 inline-flex items-center gap-0.5"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                上一步
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (isLast) {
                  onClose();
                } else {
                  setStepIndex((i) => Math.min(steps.length - 1, i + 1));
                }
              }}
              className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-fuchsia-500 to-violet-500 text-xs font-semibold text-white inline-flex items-center gap-0.5 shadow"
            >
              <span>{isLast ? '开始创作' : '下一步'}</span>
              {!isLast && <ChevronRight className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
