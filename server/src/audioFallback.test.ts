import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  destroyFallback,
  isFallbackPlaying,
  pauseFallback,
  playPreviewUrl,
  resumeFallback,
} from '../../app/src/services/audioFallback';

class FakeAudio {
  paused = true;
  ended = false;
  src = '';
  currentTime = 0;
  volume = 1;
  playCount = 0;

  addEventListener(): void {}

  async play(): Promise<void> {
    this.playCount++;
    this.paused = false;
  }

  pause(): void {
    this.paused = true;
  }
}

describe('preview fallback pause/resume', () => {
  let audio: FakeAudio;

  beforeEach(() => {
    audio = new FakeAudio();
    vi.stubGlobal('Audio', function AudioMock() {
      return audio;
    });
  });

  afterEach(() => {
    destroyFallback();
    vi.unstubAllGlobals();
  });

  it('continues the current source from its paused position', async () => {
    await expect(playPreviewUrl('https://example.com/preview.mp3')).resolves.toBe(true);
    audio.currentTime = 12.5;
    pauseFallback();

    await expect(resumeFallback()).resolves.toBe(true);

    expect(audio.src).toBe('https://example.com/preview.mp3');
    expect(audio.currentTime).toBe(12.5);
    expect(audio.playCount).toBe(2);
  });

  it('does not mistake an unpaused failed load for a playing preview on retry', async () => {
    const url = 'https://example.invalid/unavailable.mp3';
    const play = vi.spyOn(audio, 'play').mockImplementationOnce(async () => {
      audio.paused = false;
      throw new Error('unavailable');
    });
    await expect(playPreviewUrl(url)).resolves.toBe(false);
    expect(isFallbackPlaying()).toBe(false);
    await expect(playPreviewUrl(url, true)).resolves.toBe(true);
    expect(play).toHaveBeenCalledTimes(2);
    expect(isFallbackPlaying()).toBe(true);
  });

  it('does not rewind a preview that is already playing', async () => {
    const url = 'https://example.com/preview.mp3';
    await expect(playPreviewUrl(url)).resolves.toBe(true);
    audio.currentTime = 12.5;

    await expect(playPreviewUrl(url)).resolves.toBe(true);

    expect(audio.src).toBe(url);
    expect(audio.currentTime).toBe(12.5);
    expect(audio.playCount).toBe(1);
  });
});
