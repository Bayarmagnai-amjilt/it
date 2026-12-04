'use client';

import { useEffect, useRef, useState } from 'react';
import { cn } from '@/components/ui';
import { mn } from '@/locales/mn';

/** 2400000 ms → "40:00", 65000 → "1:05". */
export function formatClock(ms: number): string {
  const total = Math.ceil(Math.max(0, ms) / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/**
 * The whole-quiz clock: counts down from what the server said was left of the
 * quiz (minutes:seconds). The server keeps the real deadline; this only shows
 * it, and calls onEnd once when it reaches zero.
 */
export function ExamClock({ remainingMs, durationMin, onEnd }: { remainingMs: number; durationMin: number; onEnd?: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  const endAt = useRef(Date.now() + remainingMs);
  const ended = useRef(false);

  // every answer brings a fresh number from the server
  useEffect(() => {
    endAt.current = Date.now() + remainingMs;
    ended.current = false;
  }, [remainingMs]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  const left = Math.max(0, endAt.current - now);
  useEffect(() => {
    if (left === 0 && !ended.current) {
      ended.current = true;
      onEnd?.();
    }
  }, [left, onEnd]);

  const share = durationMin > 0 ? left / (durationMin * 60000) : 0;
  const low = left <= 5 * 60000;
  return (
    <div
      className={cn(
        'sticky top-2 z-10 flex items-center gap-3 rounded-2xl border-[3px] border-ink-900 px-4 py-2 shadow-brut-sm',
        low ? 'bg-blush-100' : 'bg-white',
      )}
      role="timer"
      aria-live="off"
    >
      <span className="font-heading text-lg font-bold text-ink-900">⏱️ {mn.play.examLeft}</span>
      <div className="relative h-4 flex-1 overflow-hidden rounded-full border-[3px] border-ink-900 bg-white">
        <div
          className={cn('h-full transition-[width] duration-500 ease-linear', low ? 'bg-blush-400' : 'bg-mint-500')}
          style={{ width: `${Math.min(100, share * 100)}%` }}
        />
      </div>
      <span className="min-w-20 text-right font-heading text-2xl font-bold tabular-nums text-ink-900">{formatClock(left)}</span>
    </div>
  );
}
