/**
 * A short, soft "ding" when a new chat message arrives (rider, staff and owner).
 * Made with the Web Audio API, so there is no sound file to load.
 * On or off per device (Settings), on by default.
 * Browsers only play sound after the person has clicked or tapped the page once,
 * so the audio is unlocked on the first tap.
 */

const STORAGE_KEY = 'motocare:chat-sound';
const MIN_GAP_MS = 1500;

let ctx: AudioContext | null = null;
let lastPlayed = 0;

export function isChatSoundOn(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setChatSoundOn(on: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off');
  } catch {
    /* private mode: stays on for this visit */
  }
  if (on) playChatSound(true);
}

function audio(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!ctx) ctx = new Ctor();
  return ctx;
}

// Unlock audio on the first tap or key press (browser rule)
if (typeof window !== 'undefined') {
  const unlock = () => {
    const a = audio();
    if (a && a.state === 'suspended') a.resume().catch(() => {});
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
}

/** Two soft notes going up (like a chat app). `force` plays it even when sound is off (the Settings preview). */
export function playChatSound(force = false): void {
  if (!force && !isChatSoundOn()) return;
  const now = Date.now();
  if (now - lastPlayed < MIN_GAP_MS) return; // several messages at once: one ding
  lastPlayed = now;

  const a = audio();
  if (!a || a.state !== 'running') return;
  const start = a.currentTime + 0.01;
  [
    { freq: 880, at: 0 },
    { freq: 1318.5, at: 0.12 },
  ].forEach(({ freq, at }) => {
    const osc = a.createOscillator();
    const gain = a.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const t = start + at;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.18, t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    osc.connect(gain).connect(a.destination);
    osc.start(t);
    osc.stop(t + 0.4);
  });
}
