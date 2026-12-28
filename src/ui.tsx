import { AnimatePresence, motion } from 'motion/react';
import type { CSSProperties, ReactNode } from 'react';
import type { AvatarStyle } from '../shared/config.js';
import type { PublicPlayer, VoteRevealPlayer } from '../shared/types.js';

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`logo ${compact ? 'logo-compact' : ''}`} aria-label="Goal Guessr">
      <span>GOAL GUESSR</span>
    </div>
  );
}

export function FootballGraphic({ className = '' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 280 280" fill="none" aria-hidden="true">
      <circle cx="140" cy="140" r="112" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="140" cy="140" r="98" stroke="currentColor" strokeWidth="1" />
      <path d="M140 81 184 113 167 166h-54l-17-53 44-32Z" stroke="currentColor" strokeWidth="2" />
      <path d="M140 81V43m44 70 36-12m-53 65 22 33m-76-33-22 33m5-86-36-12" stroke="currentColor" strokeWidth="1.5" />
      <path d="M109 46 140 32l31 14m53 49 12 31-7 34m-42 45-19 18h-55l-20-18m-42-45-7-34 12-31" stroke="currentColor" strokeWidth="1.5" />
      <ellipse cx="140" cy="140" rx="136" ry="71" transform="rotate(-29 140 140)" stroke="currentColor" strokeWidth="1" />
      <ellipse cx="140" cy="140" rx="135" ry="72" transform="rotate(28 140 140)" stroke="currentColor" strokeWidth=".75" opacity=".55" />
    </svg>
  );
}

export function ShirtAvatar({ avatar, name, size = 'md' }: { avatar: AvatarStyle; name: string; size?: 'sm' | 'md' | 'lg' }) {
  const style = {
    '--shirt-base': avatar.base,
    '--shirt-stripe': avatar.stripe,
    '--shirt-trim': avatar.trim,
  } as CSSProperties;
  return (
    <span className={`shirt-avatar shirt-${size} shirt-${avatar.pattern}`} style={style} aria-label={`${name}'s shirt`}>
      <span className="shirt-neck" />
    </span>
  );
}

export function PlayerChip({ player, compact = false }: { player: Pick<PublicPlayer, 'name' | 'avatar' | 'connected'> | VoteRevealPlayer; compact?: boolean }) {
  return (
    <motion.div className={`player-chip ${!player.connected ? 'player-offline' : ''} ${compact ? 'player-chip-compact' : ''}`} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} layout>
      <ShirtAvatar avatar={player.avatar} name={player.name} size="sm" />
      <span>{player.name}</span>
      {!player.connected && <i className="offline-mark">OFF</i>}
    </motion.div>
  );
}

export function Icon({ name, size = 24 }: { name: 'goal' | 'miss' | 'cheer' | 'boo' | 'sound' | 'mute' | 'fullscreen' | 'pause' | 'play' | 'skip' | 'users' | 'trophy' | 'tv' | 'wifi' | 'close'; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  if (name === 'goal') return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="m12 8 3.5 2.5-1.3 4.1H9.8l-1.3-4.1L12 8Z" fill="currentColor" strokeWidth="1.2" /><path d="M12 8V3m3.5 7.5 4.7-1.6m-6 5.7 2.9 4.5m-7.3-4.5-2.9 4.5m1.6-8.6L3.8 8.9" strokeWidth="1.4" /></svg>;
  if (name === 'miss') return <svg {...common}><circle cx="12" cy="12" r="8" /><path d="m8.5 8.5 7 7m0-7-7 7" /></svg>;
  if (name === 'cheer' || name === 'boo') return <svg {...common} aria-hidden="true"><g transform={name === 'boo' ? 'rotate(180 12 12)' : undefined}><path d="M7 10v10M15 5.6 14 10h5a2 2 0 0 1 2 2.4l-1.4 6a2 2 0 0 1-2 1.6H5a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2h2l5-6c1-1 3.5-.2 3 1.6Z" /></g></svg>;
  if (name === 'sound') return <svg {...common}><path d="M4 10v4h4l5 4V6L8 10H4Z" /><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7 7 0 0 1 0 11" /></svg>;
  if (name === 'mute') return <svg {...common}><path d="M4 10v4h4l5 4V6L8 10H4Z" /><path d="m17 9 4 4m0-4-4 4" /></svg>;
  if (name === 'fullscreen') return <svg {...common}><path d="M8 3H3v5m13-5h5v5M8 21H3v-5m18 0v5h-5" /></svg>;
  if (name === 'pause') return <svg {...common}><path d="M8 5v14M16 5v14" /></svg>;
  if (name === 'play') return <svg {...common} fill="currentColor"><path stroke="none" d="m8 5 11 7-11 7z" /></svg>;
  if (name === 'skip') return <svg {...common}><path d="m5 5 9 7-9 7V5Zm10 0v14" /></svg>;
  if (name === 'users') return <svg {...common}><circle cx="9" cy="8" r="3" /><path d="M3 20c.5-4 2.5-6 6-6s5.5 2 6 6M16 5a3 3 0 0 1 0 6m2 3c2.1.4 3.1 2.2 3.5 4.5" /></svg>;
  if (name === 'trophy') return <svg {...common}><path d="M7 4h10v5a5 5 0 0 1-10 0V4Z" /><path d="M7 6H3v1a4 4 0 0 0 4 4m10-5h4v1a4 4 0 0 1-4 4M12 14v4m-4 2h8" /></svg>;
  if (name === 'tv') return <svg {...common}><rect x="3" y="6" width="18" height="12" rx="1" /><path d="m8 3 4 3 4-3M8 21h8" /></svg>;
  if (name === 'wifi') return <svg {...common}><path d="M3 9a13 13 0 0 1 18 0M6 12a9 9 0 0 1 12 0m-9 3a4 4 0 0 1 6 0" /><path d="M12 19h.01" /></svg>;
  return <svg {...common}><path d="m6 6 12 12M18 6 6 18" /></svg>;
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="section-label"><span />{children}<span /></div>;
}

export function PhaseWipe({ children, phaseKey }: { children: ReactNode; phaseKey: string }) {
  return <AnimatePresence mode="wait" initial={false}><motion.div key={phaseKey} className="phase-screen" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={{ duration: 0.26, ease: 'easeOut' }}>{children}</motion.div></AnimatePresence>;
}
