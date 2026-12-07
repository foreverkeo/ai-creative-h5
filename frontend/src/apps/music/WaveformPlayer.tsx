import { useEffect, useRef, useState } from 'react';
import WaveSurfer from 'wavesurfer.js';
import { Pause, Play } from 'lucide-react';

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

export default function WaveformPlayer({
  audioUrl,
  onPlaybackChange,
  seekToTime,
}: WaveformPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WaveSurfer | null>(null);
  const onPlaybackChangeRef = useRef(onPlaybackChange);
  onPlaybackChangeRef.current = onPlaybackChange;

  const [isPlaying, setIsPlaying] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  useEffect(() => {
    if (!containerRef.current) return;

    setIsPlaying(false);
    setIsReady(false);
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
      url: audioUrl,
    });

    ws.on('ready', () => {
      const total = ws.getDuration();
      setIsReady(true);
      setDuration(total);
      onPlaybackChangeRef.current?.({
        currentTime: 0,
        duration: total,
        isPlaying: false,
      });
    });
    ws.on('timeupdate', (t) => {
      setCurrentTime(t);
      onPlaybackChangeRef.current?.({
        currentTime: t,
        duration: ws.getDuration(),
        isPlaying: ws.isPlaying(),
      });
    });
    ws.on('interaction', () => {
      const t = ws.getCurrentTime();
      setCurrentTime(t);
      onPlaybackChangeRef.current?.({
        currentTime: t,
        duration: ws.getDuration(),
        isPlaying: ws.isPlaying(),
      });
    });
    ws.on('play', () => {
      setIsPlaying(true);
      onPlaybackChangeRef.current?.({
        currentTime: ws.getCurrentTime(),
        duration: ws.getDuration(),
        isPlaying: true,
      });
    });
    ws.on('pause', () => {
      setIsPlaying(false);
      onPlaybackChangeRef.current?.({
        currentTime: ws.getCurrentTime(),
        duration: ws.getDuration(),
        isPlaying: false,
      });
    });
    ws.on('finish', () => {
      const total = ws.getDuration();
      setIsPlaying(false);
      setCurrentTime(total);
      onPlaybackChangeRef.current?.({
        currentTime: total,
        duration: total,
        isPlaying: false,
      });
    });

    wsRef.current = ws;
    return () => {
      ws.destroy();
      wsRef.current = null;
    };
  }, [audioUrl]);

  useEffect(() => {
    if (!seekToTime || !isReady || !wsRef.current) return;
    const total = wsRef.current.getDuration();
    const clamped = Math.max(0, Math.min(total || seekToTime.time, seekToTime.time));
    wsRef.current.setTime(clamped);
    setCurrentTime(clamped);
    onPlaybackChangeRef.current?.({
      currentTime: clamped,
      duration: total,
      isPlaying: wsRef.current.isPlaying(),
    });
  }, [seekToTime, isReady]);

  const togglePlay = () => {
    wsRef.current?.playPause();
  };

  return (
    <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 space-y-2.5">
      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={!isReady}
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

      <div className="flex items-center justify-between text-[10px] text-slate-400 px-1">
        <span>{formatTime(currentTime)}</span>
        <span>{isReady ? '点击波形任意位置可跳转进度' : '波形加载中...'}</span>
        <span>{formatTime(duration)}</span>
      </div>
    </div>
  );
}
