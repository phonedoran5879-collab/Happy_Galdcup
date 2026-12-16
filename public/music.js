// 배경음악 — 음원 파일 없이 Web Audio로 직접 연주하는 신나는 칩튠/EDM 루프
// 장면(대기실 · 대결 · 투표 · 최종 결과)마다 다른 곡, 효과음(카드 공개 휙, 승리 팡파레)

const mtof = m => 440 * Math.pow(2, (m - 69) / 12);
const CH = { C: [48, 52, 55], G: [43, 47, 50], Am: [45, 48, 52], F: [41, 45, 48], Em: [40, 43, 47], Dm: [38, 41, 45] };

// 멜로디 표기: 숫자 = 음(MIDI), '-' = 앞 음 길게, '.' = 쉼표. 16칸 × 4마디
function mel(str) {
  const tok = str.trim().split(/\s+/);
  const out = new Array(tok.length).fill(null);
  let last = -1;
  tok.forEach((t, i) => {
    if (t === '-') { if (last >= 0) out[last].len++; }
    else if (t === '.') last = -1;
    else { out[i] = { m: +t, len: 1 }; last = i; }
  });
  return out;
}

export const SONGS = {
  lobby: {
    bpm: 116, swing: 0.12, chords: ['F', 'G', 'Em', 'Am'], drums: 'bounce', bass: 'bounce', pad: false, arp: false,
    lead: mel(`
      77 . . 81 . . 84 . 81 . . 77 . . 76 .
      74 . . 79 . . 83 . 81 . . 79 . . 74 .
      76 . . 79 . . 83 . 79 . . 76 . . 74 .
      72 . . 76 . . 81 - - . 79 . 76 . 74 .`),
    wave: 'square',
  },
  battle: {
    bpm: 132, chords: ['C', 'G', 'Am', 'F'], drums: 'four', bass: 'oct8', pad: false, arp: false,
    lead: mel(`
      72 . 76 . 79 . 76 . 84 - 79 . 76 . 74 .
      74 . 79 . 83 . 79 . 86 - 83 . 79 . 77 .
      76 . 72 . 69 . 72 . 76 . 77 . 79 . 81 .
      77 - - 76 77 . 79 . 81 - 79 . 77 . 76 74`),
    wave: 'square',
  },
  vote: {
    bpm: 132, chords: ['Am', 'F', 'C', 'G'], drums: 'light', bass: 'pulse', pad: true, arp: true, lead: null,
  },
  final: {
    bpm: 140, chords: ['C', 'F', 'G', 'C'], drums: 'four', bass: 'oct8', pad: true, arp: false,
    lead: mel(`
      72 . 72 . 79 - . 76 79 - . . 84 - - .
      81 . 81 . 77 - . 81 84 - . . 81 - 79 .
      79 . 79 . 83 - . 79 86 - . . 83 - 81 .
      84 - - - 79 - - - 76 - 79 - 84 - - .`),
    wave: 'sawtooth',
  },
};

const DRUMS = {
  four:   { kick: [0, 4, 8, 12], snare: [4, 12], hat: [2, 6, 10, 14] },
  bounce: { kick: [0, 7, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14] },
  light:  { kick: [0, 8], snare: [12], hat: [2, 6, 10, 14] },
};

export class Music {
  constructor() {
    this.ctx = null;
    let lv = 2;
    try { const s = localStorage.getItem('galdcup_music'); if (s !== null) lv = +s; } catch {}
    this.level = [0, 1, 2].includes(lv) ? lv : 2;     // 0 끔, 1 작게, 2 보통
    this.mode = 'lobby'; this.pending = null;
    this.step = 0; this.intensity = 0;
  }

  gainFor(lv = this.level) { return [0, 0.16, 0.4][lv]; }

