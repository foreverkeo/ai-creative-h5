import { useEffect, useMemo, useRef } from 'react';

interface LyricsSyncPanelProps {
  lyrics: string;
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  onSeek?: (seconds: number) => void;
}

type ParsedItem =
  | { kind: 'section'; id: string; label: string }
  | { kind: 'lyric'; id: string; text: string; startTime: number; afterSection: boolean };

const SECTION_LABELS: Record<string, string> = {
  intro: '前奏',
  verse: '主歌',
  chorus: '副歌',
  bridge: '桥段',
  outro: '尾声',
  instrumental: '间奏',
  rap: '说唱',
  prechorus: '导歌',
  'pre-chorus': '导歌',
};

const LRC_LINE_RE = /^\[\s*(\d{1,2}):(\d{2}(?:\.\d{1,3})?)\s*\]\s*(.*)$/;
const DOUBLE_BRACKET_RE = /^\[\[\s*([^\]]+?)\s*\]\]$/;
const SINGLE_TAG_RE = /^\[([a-zA-Z][a-zA-Z0-9\s_-]{0,20})\]$/;
const EMPTY_BRACKET_PREFIX_RE = /^\[\s*\]\s*/;

function formatSectionLabel(rawTag: string): string {
  const key = rawTag.trim().toLowerCase();
  if (SECTION_LABELS[key]) return SECTION_LABELS[key];
  if (/^[a-z]\d+$/i.test(rawTag.trim())) {
    return `段落 ${rawTag.trim().toUpperCase()}`;
  }
  return rawTag.trim();
}

function estimateLineWeight(text: string): number {
  const clean = text.replace(/[\s，。！？,.!?()（）]/g, '');
  const len = Math.max(1, clean.length);
  return Math.sqrt(len) * 2 + len * 0.45;
}

