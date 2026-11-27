import type { SimEvent } from '@meridian/sim-core';

const playlists = {
  title: ['empires-beyond-the-horizon'],
  1: ['cradle-of-dawn'],
  2: ['court-and-countryside', 'feudal-lands'],
  3: ['iron-and-steam', 'wheels-of-progress'],
  4: ['information-age', 'global-network'],
} as const;

export class SoundManager {
  private context?: AudioContext;
  private effectsBus?: GainNode;
  private musicVolume = .55;
  private effectsVolume = 1;
  private score: keyof typeof playlists = 'title';
  private track = 0;
  private fadeFrame = 0;
  private musicGain = 0;
  private switchingTrack = false;
  private repeats = 0;
  private restTimer?: number;
  muted = false;
  constructor(private readonly music: HTMLAudioElement) {
    try {
      this.muted = localStorage.getItem('meridian-muted') === 'true';
    } catch {
      /* Storage is optional. */
    }
    this.music.onplaying = () => {
      if (!this.music.paused && !this.switchingTrack && !this.fadeFrame && this.musicGain === 0)
        this.fadeMusic(1, 3200);
    };
    this.music.onended = () => {
      if (this.switchingTrack) return this.startTrack();
      this.pauseMusic();
      if (this.score === 'title' || this.repeats > 0) {
        if (this.repeats > 0) this.repeats--;
        this.music.currentTime = 0;
        this.playMusic();
        return;
      }
      this.restTimer = window.setTimeout(() => {
        this.restTimer = undefined;
        const count = playlists[this.score].length;
        if (count > 1) this.track = (this.track + 1 + Math.floor(Math.random() * (count - 1))) % count;
        this.startTrack();
      }, 120_000 + Math.random() * 60_000);
    };
    this.startTrack();
    const interact = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('#start-sound, #btn-mute')) return;
      this.unlock();
    };
    window.addEventListener('click', interact, { capture: true });
    window.addEventListener('keydown', interact, { capture: true });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.pauseMusic();
      else this.playMusic();
    });
  }

  private playMusic() {
    if (this.restTimer !== undefined || this.muted || document.hidden || !this.music.paused) return;
    if (this.switchingTrack) return this.startTrack();
    this.setMusicGain(0);
    void this.music.play().catch(() => { /* Retry on the next user gesture if autoplay is blocked. */ });
  }

  private setMusicGain(gain: number) {
    this.musicGain = gain;
    this.music.volume = this.musicVolume * gain;
  }

  private pauseMusic() {
    cancelAnimationFrame(this.fadeFrame);
    this.fadeFrame = 0;
    this.music.pause();
    this.setMusicGain(0);
  }

  private fadeMusic(target: 0 | 1, duration: number) {
    cancelAnimationFrame(this.fadeFrame);
    const from = this.musicGain;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      // Ease both ends so the opening notes rise gently and settle at the slider level.
      const eased = t * t * (3 - 2 * t);
      this.setMusicGain(from + (target - from) * eased);
      if (t < 1) this.fadeFrame = requestAnimationFrame(step);
      else {
        this.fadeFrame = 0;
        if (target === 0) this.startTrack();
      }
    };
    this.fadeFrame = requestAnimationFrame(step);
  }

  private startTrack(): void {
    const list = playlists[this.score];
    this.switchingTrack = false;
    this.pauseMusic();
    this.music.src = '/assets/music/' + list[this.track] + '.mp3';
    this.repeats = this.score !== 'title' && Math.random() < 0.5 ? 1 : 0;
    this.playMusic();
  }

  setEra(era: 1 | 2 | 3 | 4) {
    if (this.score === era) return;
    this.score = era;
    clearTimeout(this.restTimer);
    this.restTimer = undefined;
    this.track = Math.floor(Math.random() * playlists[era].length);
    if (this.music.paused || this.muted || document.hidden) {
      this.startTrack();
      return;
    }
    this.switchingTrack = true;
    this.fadeMusic(0, 600);
  }

  unlock() {
    this.playMusic();
    if (this.muted || !window.AudioContext) return;
    try {
      this.context ??= new AudioContext();
      if (!this.effectsBus) {
        this.effectsBus = this.context.createGain();
        this.effectsBus.gain.value = this.effectsVolume;
        this.effectsBus.connect(this.context.destination);
      }
      if (this.context.state !== 'running') void this.context.resume().catch(() => {});
    } catch {
      /* Play silently on devices without an audio output. */
    }
  }
  setVolumes(music: number, effects: number) {
    this.musicVolume = music / 100;
    this.effectsVolume = effects / 100;
    this.setMusicGain(this.musicGain);
    if (this.effectsBus) this.effectsBus.gain.value = this.effectsVolume;
  }
  toggle() {
    this.muted = !this.muted;
    if (!this.muted) this.unlock();
    else {
      this.pauseMusic();
      if (this.context) void this.context.suspend().catch(() => {});
    }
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
    oscillator.connect(gain).connect(this.effectsBus!);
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
  paper(action: 'open' | 'close') {
    const ctx = this.context;
    if (this.muted || this.effectsVolume === 0 || ctx?.state !== 'running') return;
    const closing = action === 'close';
    const duration = closing ? .07 : .14;
    const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * duration), ctx.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) {
      const t = i / ctx.sampleRate;
      // A quick paper-edge tap with a faint brush as the sheet settles.
      const envelope = closing
        ? Math.min(1, t / .002) * Math.exp(-t / .009) * .15 +
          Math.sin(Math.PI * t / duration) ** 4 * .012
        : Math.sin(Math.PI * t / duration) ** 2 * .075;
      samples[i] = (Math.random() * 2 - 1) * envelope;
    }
    const source = ctx.createBufferSource(),
      filter = ctx.createBiquadFilter();
    source.buffer = buffer;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(closing ? 2450 : 2100, ctx.currentTime);
    if (closing) filter.frequency.exponentialRampToValueAtTime(1250, ctx.currentTime + duration);
    filter.Q.value = 0.8;
    source.connect(filter).connect(this.effectsBus!);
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
