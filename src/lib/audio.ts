import { useCallback, useMemo, useRef } from 'react';

type SoundName = 'join' | 'count' | 'open' | 'close' | 'reveal' | 'score' | 'winner';

export function useHostAudio() {
  const contextRef = useRef<AudioContext | null>(null);
  const gainRef = useRef<GainNode | null>(null);
  const mutedRef = useRef(false);
  const volumeRef = useRef(0.55);

  const ensure = useCallback(() => {
    if (!contextRef.current) {
      const context = new AudioContext();
      const gain = context.createGain();
      gain.gain.value = mutedRef.current ? 0 : volumeRef.current;
      gain.connect(context.destination);
      contextRef.current = context;
      gainRef.current = gain;
    }
    if (contextRef.current.state === 'suspended') void contextRef.current.resume();
    return contextRef.current;
  }, []);

  const setMuted = useCallback((muted: boolean) => {
    mutedRef.current = muted;
    if (gainRef.current) gainRef.current.gain.value = muted ? 0 : volumeRef.current;
  }, []);

  const setVolume = useCallback((volume: number) => {
    volumeRef.current = volume;
    if (gainRef.current && !mutedRef.current) gainRef.current.gain.value = volume;
  }, []);

  const tone = useCallback((frequency: number, duration: number, when = 0, type: OscillatorType = 'square', level = 0.32) => {
    const context = ensure();
    if (mutedRef.current || !gainRef.current) return;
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

  return useMemo(() => ({ unlock: ensure, play, setMuted, setVolume }), [ensure, play, setMuted, setVolume]);
}
