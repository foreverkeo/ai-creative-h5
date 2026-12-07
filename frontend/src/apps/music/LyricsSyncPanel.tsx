import { useEffect, useMemo, useRef } from 'react';

interface LyricsSyncPanelProps {
  lyrics: string;
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  onSeek?: (seconds: number) => void;
}

type LyricEntry = {
  kind: 'lyric';
  id: string;
  text: string;
  startTime: number;
  hasExact: boolean;
  afterSection: boolean;
};

type ParsedItem =
  | { kind: 'section'; id: string; label: string }
  | LyricEntry;

const SECTION_LABELS: Record<string, string> = {
  intro: '前奏',
  verse: '主歌',
  chorus: '副歌',
  bridge: '桥段',
  outro: '尾声',
  instrumental: '间奏',
  interlude: '间奏',
  solo: '独奏',
  rap: '说唱',
  hook: '记忆点',
  prechorus: '导歌',
  'pre-chorus': '导歌',
  'pre chorus': '导歌',
  前奏: '前奏',
  主歌: '主歌',
  副歌: '副歌',
  桥段: '桥段',
  尾奏: '尾声',
  尾声: '尾声',
  间奏: '间奏',
  导歌: '导歌',
  说唱: '说唱',
};

const LRC_PREFIX_RE = /^(?:\[\s*\d{1,2}:\d{2}(?:\.\d{1,3})?\s*\]\s*)+/;
const LRC_TAG_G = /\[\s*(\d{1,2}):(\d{2}(?:\.\d{1,3})?)\s*\]/g;
const LRC_META_RE = /^\[(ti|ar|al|by|offset|length|re|ve):.*\]$/i;
const DOUBLE_BRACKET_RE = /^\[\[\s*([^\]]+?)\s*\]\]$/;
const GENERIC_SECTION_RE = /^\[([^\]]{1,32})\]$/;
const EMPTY_BRACKET_PREFIX_RE = /^\[\s*\]\s*/;

function formatSectionLabel(rawTag: string): string {
  const cleaned = rawTag.trim();
  if (/^[a-z]\d+$/i.test(cleaned)) {
    return `段落 ${cleaned.toUpperCase()}`;
  }

  const colonIdx = cleaned.search(/[:：]/);
  const head = (colonIdx >= 0 ? cleaned.slice(0, colonIdx) : cleaned).trim();
  const modifier = colonIdx >= 0 ? cleaned.slice(colonIdx + 1).trim() : '';

  const headLower = head.toLowerCase();
  let mappedHead = SECTION_LABELS[headLower] || SECTION_LABELS[head];

  if (!mappedHead) {
    const numberedMatch = head.match(
      /^(pre[-\s]?chorus|intro|verse|chorus|bridge|outro|instrumental|interlude|solo|rap|hook|前奏|主歌|副歌|桥段|尾奏|尾声|间奏|导歌|说唱)\s*#?\s*(\d+)?$/i,
    );
    if (numberedMatch) {
      const baseKey = numberedMatch[1].toLowerCase().replace(/\s+/g, ' ');
      const baseLabel = SECTION_LABELS[baseKey] || SECTION_LABELS[numberedMatch[1]] || numberedMatch[1];
      mappedHead = numberedMatch[2] ? `${baseLabel} ${numberedMatch[2]}` : baseLabel;
    } else {
      mappedHead = head;
    }
  }

  return modifier ? `${mappedHead} · ${modifier}` : mappedHead;
}

function estimateLineWeight(text: string): number {
  const clean = text.replace(/[\s，。！？,.!?()（）]/g, '');
  const len = Math.max(1, clean.length);
  return Math.sqrt(len) * 2 + len * 0.45;
}

