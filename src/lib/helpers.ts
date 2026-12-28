import { useEffect, useState } from 'react';

export function useNow(interval = 100): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), interval);
    return () => window.clearInterval(timer);
  }, [interval]);
  return now;
}

export function secondsLeft(deadlineAt: number | null, now: number): number {
  return deadlineAt ? Math.max(0, Math.ceil((deadlineAt - now) / 1000)) : 0;
}

export function getSessionToken(): string {
  const key = 'goal-panic-session-token';
  const stored = window.localStorage.getItem(key);
  if (stored && stored.length >= 16) return stored;
  const token = window.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
  window.localStorage.setItem(key, token);
  return token;
}

export function initials(name: string): string {
  return name.split(' ').filter(Boolean).slice(0, 2).map((piece) => piece[0]).join('').toUpperCase();
}
