import { useEffect, useRef, useState } from 'react';
import { Headphones, Radio, Square } from 'lucide-react';
import { useGameStore } from '../store';
import { activateElement, setPlayerVolume } from '../services/spotifyPlayer';
import { pauseFallback } from '../services/audioFallback';
import { cancelSpotifyPlaybackAttempt, setUsingFallback } from '../services/spotifySession';
import { describePlaybackError, listOutputs, pauseOutput, playAndCheck, type Output } from '../services/spotifySound';

// A fixed sample, independent of the deck and its answers.
const CHECK_TRACK = '11dFghVXANMlKmJXsNCbNl';

export function SpotifySound({ lobby = false }: { lobby?: boolean }) {
  const output = useGameStore(s => s.spotifyOutput);
  const checking = useGameStore(s => s.testingSound);
  const ready = useGameStore(s => s.spotifyReady || !!s.spotifyOutput);
  const volume = useGameStore(s => s.volume);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [devices, setDevices] = useState<Output[]>([]);
  const [message, setMessage] = useState('');
  const retry = useGameStore(s => s.soundTestResult === 'failed');
  const attempt = useRef(0);
  const testSpeaker = useRef<Output | null>(null);

  const refresh = async () => {
    setLoading(true);
    setMessage('');
    setDevices([]);
    try {
      setDevices(await listOutputs());
    } catch (err) {
      setMessage(describePlaybackError(err));
    } finally {
      setLoading(false);
    }
  };

  const choose = async (next: Output | null) => {
    const state = useGameStore.getState();
    if (state.testingSound) return;
    setOpen(false);
    setMessage('');
    if (next?.id === state.spotifyOutput?.id) return;
    cancelSpotifyPlaybackAttempt();
    pauseFallback();
    setUsingFallback(false);
    useGameStore.setState({
      spotifyOutput: next, spotifyError: null, isPlaying: false, autoplayBlocked: !lobby,
    });
    if (!lobby) {
      try {
        await pauseOutput(state.spotifyOutput, state.currentTrackId);
      } catch {
        setMessage('Check the previous speaker and pause it in Spotify.');
      }
    }
  };

  useEffect(() => {
    if (!lobby) return;
    const stop = () => {
      if (!useGameStore.getState().testingSound) return;
      attempt.current++;
      useGameStore.setState({ testingSound: false });
      void pauseOutput(testSpeaker.current, CHECK_TRACK).catch(() => {});
    };
    const suspend = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', suspend);
    return () => {
      document.removeEventListener('visibilitychange', suspend);
      stop();
    };
  }, [lobby]);

  const check = async () => {
    const id = ++attempt.current;
    const current = () => id === attempt.current && !document.hidden
      && useGameStore.getState().screen === 'lobby' && useGameStore.getState().spotifyOutput === output;
    if (checking) {
      setMessage('Stopping…');
      try {
        await pauseOutput(output, CHECK_TRACK);
        if (current()) setMessage('Test stopped.');
      } catch {
        if (current()) setMessage('Please pause the test in Spotify.');
      } finally {
        if (current()) useGameStore.setState({ testingSound: false });
      }
      return;
    }
    if (!output) {
      activateElement();
      void setPlayerVolume(volume);
    }
    testSpeaker.current = output;
    useGameStore.setState({ testingSound: true, spotifyError: null });
    setMessage('Waiting for Spotify to start…');
    setOpen(false);
    try {
      const moving = await playAndCheck(CHECK_TRACK, output, true, current);
      if (!current()) return;
      // Cancelling a retry or switching speakers does not prove sound works.
      useGameStore.setState({ soundTestResult: moving ? 'progress' : 'failed' });
      if (!moving) {
        setMessage(output ? 'Spotify did not start. Open Spotify and refresh speakers.'
          : 'Playback did not start. Retry here or choose the Spotify app as your speaker.');
        return;
      }
      setMessage('Listen for five seconds…');
      await new Promise(resolve => setTimeout(resolve, 5000));
      if (!current()) return;
      await pauseOutput(output, CHECK_TRACK);
      if (current()) setMessage('No sound? Check the volume or choose another speaker.');
    } catch (err) {
      if (current()) {
        useGameStore.setState({ soundTestResult: 'failed' });
        setMessage(describePlaybackError(err));
      }
    } finally {
      if (current()) useGameStore.setState({ testingSound: false });
    }
  };

  return (
    <div className="text-center text-sm py-1">
      <div className="flex flex-wrap items-center justify-center gap-2">
        {lobby && (volume === 0 && !output ? (
          <button className="btn btn-primary" onClick={() => useGameStore.getState().setVolume(0.8)}>Unmute Tunes</button>
        ) : (
          <button type="button" onClick={check} disabled={!ready && !checking}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-neon-cyan/40 text-neon-cyan disabled:opacity-40">
            {checking ? <Square size={15} /> : <Headphones size={16} />}
            {checking ? 'Stop test' : retry ? 'Retry sound test' : 'Test Spotify sound'}
          </button>
        ))}
        <button type="button" disabled={checking} aria-expanded={open}
          className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-white/25 text-white"
          onClick={() => { setOpen(!open); if (!open) void refresh(); }}>
          <Radio size={16} />
          {output ? 'Speaker · ' + output.name : 'Choose speaker'}
        </button>
      </div>
      {lobby && !open && !message && <p className="mt-2 text-xs text-white/70">Test five seconds of music before friends join. This switches your Spotify playback.</p>}
      {open && (
        <div className="max-w-md mx-auto space-y-1 mt-2 p-3 rounded-xl bg-black/50">
          <p className="text-xs text-white/80">To use the Spotify app, play and pause a song there, return here and tap Refresh speakers.</p>
          <button className="block w-full p-2 text-neon-cyan" onClick={() => choose(null)}>This browser</button>
          {devices.map(d => <button className="block w-full p-2 text-neon-cyan" key={d.id} onClick={() => choose(d)}>{d.name}</button>)}
          <button className="p-2 text-xs underline" disabled={loading} onClick={refresh}>{loading ? 'Looking for speakers…' : 'Refresh speakers'}</button>
        </div>
      )}
      {message && <p role="status" className="text-xs text-white mt-2">{message}</p>}
    </div>
  );
}