function isLikelySectionTag(inner: string): boolean {
  const s = inner.trim();
  if (!s) return false;
  if (/^\d+(?::\d+)?(?:\.\d+)?$/.test(s)) return false;
  if (s.includes(':')) {
    const head = s.split(':')[0].trim().toLowerCase();
    return Boolean(
      SECTION_LABELS[head] ||
        /^(pre[-\s]?chorus|intro|verse|chorus|bridge|outro|instrumental|interlude|solo|rap|hook|前奏|主歌|副歌|桥段|尾奏|尾声|间奏|导歌|说唱)(\s*#?\s*\d+)?$/i.test(
          head,
        ),
    );
  }
  return true;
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

  const { items, sortedLyricIndices, hasExactTimestamps } = useMemo(() => {
    const rawLines = lyrics.split(/\r?\n/);
    const parsed: ParsedItem[] = [];
    let singableCount = 0;
    let exactCount = 0;
    let hasMultiTimestamp = false;
    let pendingSectionBreak = false;

    rawLines.forEach((rawLine, idx) => {
      const trimmed = rawLine.trim();
      if (!trimmed) return;

      if (LRC_META_RE.test(trimmed)) {
        return;
      }

      const prefixMatch = trimmed.match(LRC_PREFIX_RE);
      if (prefixMatch) {
        const text = trimmed
          .slice(prefixMatch[0].length)
          .replace(EMPTY_BRACKET_PREFIX_RE, '')
          .trim();
        if (text) {
          const matches = Array.from(prefixMatch[0].matchAll(LRC_TAG_G));
          if (matches.length > 1) {
            hasMultiTimestamp = true;
          }
          matches.forEach((m, mIdx) => {
            exactCount += 1;
            singableCount += 1;
            parsed.push({
              kind: 'lyric',
              id: `l-${idx}-${mIdx}`,
              text,
              startTime: Number(m[1]) * 60 + Number(m[2]),
              hasExact: true,
              afterSection: mIdx === 0 ? pendingSectionBreak : false,
            });
          });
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

      const genericMatch = trimmed.match(GENERIC_SECTION_RE);
      if (genericMatch && isLikelySectionTag(genericMatch[1])) {
        parsed.push({
          kind: 'section',
          id: `s-${idx}`,
          label: formatSectionLabel(genericMatch[1]),
        });
        pendingSectionBreak = true;
        return;
      }

      const cleaned = trimmed.replace(EMPTY_BRACKET_PREFIX_RE, '').trim();
      if (!cleaned) return;

      singableCount += 1;
      parsed.push({
        kind: 'lyric',
        id: `l-${idx}`,
        text: cleaned,
        startTime: 0,
        hasExact: false,
        afterSection: pendingSectionBreak,
      });
      pendingSectionBreak = false;
    });

    // 多时间戳压缩行按时间展开排序，让副歌重复在时间轴自然展示
    let finalItems: ParsedItem[] = parsed;
    if (hasMultiTimestamp && exactCount === singableCount && singableCount > 0) {
      const lyricOnly = parsed
        .filter((item): item is LyricEntry => item.kind === 'lyric')
        .sort((a, b) => a.startTime - b.startTime);
      finalItems = lyricOnly;
    }

    const singableIndices: number[] = [];
    finalItems.forEach((item, idx) => {
      if (item.kind === 'lyric') singableIndices.push(idx);
    });

    const isExact = exactCount > 0;

    if (exactCount === 0 && singableIndices.length > 0 && duration > 0) {
      // 纯文本歌词：根据字数与段落间隔加权估算
      const leadIn = duration > 25 ? Math.min(8, duration * 0.045) : duration * 0.02;
      const tailOut = leadIn;
      const usableDuration = Math.max(1, duration - leadIn - tailOut);

      const weights = singableIndices.map((itemIdx, pos) => {
        const entry = finalItems[itemIdx] as LyricEntry;
        const gapWeight = pos > 0 && entry.afterSection ? 3.5 : 0;
        return gapWeight + estimateLineWeight(entry.text);
      });
      const totalWeight = weights.reduce((sum, w) => sum + w, 0) || 1;

      let accWeight = 0;
      singableIndices.forEach((itemIdx, pos) => {
        const entry = finalItems[itemIdx] as LyricEntry;
        if (pos > 0 && entry.afterSection) {
          accWeight += 3.5;
        }
        entry.startTime = leadIn + (accWeight / totalWeight) * usableDuration;
        accWeight += estimateLineWeight(entry.text);
      });
    } else if (exactCount > 0 && exactCount < singableIndices.length) {
      // 混杂时间戳：保留已有精确点，对缺失时间戳的连续区间按权重线性插值
      let cursor = 0;
      while (cursor < singableIndices.length) {
        const curEntry = finalItems[singableIndices[cursor]] as LyricEntry;
        if (curEntry.hasExact) {
          cursor += 1;
          continue;
        }
        const gapStart = cursor;
        while (
          cursor < singableIndices.length &&
          !(finalItems[singableIndices[cursor]] as LyricEntry).hasExact
        ) {
          cursor += 1;
        }
        const gapEnd = cursor; // exclusive
        const prevTime =
          gapStart > 0 ? (finalItems[singableIndices[gapStart - 1]] as LyricEntry).startTime : 0;
        const nextTime =
          gapEnd < singableIndices.length
            ? (finalItems[singableIndices[gapEnd]] as LyricEntry).startTime
            : duration > prevTime
              ? duration
              : prevTime + (gapEnd - gapStart) * 3;
        const span = Math.max(0.5, nextTime - prevTime);
        const gapIndices = singableIndices.slice(gapStart, gapEnd);
        const gapWeights = gapIndices.map((idx) =>
          estimateLineWeight((finalItems[idx] as LyricEntry).text),
        );
        const gapTotal = gapWeights.reduce((s, w) => s + w, 0) || 1;
        let acc = 0;
        gapIndices.forEach((idx, i) => {
          const entry = finalItems[idx] as LyricEntry;
          const stepOffset = gapStart > 0 ? acc + gapWeights[i] * 0.5 : acc;
          entry.startTime = prevTime + (stepOffset / gapTotal) * span;
          acc += gapWeights[i];
        });
      }
    }

    const sortedIndices = [...singableIndices].sort((a, b) => {
      const ta = (finalItems[a] as LyricEntry).startTime;
      const tb = (finalItems[b] as LyricEntry).startTime;
      return ta - tb;
    });

    return {
      items: finalItems,
      sortedLyricIndices: sortedIndices,
      hasExactTimestamps: isExact,
    };
  }, [lyrics, duration]);

  const activeItemIdx = useMemo(() => {
    if (sortedLyricIndices.length === 0) return -1;
    if (!hasExactTimestamps && duration <= 0) return -1;
    if (currentTime <= 0.05 && !isPlaying) return -1;

    const targetTime = currentTime + 0.15;
    let lo = 0;
    let hi = sortedLyricIndices.length - 1;
    let ans = sortedLyricIndices[0];

    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const candidateIdx = sortedLyricIndices[mid];
      const entry = items[candidateIdx] as LyricEntry;
      if (entry.startTime <= targetTime) {
        ans = candidateIdx;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return ans;
  }, [items, sortedLyricIndices, hasExactTimestamps, currentTime, duration, isPlaying]);

  useEffect(() => {
    if (activeItemIdx < 0) return;
    if (Date.now() < userScrollUntilRef.current) return;

    const container = containerRef.current;
    const lineEl = lineRefs.current[activeItemIdx];
    if (!container || !lineEl) return;

    const containerRect = container.getBoundingClientRect();
    const lineRect = lineEl.getBoundingClientRect();
    const offsetInContainer = lineRect.top - containerRect.top + container.scrollTop;
    const targetTop = offsetInContainer - container.clientHeight / 2 + lineRect.height / 2;
    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: 'smooth',
    });
  }, [activeItemIdx]);

  const pauseAutoScroll = () => {
    userScrollUntilRef.current = Date.now() + 4000;
  };

  const activeTime =
    activeItemIdx >= 0 && items[activeItemIdx]?.kind === 'lyric'
      ? (items[activeItemIdx] as LyricEntry).startTime
      : null;
  const canSeek = duration > 0 || hasExactTimestamps;

  return (
    <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-slate-300">歌曲歌词</span>
        <span className="text-[10px] text-slate-500">
          {items.length === 0
            ? '暂无歌词'
            : hasExactTimestamps
              ? '精准同步 · 点击歌词可跳转'
              : duration > 0
                ? '随播放自动滚动 · 点击歌词可跳转'
                : '播放音频后随进度自动滚动'}
        </span>
      </div>

      {items.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-500">暂无歌词内容</div>
      ) : (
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
            const isPast = activeTime !== null && !isActive && item.startTime < activeTime;

            return (
              <button
                key={item.id}
                ref={(el) => {
                  if (el) {
                    lineRefs.current[idx] = el;
                  } else {
                    delete lineRefs.current[idx];
                  }
                }}
                type="button"
                disabled={!canSeek}
                onClick={() => {
                  if (canSeek) {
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
      )}
    </div>
  );
}
