import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import WaveSurfer from 'wavesurfer.js';
import { Pause, Play, RotateCcw } from 'lucide-react';

export interface PlaybackState {
  currentTime: number;
  duration: number;
  isPlaying: boolean;
}

interface WaveformPlayerProps {
  audioUrl: string;
  onPlaybackChange?: (state: PlaybackState) => void;
  seekToTime?: { time: number; nonce: number } | null;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function isAbortError(err: unknown): boolean {
  if (err instanceof Error && err.name === 'AbortError') return true;
  if (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name?: unknown }).name === 'AbortError'
  ) {
    return true;
  }
  return false;
}

export default function WaveformPlayer({
  audioUrl,
  onPlaybackChange,
  seekToTime,
}: WaveformPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WaveSurfer | null>(null);
  const onPlaybackChangeRef = useRef(onPlaybackChange);
  const lastReportedTimeRef = useRef<number>(-1);
  const lastSeekNonceRef = useRef<number | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  useEffect(() => {
    onPlaybackChangeRef.current = onPlaybackChange;
  }, [onPlaybackChange]);

  useEffect(() => {
    if (!containerRef.current) return;

    let disposed = false;
    lastReportedTimeRef.current = -1;
    lastSeekNonceRef.current = null;

    setIsPlaying(false);
    setIsReady(false);
    setLoadError(null);
    setCurrentTime(0);
    setDuration(0);
    onPlaybackChangeRef.current?.({ currentTime: 0, duration: 0, isPlaying: false });

    const ws = WaveSurfer.create({
      container: containerRef.current,
      waveColor: '#64748b',
      progressColor: '#e879f9',
      cursorColor: '#f5d0fe',
      barWidth: 3,
      barGap: 2,
      barRadius: 3,
      height: 64,
    });

    ws.on('ready', () => {
      if (disposed) return;
      const total = ws.getDuration();
      lastReportedTimeRef.current = 0;
      setIsReady(true);
      setLoadError(null);
      setDuration(total);
      onPlaybackChangeRef.current?.({
        currentTime: 0,
        duration: total,
        isPlaying: false,
      });
    });

    ws.on('timeupdate', (t) => {
      if (disposed) return;
      setCurrentTime(t);
      if (Math.abs(t - lastReportedTimeRef.current) >= 0.1) {
        lastReportedTimeRef.current = t;
        onPlaybackChangeRef.current?.({
          currentTime: t,
          duration: ws.getDuration(),
          isPlaying: ws.isPlaying(),
        });
      }
    });

    ws.on('interaction', () => {
      if (disposed) return;
      const t = ws.getCurrentTime();
      lastReportedTimeRef.current = t;
      setCurrentTime(t);
      onPlaybackChangeRef.current?.({
        currentTime: t,
        duration: ws.getDuration(),
        isPlaying: ws.isPlaying(),
      });
    });

    ws.on('play', () => {
      if (disposed) return;
      const t = ws.getCurrentTime();
      lastReportedTimeRef.current = t;
      setIsPlaying(true);
      onPlaybackChangeRef.current?.({
        currentTime: t,
        duration: ws.getDuration(),
        isPlaying: true,
      });
    });

    ws.on('pause', () => {
      if (disposed) return;
      const t = ws.getCurrentTime();
      lastReportedTimeRef.current = t;
      setIsPlaying(false);
      onPlaybackChangeRef.current?.({
        currentTime: t,
        duration: ws.getDuration(),
        isPlaying: false,
      });
    });

    ws.on('finish', () => {
      if (disposed) return;
      const total = ws.getDuration();
      lastReportedTimeRef.current = total;
      setIsPlaying(false);
      setCurrentTime(total);
      onPlaybackChangeRef.current?.({
        currentTime: total,
        duration: total,
        isPlaying: false,
      });
    });

    ws.on('error', (err) => {
      if (disposed || isAbortError(err)) return;
      setIsReady(false);
      setIsPlaying(false);
      setLoadError('音频加载失败，请点击重试或直接导出 MP3');
      onPlaybackChangeRef.current?.({
        currentTime: 0,
        duration: 0,
        isPlaying: false,
      });
    });

    wsRef.current = ws;
    ws.load(audioUrl).catch((err) => {
      if (disposed || isAbortError(err)) return;
    });

    return () => {
      disposed = true;
      try {
        ws.destroy();
      } catch {
        // 忽略销毁阶段的中止异常
      }
      wsRef.current = null;
    };
  }, [audioUrl, reloadNonce]);

  useEffect(() => {
    if (!seekToTime || !isReady || !wsRef.current) return;
    if (lastSeekNonceRef.current === seekToTime.nonce) return;

    lastSeekNonceRef.current = seekToTime.nonce;
    const total = wsRef.current.getDuration();
    const clamped = total > 0 ? Math.max(0, Math.min(total, seekToTime.time)) : 0;
    wsRef.current.setTime(clamped);
    lastReportedTimeRef.current = clamped;
    setCurrentTime(clamped);
    onPlaybackChangeRef.current?.({
      currentTime: clamped,
      duration: total,
      isPlaying: wsRef.current.isPlaying(),
    });
  }, [seekToTime, isReady]);

  const togglePlay = () => {
    if (!wsRef.current || !isReady || loadError) return;
    Promise.resolve(wsRef.current.playPause()).catch(() => {});
  };

  const seekBy = (deltaSeconds: number) => {
    if (!wsRef.current || !isReady || loadError) return;
    const total = wsRef.current.getDuration();
    const next =
      total > 0
        ? Math.max(0, Math.min(total, wsRef.current.getCurrentTime() + deltaSeconds))
        : 0;
    wsRef.current.setTime(next);
    lastReportedTimeRef.current = next;
    setCurrentTime(next);
    onPlaybackChangeRef.current?.({
      currentTime: next,
      duration: total,
      isPlaying: wsRef.current.isPlaying(),
    });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!isReady || loadError) return;
    if (e.key === ' ' || e.code === 'Space') {
      if (e.target === e.currentTarget) {
        e.preventDefault();
        togglePlay();
      }
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      seekBy(-5);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      seekBy(5);
    }
  };

  return (
    <div
      role="region"
      aria-label="音频波形播放器"
      tabIndex={0}
      onKeyDown={handleKeyDown}
      className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 space-y-2.5 focus:outline-none focus:ring-1 focus:ring-fuchsia-500/50"
    >
      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={!isReady || Boolean(loadError)}
          onClick={togglePlay}
          className="w-10 h-10 rounded-full bg-gradient-to-br from-fuchsia-500 to-violet-500 text-white flex items-center justify-center shrink-0 shadow-lg shadow-fuchsia-500/25 disabled:opacity-40"
          aria-label={isPlaying ? '暂停' : '播放'}
        >
          {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
        </button>

        <div className="flex-1 min-w-0">
          <div ref={containerRef} className="w-full cursor-pointer" />
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400 px-1">
        <span className="shrink-0">{formatTime(currentTime)}</span>
        {loadError ? (
          <div className="flex items-center gap-1.5 text-rose-400 min-w-0">
            <span className="truncate">{loadError}</span>
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-200 hover:border-fuchsia-400"
            >
              <RotateCcw className="w-2.5 h-2.5" />
              <span>重试</span>
            </button>
          </div>
        ) : (
          <span className="truncate">
            {isReady ? '点击波形跳转 · 空格播放 · ←/→ 快进退 5 秒' : '波形加载中...'}
          </span>
        )}
        <span className="shrink-0">{formatTime(duration)}</span>
      </div>
    </div>
  );
}