  /** 브라우저 정책상 첫 터치 뒤에만 소리를 낼 수 있음 */
  unlock() {
    if (!this.ctx) {
      const C = window.AudioContext || window.webkitAudioContext;
      if (!C) return;
      const ctx = this.ctx = new C();
      this.master = ctx.createGain();
      this.master.gain.value = this.gainFor();
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16; comp.ratio.value = 4; comp.attack.value = 0.005; comp.release.value = 0.2;
      this.master.connect(comp).connect(ctx.destination);
      const len = ctx.sampleRate;
      this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.nextTime = ctx.currentTime + 0.1;
      setInterval(() => this.schedule(), 25);
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) { ctx.suspend(); this.audio?.pause(); }
        else if (this.level) { ctx.resume(); this.audio?.play().catch(() => {}); }
      });
    }
    if (this.level && this.ctx.state !== 'running') this.ctx.resume();
    if (this.audio && this.level && this.audio.paused) this.audio.play().catch(() => {});
  }

  /** 0 끔 · 1 작게 · 2 보통 */
  setLevel(lv) {
    this.level = lv;
    if (this.audio) { this.audio.volume = this.extVol(); if (lv) this.audio.play().catch(() => {}); else this.audio.pause(); }
    try { localStorage.setItem('galdcup_music', String(this.level)); } catch {}
    if (this.ctx) {
      const t = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(t);
      this.master.gain.setTargetAtTime(this.gainFor(), t, 0.05);
      if (this.level) this.ctx.resume();
      else setTimeout(() => { if (!this.level) this.ctx.suspend(); }, 300);
    }
    return this.level;
  }

  /* ---------- mp3 (방 BGM / 내 음악) ---------- */
  extVol() { return [0, 0.35, 0.85][this.level]; }
  setExternal(url) {
    if (url === (this.extUrl || null)) return;
    this.extUrl = url || null;
    if (this.audio) { this.audio.pause(); this.audio.removeAttribute('src'); this.audio.load(); this.audio = null; }
    if (!url) return;
    const a = this.audio = new Audio(url);
    a.loop = true;
    a.volume = this.extVol();
    if (this.level) a.play().catch(() => {});      // 아직 터치 전이면 unlock()에서 다시 시도
  }

  setMode(m) { if (SONGS[m] && m !== this.mode) this.pending = m; else if (m === this.mode) this.pending = null; }
  setIntensity(x) { this.intensity = x; }

  schedule() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    if (this.audio) { this.nextTime = ctx.currentTime + 0.05; return; }   // mp3가 나오는 동안은 기본 음악 쉼
    if (this.nextTime < ctx.currentTime - 0.2) this.nextTime = ctx.currentTime + 0.05;
    while (this.nextTime < ctx.currentTime + 0.15) {
      if (this.pending && this.step % 16 === 0) { this.mode = this.pending; this.pending = null; this.step = 0; }
      const song = SONGS[this.mode];
      this.playStep(song, this.step, this.nextTime);
      let dur = 60 / song.bpm / 4;
      if (song.swing) dur *= this.step % 2 === 0 ? 1 + song.swing : 1 - song.swing;
      this.nextTime += dur;
      this.step = (this.step + 1) % 64;
    }
  }

  playStep(song, step, t) {
    const s16 = step % 16, bar = Math.floor(step / 16);
    const sd = 60 / song.bpm / 4;
    const chord = CH[song.chords[bar]];
    const dr = DRUMS[song.drums];
    const hot = this.intensity > 0;

    if (dr.kick.includes(s16)) this.kick(t, 0.9);
    if (dr.snare.includes(s16)) this.snare(t, 0.5);
    if (hot) this.hat(t, s16 % 2 ? 0.1 : 0.16, false);
    else if (dr.hat.includes(s16)) this.hat(t, 0.16, song.drums === 'four' && s16 % 4 === 2);
    if ((hot || bar === 3) && song.drums !== 'light' && s16 >= 13) this.snare(t, 0.22 + (s16 - 13) * 0.08);   // 마디 끝 필인

    const root = chord[0] - 12;
    if (song.bass === 'oct8' && s16 % 2 === 0) this.bass(t, root + (s16 % 4 === 2 ? 12 : 0), sd * 1.6);
    if (song.bass === 'bounce' && [0, 3, 6, 8, 11, 14].includes(s16)) this.bass(t, root + ([6, 14].includes(s16) ? 12 : 0), sd * 1.8);
    if (song.bass === 'pulse' && s16 % 2 === 0) this.bass(t, root, sd * 1.2);

    if (song.pad && s16 === 0) this.pad(t, chord.map(n => n + 12), sd * 16);
    if (song.arp) {
      const seq = [0, 1, 2, 1];
      const n = chord[seq[s16 % 4]] + 24 + (s16 >= 8 ? 12 : 0);
      this.lead(t, n, sd * 0.9, 'triangle', 0.1);
    }
    const note = song.lead?.[step];
    if (note) this.lead(t, note.m, sd * note.len * 0.95, song.wave || 'square', 0.085);
  }

  /* ---------- 악기 ---------- */
  env(g, t, peak, a, d) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }
  kick(t, v) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(160, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.13);
    this.env(g, t, v, 0.003, 0.32);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + 0.4);
  }
  noiseHit(t, v, type, freq, dur, q = 1) {
    const c = this.ctx, n = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    n.buffer = this.noise;
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    this.env(g, t, v, 0.002, dur);
    n.connect(f).connect(g).connect(this.master);
    n.start(t, Math.random() * 0.5); n.stop(t + dur + 0.05);
  }
  snare(t, v) {
    this.noiseHit(t, v, 'bandpass', 1900, 0.17, 0.8);
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = 'triangle'; o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(160, t + 0.08);
    this.env(g, t, v * 0.5, 0.002, 0.09);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + 0.15);
  }
  hat(t, v, open) { this.noiseHit(t, v, 'highpass', 7500, open ? 0.16 : 0.04); }
  bass(t, m, dur) {
    const c = this.ctx, o = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain();
    o.type = 'sawtooth'; o.frequency.value = mtof(m);
    f.type = 'lowpass'; f.Q.value = 6;
    f.frequency.setValueAtTime(1400, t); f.frequency.exponentialRampToValueAtTime(260, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.3, t + 0.008);
    g.gain.setValueAtTime(0.3, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f).connect(g).connect(this.master);
    o.start(t); o.stop(t + dur + 0.02);
  }
  lead(t, m, dur, wave, v) {
    const c = this.ctx, f = c.createBiquadFilter(), g = c.createGain();
    f.type = 'lowpass'; f.frequency.value = wave === 'sawtooth' ? 3200 : 4200;
    for (const det of [-7, 7]) {
      const o = c.createOscillator();
      o.type = wave; o.frequency.value = mtof(m); o.detune.value = det;
      o.connect(f); o.start(t); o.stop(t + dur + 0.1);
    }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(v, t + 0.006);
    g.gain.exponentialRampToValueAtTime(v * 0.55, t + Math.min(0.12, dur));
    g.gain.setValueAtTime(v * 0.55, t + dur);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.08);
    f.connect(g).connect(this.master);
  }
  pad(t, notes, dur) {
    const c = this.ctx, f = c.createBiquadFilter(), g = c.createGain();
    f.type = 'lowpass'; f.frequency.value = 1300;
    notes.forEach(m => [-10, 10].forEach(det => {
      const o = c.createOscillator();
      o.type = 'sawtooth'; o.frequency.value = mtof(m); o.detune.value = det;
      o.connect(f); o.start(t); o.stop(t + dur + 0.3);
    }));
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.035, t + 0.25);
    g.gain.setValueAtTime(0.035, t + dur - 0.1);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.25);
    f.connect(g).connect(this.master);
  }

  /* ---------- 효과음 ---------- */
  ready() { return this.ctx && this.ctx.state === 'running' && this.level; }
  swoosh() {
    if (!this.ready()) return;
    const c = this.ctx, t = c.currentTime, n = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    n.buffer = this.noise;
    f.type = 'bandpass'; f.Q.value = 3;
    f.frequency.setValueAtTime(300, t); f.frequency.exponentialRampToValueAtTime(7000, t + 0.55);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5, t + 0.45); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    n.connect(f).connect(g).connect(this.master); n.start(t); n.stop(t + 0.75);
    this.kick(t + 0.55, 1);
  }
  fanfare(big = false) {
    if (!this.ready()) return;
    const t = this.ctx.currentTime + 0.02;
    const notes = big ? [60, 64, 67, 72, 76, 79, 84] : [72, 76, 79, 84];
    notes.forEach((m, i) => this.lead(t + i * 0.085, m, 0.16, 'square', 0.11));
    const end = t + notes.length * 0.085;
    this.pad(end, big ? [60, 64, 67, 72] : [64, 67, 72], big ? 1.4 : 0.8);
    this.lead(end, big ? 84 : 84, big ? 1.2 : 0.6, 'sawtooth', 0.1);
    this.kick(end, 1); this.noiseHit(end, 0.3, 'highpass', 5000, 0.6);
  }
  boo() {
    if (!this.ready()) return;
    const t = this.ctx.currentTime;
    [67, 66, 65, 64].forEach((m, i) => this.lead(t + i * 0.16, m, 0.15, 'triangle', 0.09));
  }
}
