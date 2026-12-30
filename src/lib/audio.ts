import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';

type SoundName = 'join' | 'count' | 'open' | 'close' | 'reveal' | 'score' | 'winner';

export function useHostAudio(volume: number) {
  const contextRef = useRef<AudioContext | null>(null);
  const gainRef = useRef<GainNode | null>(null);
  const volumeRef = useRef(volume);

  useLayoutEffect(() => {
    volumeRef.current = volume;
    if (gainRef.current) gainRef.current.gain.value = volume;
  }, [volume]);

  const ensure = useCallback(() => {
    if (!contextRef.current) {
      const context = new AudioContext();
      const gain = context.createGain();
      gain.gain.value = volumeRef.current;
      gain.connect(context.destination);
      contextRef.current = context;
      gainRef.current = gain;
    }
    if (contextRef.current.state === 'suspended') void contextRef.current.resume();
    return contextRef.current;
  }, []);

  const tone = useCallback((frequency: number, duration: number, when = 0, type: OscillatorType = 'square', level = 0.32) => {
    const context = ensure();
    if (volumeRef.current === 0 || !gainRef.current) return;
    const oscillator = context.createOscillator();
    const localGain = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, context.currentTime + when);
    localGain.gain.setValueAtTime(0.0001, context.currentTime + when);
    localGain.gain.exponentialRampToValueAtTime(level, context.currentTime + when + 0.012);
    localGain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + when + duration);
    oscillator.connect(localGain).connect(gainRef.current);
    oscillator.start(context.currentTime + when);
    oscillator.stop(context.currentTime + when + duration + 0.025);
  }, [ensure]);

  const play = useCallback((name: SoundName) => {
    if (name === 'join') {
      tone(440, 0.07, 0, 'square'); tone(660, 0.12, 0.08, 'square');
    } else if (name === 'count') {
      tone(260, 0.18, 0, 'triangle', 0.25); tone(130, 0.14, 0, 'sine', 0.14);
    } else if (name === 'open') {
      tone(370, 0.08, 0, 'square'); tone(550, 0.12, 0.09, 'square');
    } else if (name === 'close') {
      tone(440, 0.08, 0, 'sawtooth'); tone(240, 0.17, 0.1, 'sawtooth');
    } else if (name === 'reveal') {
      tone(260, 0.13, 0, 'sawtooth'); tone(390, 0.13, 0.11, 'sawtooth'); tone(590, 0.2, 0.22, 'square');
    } else if (name === 'score') {
      tone(523, 0.1, 0, 'square'); tone(659, 0.1, 0.1, 'square'); tone(784, 0.17, 0.2, 'square');
    } else {
      tone(392, 0.1, 0, 'square'); tone(523, 0.1, 0.1, 'square'); tone(659, 0.1, 0.2, 'square'); tone(784, 0.35, 0.31, 'square');
    }
  }, [tone]);

  return useMemo(() => ({ unlock: ensure, play }), [ensure, play]);
}
