import type { SimEvent } from '@meridian/sim-core';

export class SoundManager {
  private context?: AudioContext;
  muted = false;
  constructor() {
    try {
      this.muted = localStorage.getItem('meridian-muted') === 'true';
    } catch {
      /* Storage is optional. */
    }
    const unlock = () => {
      if (this.muted || !window.AudioContext) return;
      try {
        this.context ??= new AudioContext();
        if (this.context.state !== 'running') void this.context.resume().catch(() => {});
      } catch {
        /* Play silently on devices without an audio output. */
      }
    };
    window.addEventListener('pointerdown', unlock, { capture: true });
    window.addEventListener('keydown', unlock, { capture: true });
    this.unlock = unlock;
  }
  private readonly unlock: () => void;
  toggle() {
    this.muted = !this.muted;
    if (!this.muted) this.unlock();
    else if (this.context) void this.context.suspend().catch(() => {});
    try {
      localStorage.setItem('meridian-muted', String(this.muted));
    } catch {
      /* Optional preference. */
    }
    return this.muted;
  }
  private tone(
    frequency: number,
    duration: number,
    type: OscillatorType,
    volume: number,
    delay = 0,
    end = frequency,
  ) {
    const ctx = this.context;
    if (this.muted || ctx?.state !== 'running') return;
    const start = ctx.currentTime + delay,
      oscillator = ctx.createOscillator(),
      gain = ctx.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, start);
    oscillator.frequency.exponentialRampToValueAtTime(end, start + duration);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain).connect(ctx.destination);
    oscillator.start(start);
    oscillator.stop(start + duration);
    oscillator.onended = () => {
      oscillator.disconnect();
      gain.disconnect();
    };
  }
  tap() {
    this.tone(380, 0.055, 'triangle', 0.085, 0, 130);
  }
  rustle() {
    const ctx = this.context;
    if (this.muted || ctx?.state !== 'running') return;
    const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.14), ctx.sampleRate),
      samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++)
      samples[i] = (Math.random() * 2 - 1) * Math.sin((i / samples.length) * Math.PI) ** 2 * 0.075;
    const source = ctx.createBufferSource(),
      filter = ctx.createBiquadFilter();
    source.buffer = buffer;
    filter.type = 'bandpass';
    filter.frequency.value = 2100;
    filter.Q.value = 0.8;
    source.connect(filter).connect(ctx.destination);
    source.onended = () => {
      source.disconnect();
      filter.disconnect();
    };
    source.start();
  }
  play(events: readonly SimEvent[]) {
    if (
      events.some((e) =>
        ['VICTORY', 'ERA_ADVANCED', 'CITY_FOUNDED', 'ARMY_FORMED'].includes(e.type),
      )
    ) {
      for (const f of [220, 277.18, 329.63]) this.tone(f, 0.48, 'triangle', 0.048, 0, f * 1.005);
    } else if (events.some((e) => e.type === 'COMBAT_RESOLVED')) {
      this.tone(980, 0.16, 'square', 0.024, 0, 427);
      this.tone(1513, 0.22, 'triangle', 0.055, 0.012, 670);
    } else if (events.some((e) => e.type === 'UNIT_MOVED')) this.tap();
  }
}
