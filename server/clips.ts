import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Choice } from '../shared/config.js';

export type Clip = {
  id: string;
  filePath: string;
  filename: string;
  playerName: string;
  pauseAt: number;
  outcome: Choice;
  isBonus: boolean;
};

function playerDisplayName(value: string): string {
  return value
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

export function parseClipFilename(filename: string, directory: string): Clip | null {
  const match = /^(b_)?([gm])_(.+)_([0-9]+(?:\.[0-9]+)?)\.mp4$/i.exec(filename);
  if (!match) return null;
  const [, bonusPrefix, rawOutcome, rawPlayer, rawTimestamp] = match;
  const pauseAt = Number(rawTimestamp);
  const playerName = playerDisplayName(rawPlayer);
  if (!Number.isFinite(pauseAt) || pauseAt <= 0 || !playerName.trim()) return null;
  return {
    id: randomUUID().replaceAll('-', ''),
    filePath: resolve(directory, filename),
    filename,
    playerName,
    pauseAt,
    outcome: rawOutcome.toLowerCase() === 'g' ? 'goal' : 'no_goal',
    isBonus: Boolean(bonusPrefix),
  };
}

/** Reads only names and paths; clip outcomes never leave this module's server-side result. */
export function scanClips(directory: string): Clip[] {
  const absoluteDirectory = resolve(directory);
  if (!existsSync(absoluteDirectory)) {
    console.warn(`[GOAL GUESSR] Video directory not found: ${absoluteDirectory}`);
    return [];
  }

  const clips: Clip[] = [];
  for (const filename of readdirSync(absoluteDirectory)) {
    const clip = parseClipFilename(filename, absoluteDirectory);
    if (!clip) { console.warn(`[GOAL GUESSR] Ignoring malformed video filename or metadata: ${filename}`); continue; }
    clips.push(clip);
  }

  const bonusCount = clips.filter((clip) => clip.isBonus).length;
  console.log(`[GOAL GUESSR] Found ${clips.length - bonusCount} regular and ${bonusCount} bonus video clips.`);
  return clips;
}
