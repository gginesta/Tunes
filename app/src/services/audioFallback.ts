/**
 * HTML5 Audio fallback for when Spotify Web Playback SDK fails.
 * Uses 30-second preview URLs that work without Premium.
 */

let audio: HTMLAudioElement | null = null;
// Some browsers leave paused=false after a media load fails. Only a
// successful play() on this source can confirm a working preview.
let confirmedSource = '';
let currentVolume = 0.8;
let onStateChange: ((paused: boolean) => void) | null = null;

export function initFallbackAudio(callbacks: { onStateChange: (paused: boolean) => void }) {
  onStateChange = callbacks.onStateChange;
}

export async function playPreviewUrl(url: string, resume = false): Promise<boolean> {
  try {
    // An in-flight Spotify upgrade can fall back to the preview that is
    // already playing. Treat that as success without rewinding the clip.
    const sameSource = audio?.src === new URL(url, globalThis.document?.baseURI).href;
    if (audio && sameSource && !audio.ended && !audio.error) {
      if (isFallbackPlaying()) return true;
      if (resume && audio.paused) return resumeFallback();
    }

    if (!audio) {
      audio = new Audio();
      audio.addEventListener('playing', () => onStateChange?.(false));
      audio.addEventListener('pause', () => onStateChange?.(true));
      audio.addEventListener('ended', () => onStateChange?.(true));
      audio.addEventListener('error', (e) => {
        console.error('[Tunes] Audio fallback error:', e);
        onStateChange?.(true);
      });
    }

    confirmedSource = '';
    audio.src = url;
    audio.currentTime = 0;
    audio.volume = currentVolume;
    return await startPreview(audio);
  } catch (err) {
    console.error('[Tunes] Fallback audio play failed:', err);
    return false;
  }
}

export function setFallbackVolume(vol: number): void {
  currentVolume = Math.max(0, Math.min(1, vol));
  if (audio) {
    audio.volume = currentVolume;
  }
}

export function pauseFallback(): void {
  confirmedSource = '';
  if (audio && !audio.paused) {
    audio.pause();
  }
}

export async function resumeFallback(): Promise<boolean> {
  if (!audio || !audio.paused || !audio.src || audio.ended || audio.error) return false;

  try {
    return await startPreview(audio);
  } catch {
    return false;
  }
}

async function startPreview(source: HTMLAudioElement): Promise<boolean> {
  const url = source.src;
  confirmedSource = '';
  await source.play();
  if (audio !== source || source.src !== url || source.paused || source.error || source.ended) return false;
  confirmedSource = url;
  return true;
}

export function isFallbackPlaying(): boolean {
  return !!audio && !!confirmedSource && audio.src === confirmedSource && !audio.paused && !audio.error && !audio.ended;
}

export function destroyFallback(): void {
  confirmedSource = '';
  if (audio) {
    audio.pause();
    audio.src = '';
    audio = null;
  }
  onStateChange = null;
}
