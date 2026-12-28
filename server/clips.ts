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
};

function playerDisplayName(value: string): string {
  return value
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

/** Reads only names and paths; clip outcomes never leave this module's server-side result. */
export function scanClips(directory: string): Clip[] {
  const absoluteDirectory = resolve(directory);
  if (!existsSync(absoluteDirectory)) {
    console.warn(`[GOAL PANIC] Video directory not found: ${absoluteDirectory}`);
    return [];
  }

  const clips: Clip[] = [];
  for (const filename of readdirSync(absoluteDirectory)) {
    const match = /^([gm])_(.+)_([0-9]+(?:\.[0-9]+)?)\.mp4$/i.exec(filename);
    if (!match) {
      console.warn(`[GOAL PANIC] Ignoring malformed video filename: ${filename}`);
      continue;
    }

    const [, rawOutcome, rawPlayer, rawTimestamp] = match;
    const pauseAt = Number(rawTimestamp);
    if (!Number.isFinite(pauseAt) || pauseAt <= 0 || !rawPlayer.trim()) {
      console.warn(`[GOAL PANIC] Ignoring invalid video metadata: ${filename}`);
      continue;
    }

    clips.push({
      id: randomUUID().replaceAll('-', ''),
      filePath: resolve(absoluteDirectory, filename),
      filename,
      playerName: playerDisplayName(rawPlayer),
      pauseAt,
      outcome: rawOutcome.toLowerCase() === 'g' ? 'goal' : 'no_goal',
    });
  }

  console.log(`[GOAL PANIC] Found ${clips.length} playable video clip${clips.length === 1 ? '' : 's'}.`);
  return clips;
}