export default function LyricsSyncPanel({
  lyrics,
  currentTime,
  duration,
  isPlaying,
  onSeek,
}: LyricsSyncPanelProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const userScrollUntilRef = useRef<number>(0);

  const { items, lyricIndices, hasExactTimestamps } = useMemo(() => {
    const rawLines = lyrics.split(/\r?\n/);
    const parsed: ParsedItem[] = [];
    const singableIdxList: number[] = [];
    let exactCount = 0;
    let pendingSectionBreak = false;

    rawLines.forEach((rawLine, idx) => {
      const trimmed = rawLine.trim();
      if (!trimmed) return;

      const lrcMatch = trimmed.match(LRC_LINE_RE);
      if (lrcMatch) {
        const mins = Number(lrcMatch[1]);
        const secs = Number(lrcMatch[2]);
        const text = lrcMatch[3].replace(EMPTY_BRACKET_PREFIX_RE, '').trim();
        if (text) {
          exactCount += 1;
          const itemIdx = parsed.length;
          parsed.push({
            kind: 'lyric',
            id: `l-${idx}`,
            text,
            startTime: mins * 60 + secs,
            afterSection: pendingSectionBreak,
          });
          singableIdxList.push(itemIdx);
          pendingSectionBreak = false;
        }
        return;
      }

      const doubleMatch = trimmed.match(DOUBLE_BRACKET_RE);
      if (doubleMatch) {
        parsed.push({
          kind: 'section',
          id: `s-${idx}`,
          label: formatSectionLabel(doubleMatch[1]),
        });
        pendingSectionBreak = true;
        return;
      }

      const singleMatch = trimmed.match(SINGLE_TAG_RE);
      if (singleMatch) {
        parsed.push({
          kind: 'section',
          id: `s-${idx}`,
          label: formatSectionLabel(singleMatch[1]),
        });
        pendingSectionBreak = true;
        return;
      }

      const cleaned = trimmed.replace(EMPTY_BRACKET_PREFIX_RE, '').trim();
      if (!cleaned) return;

      const itemIdx = parsed.length;
      parsed.push({
        kind: 'lyric',
        id: `l-${idx}`,
        text: cleaned,
        startTime: 0,
        afterSection: pendingSectionBreak,
      });
      singableIdxList.push(itemIdx);
      pendingSectionBreak = false;
    });

    const isExact = exactCount > 0 && exactCount === singableIdxList.length;

    if (!isExact && singableIdxList.length > 0 && duration > 0) {
      const leadIn = duration > 25 ? Math.min(8, duration * 0.045) : duration * 0.02;
      const tailOut = leadIn;
      const usableDuration = Math.max(1, duration - leadIn - tailOut);

      const weights = singableIdxList.map((itemIdx, pos) => {
        const entry = parsed[itemIdx];
        if (entry.kind !== 'lyric') return 1;
        const gapWeight = pos > 0 && entry.afterSection ? 3.5 : 0;
        return gapWeight + estimateLineWeight(entry.text);
      });
      const totalWeight = weights.reduce((sum, w) => sum + w, 0) || 1;

      let accWeight = 0;
      singableIdxList.forEach((itemIdx, pos) => {
        const entry = parsed[itemIdx];
        if (entry.kind !== 'lyric') return;
        if (pos > 0 && entry.afterSection) {
          accWeight += 3.5;
        }
        entry.startTime = leadIn + (accWeight / totalWeight) * usableDuration;
        accWeight += estimateLineWeight(entry.text);
      });
    }

    return {
      items: parsed,
      lyricIndices: singableIdxList,
      hasExactTimestamps: isExact,
    };
  }, [lyrics, duration]);

  const activeItemIdx = useMemo(() => {
    if (lyricIndices.length === 0 || duration <= 0) return -1;
    if (currentTime <= 0.05 && !isPlaying) return -1;

    let active = lyricIndices[0];
    for (const itemIdx of lyricIndices) {
      const entry = items[itemIdx];
      if (entry.kind === 'lyric' && entry.startTime <= currentTime + 0.15) {
        active = itemIdx;
      } else {
        break;
      }
    }
    return active;
  }, [items, lyricIndices, currentTime, duration, isPlaying]);

  useEffect(() => {
    if (activeItemIdx < 0) return;
    if (Date.now() < userScrollUntilRef.current) return;

    const container = containerRef.current;
    const lineEl = lineRefs.current[activeItemIdx];
    if (!container || !lineEl) return;

    const targetTop =
      lineEl.offsetTop - container.clientHeight / 2 + lineEl.clientHeight / 2;
    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: 'smooth',
    });
  }, [activeItemIdx]);

  const pauseAutoScroll = () => {
    userScrollUntilRef.current = Date.now() + 4000;
  };

  return (
    <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-slate-300">歌曲歌词</span>
        <span className="text-[10px] text-slate-500">
          {hasExactTimestamps
            ? '精准同步 · 点击歌词可跳转'
            : duration > 0
              ? '随播放自动滚动 · 点击歌词可跳转'
              : '播放音频后随进度自动滚动'}
        </span>
      </div>

      <div
        ref={containerRef}
        onWheel={pauseAutoScroll}
        onTouchStart={pauseAutoScroll}
        onPointerDown={pauseAutoScroll}
        className="relative h-64 md:h-[290px] overflow-y-auto pr-1.5 lyrics-scroll space-y-1"
      >
        {items.map((item, idx) => {
          if (item.kind === 'section') {
            return (
              <div key={item.id} className="pt-2 first:pt-0 pb-0.5 px-2">
                <span className="inline-block text-[10px] font-medium px-2 py-0.5 rounded-full bg-slate-800/90 text-fuchsia-300/80 border border-slate-700/70">
                  {item.label}
                </span>
              </div>
            );
          }

          const isActive = idx === activeItemIdx;
          const isPast = activeItemIdx >= 0 && idx < activeItemIdx;

          return (
            <button
              key={item.id}
              ref={(el) => {
                lineRefs.current[idx] = el;
              }}
              type="button"
              disabled={duration <= 0}
              onClick={() => {
                if (duration > 0) {
                  userScrollUntilRef.current = 0;
                  onSeek?.(item.startTime);
                }
              }}
              className={`w-full text-left flex items-center gap-2 transition-all duration-200 rounded-r-lg px-2.5 py-1.5 text-xs leading-relaxed ${
                isActive
                  ? 'bg-fuchsia-500/15 border-l-2 border-fuchsia-400 text-white font-semibold shadow-sm'
                  : isPast
                    ? 'border-l-2 border-transparent text-slate-400/75 hover:text-slate-200 hover:bg-slate-800/40'
                    : 'border-l-2 border-transparent text-slate-300/90 hover:text-white hover:bg-slate-800/40'
              } disabled:cursor-default disabled:hover:bg-transparent`}
            >
              {isActive && (
                <span className="w-1.5 h-1.5 rounded-full bg-fuchsia-400 shadow-[0_0_8px_rgba(232,121,249,0.9)] shrink-0" />
              )}
              <span className="break-words">{item.text}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
