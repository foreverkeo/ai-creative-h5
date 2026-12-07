import { type CSSProperties, useEffect, useState } from 'react';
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
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 375,
    height: typeof window !== 'undefined' ? window.innerHeight : 667,
  }));

  useEffect(() => {
    if (!open) {
      setStepIndex(0);
      return;
    }

    const updateRect = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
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

  const cardWidth = Math.min(viewport.width - 32, 360);
  const cardEstHeight = 190;
  const isDesktop = viewport.width >= 768;

  let cardStyle: CSSProperties;
  if (!targetRect) {
    cardStyle = {
      width: `${cardWidth}px`,
      left: '50%',
      top: '50%',
      transform: 'translate(-50%, -50%)',
    };
  } else if (isDesktop) {
    const clampX = (x: number) => Math.max(16, Math.min(viewport.width - cardWidth - 16, x));
    const clampY = (y: number) =>
      Math.max(12, Math.min(Math.max(12, viewport.height - cardEstHeight - 12), y));
    const centeredX = clampX(targetRect.left + targetRect.width / 2 - cardWidth / 2);

    if (targetRect.top + targetRect.height + 12 + cardEstHeight <= viewport.height - 12) {
      cardStyle = {
        width: `${cardWidth}px`,
        left: `${centeredX}px`,
        top: `${targetRect.top + targetRect.height + 12}px`,
      };
    } else if (targetRect.top - 12 - cardEstHeight >= 12) {
      cardStyle = {
        width: `${cardWidth}px`,
        left: `${centeredX}px`,
        bottom: `${viewport.height - targetRect.top + 12}px`,
      };
    } else if (viewport.width - (targetRect.left + targetRect.width) >= cardWidth + 28) {
      cardStyle = {
        width: `${cardWidth}px`,
        left: `${targetRect.left + targetRect.width + 16}px`,
        top: `${clampY(targetRect.top + targetRect.height / 2 - cardEstHeight / 2)}px`,
      };
    } else if (targetRect.left >= cardWidth + 28) {
      cardStyle = {
        width: `${cardWidth}px`,
        left: `${targetRect.left - cardWidth - 16}px`,
        top: `${clampY(targetRect.top + targetRect.height / 2 - cardEstHeight / 2)}px`,
      };
    } else {
      cardStyle = {
        width: `${cardWidth}px`,
        left: `${centeredX}px`,
        top: `${clampY(targetRect.top + 12)}px`,
      };
    }
  } else {
    const canPlaceBelow =
      targetRect.top + targetRect.height + 12 + cardEstHeight <= viewport.height - 12;
    const canPlaceAbove = targetRect.top - 12 - cardEstHeight >= 12;

    if (canPlaceBelow) {
      cardStyle = {
        width: `${cardWidth}px`,
        left: '50%',
        transform: 'translateX(-50%)',
        top: `${targetRect.top + targetRect.height + 12}px`,
      };
    } else if (canPlaceAbove) {
      cardStyle = {
        width: `${cardWidth}px`,
        left: '50%',
        transform: 'translateX(-50%)',
        bottom: `${viewport.height - targetRect.top + 12}px`,
      };
    } else {
      cardStyle = {
        width: `${cardWidth}px`,
        left: '50%',
        transform: 'translateX(-50%)',
        top: `${Math.max(12, Math.min(Math.max(12, viewport.height - cardEstHeight - 12), targetRect.top + 12))}px`,
      };
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="新手引导"
    >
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
        className="fixed rounded-2xl bg-slate-900 border border-fuchsia-500/40 shadow-2xl p-4 space-y-3 z-10"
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
