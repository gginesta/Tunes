import { PartyRecord, Sprinkles } from './PartyArt';
import { useState, useEffect } from 'react';
import { Music, Loader2, BookOpen, Trophy, ChartNoAxesColumn, ArrowLeft, Radio, Ticket, Users, Speaker, ArrowRight } from 'lucide-react';
import { motion } from 'motion/react';
import { getSocket, setSessionPlaybackIntent } from '../services/socket';
import { openSpotifyLogin, refreshAccessToken } from '../services/spotify';
import { disconnect } from '../services/spotifyPlayer';
import { useGameStore } from '../store';

export function Home() {
  const [name, setName] = useState(() => localStorage.getItem('tunes_display_name') || '');
  const [mode, setMode] = useState<'idle' | 'host' | 'join'>('idle');
  const [code, setCode] = useState(['', '', '', '']);
  const [connecting, setConnecting] = useState(false);

  const error = useGameStore((s) => s.error);
  const connected = useGameStore((s) => s.connected);
  const setScreen = useGameStore((s) => s.setScreen);
  const setError = useGameStore((s) => s.setError);
  const pendingJoinCode = useGameStore((s) => s.pendingJoinCode);
  const setPendingJoinCode = useGameStore((s) => s.setPendingJoinCode);
  const previewSongsAvailable = useGameStore((s) => s.previewSongsAvailable);

  useEffect(() => {
    if (pendingJoinCode) {
      setMode('join');
      setCode(pendingJoinCode.split('') as [string, string, string, string]);
      setPendingJoinCode(null);
      // Invitees still need a stage name before they can join — put the
      // cursor where their first required input is.
      if (!localStorage.getItem('tunes_display_name')) {
        document.getElementById('stage-name')?.focus();
      }
    }
  }, [pendingJoinCode, setPendingJoinCode]);

  // Stats and leaderboard entries are keyed by this name, so remember it
  const persistName = () => {
    localStorage.setItem('tunes_display_name', name.trim());
  };

  const createRoomWithToken = (accessToken: string, refreshToken: string) => {
    // A previous room may have used a different Spotify account or device.
    disconnect();
    setSessionPlaybackIntent('spotify');
    useGameStore.setState({
      spotifyToken: accessToken,
      spotifyRefreshToken: refreshToken,
    });
    localStorage.setItem('spotify_refresh_token', refreshToken);

    persistName();
    const socket = getSocket();
    socket.emit('create-room', {
      playerName: name.trim(),
      spotifyAccessToken: accessToken,
    });
  };

  const [hasSavedLogin, setHasSavedLogin] = useState(() => !!localStorage.getItem('spotify_refresh_token'));

  const handleSpotifyLogin = async (fresh = false) => {
    if (!name.trim() || !connected || connecting) return;
    setConnecting(true);
    setError(null);

    try {
      const savedRefresh = localStorage.getItem('spotify_refresh_token');
      if (!fresh && hasSavedLogin && savedRefresh) {
        try {
          const refreshed = await refreshAccessToken(savedRefresh);
          createRoomWithToken(refreshed.accessToken, refreshed.refreshToken);
          return;
        } catch {
          setHasSavedLogin(false);
          setError('Could not use the saved Spotify login. Tap Host with Spotify to sign in again.');
          return;
        }
      }

      const { accessToken, refreshToken } = await openSpotifyLogin();
      createRoomWithToken(accessToken, refreshToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Spotify login failed');
    } finally {
      setConnecting(false);
    }
  };

  const handleJoin = () => {
    const fullCode = code.join('');
    if (fullCode.length !== 4 || !name.trim() || !connected) return;
    setError(null);
    persistName();
    setSessionPlaybackIntent('preview');
    const socket = getSocket();
    socket.emit('join-room', { code: fullCode, playerName: name.trim() });
  };

  const choose = (next: typeof mode) => {
    setError(null);
    setMode(next);
    if (next === 'idle') setCode(['', '', '', '']);
    requestAnimationFrame(() => {
      const field = !name.trim() ? 'stage-name' : next === 'join' ? 'code-0' : '';
      if (field) document.getElementById(field)?.focus();
    });
  };

  const enterCode = (index: number, value: string) => {
    const letters = value.trim().toUpperCase().match(/(?:^|\/JOIN\/)([A-Z]{4})\/?$/)?.[1];
    if (letters) {
      setCode([...letters]);
      document.getElementById('code-3')?.focus();
      return;
    }
    const letter = value.toUpperCase().replace(/[^A-Z]/g, '').slice(-1);
    setCode(code.map((old, i) => i === index ? letter : old));
    if (letter && index < 3) document.getElementById(`code-${index + 1}`)?.focus();
  };

  return (
    <main className={`front ${mode === 'idle' ? '' : 'front-compact'}`}>
      <header>
        {mode !== 'idle' && <button className="back" disabled={connecting} onClick={() => choose('idle')}>
          <ArrowLeft size={18} /> Back
        </button>}
        {mode === 'idle' && <span className="imprint"><i />BuzzRounds</span>}
        <span className={connected ? 'online' : 'offline'} role="status">
          <span className={connected ? 'conn-dot' : 'conn-dot conn-red'} />
          {connected ? 'Connected' : 'Reconnecting…'}
        </span>
      </header>
      <div className="front-art">
        <Sprinkles />
        <PartyRecord />
        <h1>Tunes</h1>
      </div>
      <div className="front-copy">
        {mode === 'idle' ? (
          <>
            <h2>Drop the needle.</h2>
            <p>Listen. Guess the year. Build your timeline.</p>
            <strong><Users size={15} />2–12 players <span /> <Speaker size={15} />One speaker</strong>
          </>
        ) : mode === 'host' ? (
          <>
            <h2>Host a room</h2>
            <p>Music plays from your device. Only the host needs Spotify Premium.</p>
          </>
        ) : (
          <>
            <h2>Join a room</h2>
            <p>Listen on the host’s speaker. No login needed.</p>
          </>
        )}
      </div>
      <div className="front-form">
        <label htmlFor="stage-name">Your stage name</label>
        <input id="stage-name" type="text" value={name} onChange={e => setName(e.target.value)}
          placeholder="Enter your nickname..." maxLength={20} autoComplete="nickname" autoCorrect="off"
          autoCapitalize="words" disabled={connecting} onKeyDown={e => {
            if (e.key !== 'Enter' || !name.trim()) return;
            if (mode === 'join' && code.join('').length === 4) handleJoin();
            else if (mode === 'join') document.getElementById('code-0')?.focus();
            else e.currentTarget.blur();
          }} />
        {error && <p role="alert" className="text-red-200 text-sm">{error}</p>}
        <motion.div key={mode} className="entry-actions" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
          {mode === 'idle' ? (
            <>
              <button onClick={() => choose('host')} aria-label="HOST A ROOM" className="btn btn-primary btn-lg"><Radio size={20} /> Host a room <ArrowRight /></button>
              <button onClick={() => choose('join')} aria-label="JOIN WITH CODE" className="btn btn-secondary btn-lg"><Ticket size={20} /> Join with code <ArrowRight /></button>
            </>
          ) : mode === 'host' ? (
            <>
              {!name.trim() && <p className="text-sm">Enter your stage name to host.</p>}
              <button
                onClick={() => handleSpotifyLogin()}
                aria-label={connecting ? 'Connecting' : 'HOST WITH SPOTIFY'}
                disabled={connecting || !connected || !name.trim()}
                className="btn btn-primary w-full py-5 flex-col gap-1"
              >
                {connecting ? (
                  <span className="flex items-center gap-3">
                    <Loader2 className="w-5 h-5 animate-spin" />
                    Connecting...
                  </span>
                ) : (
                  <>
                    <span className="flex items-center gap-3 font-bold text-base">
                      <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z" />
                      </svg>
                      Host with Spotify
                    </span>
                    <span className="text-sm font-medium text-[#0a0318]/70">{hasSavedLogin ? 'Using your saved Spotify login' : 'Sign in with Spotify Premium'}</span>
                  </>
                )}
              </button>
              {hasSavedLogin && (
                <button type="button" disabled={connecting || !connected || !name.trim()} onClick={() => handleSpotifyLogin(true)}
                  className="w-full py-2 text-sm text-neon-cyan underline">
                  Sign in to Spotify again
                </button>
              )}
              {previewSongsAvailable && <button
                onClick={() => {
                  if (!name.trim() || connecting) return;
                  setError(null);
                  persistName();
                  setSessionPlaybackIntent('preview');
                  const socket = getSocket();
                  socket.emit('create-room', { playerName: name.trim() });
                }}
                disabled={connecting || !connected || !name.trim()}
                className="btn btn-ghost w-full py-5 flex-col gap-1"
              >
                <span className="flex items-center gap-3 font-bold">
                  <Music className="w-5 h-5" />
                  Host without Spotify
                </span>
                <span className="text-sm font-medium">
                  30-second clips, no account needed
                </span>
              </button>}
            </>
          ) : (
            <>
              <fieldset>
                <legend>Room code</legend>
                <div className="flex gap-2">
                  {code.map((letter, i) => (
                    <input key={i} id={`code-${i}`} type="text" aria-label={`Room code letter ${i + 1}`}
                      className={`code-box ${letter ? 'is-filled' : ''}`} value={letter} autoComplete="off"
                      autoCorrect="off" autoCapitalize="characters" onFocus={e => e.target.select()}
                      onClick={e => e.currentTarget.select()} onChange={e => enterCode(i, e.target.value)}
                      onPaste={e => { e.preventDefault(); enterCode(i, e.clipboardData.getData('text')); }}
                      onKeyDown={e => {
                        if (e.key === 'Enter') handleJoin();
                        if (e.key === 'Backspace' && !letter && i > 0) {
                          e.preventDefault();
                          enterCode(i - 1, '');
                          document.getElementById(`code-${i - 1}`)?.focus();
                        }
                      }} />
                  ))}
                </div>
              </fieldset>
              <button onClick={handleJoin} disabled={!connected || !name.trim() || code.join('').length !== 4}
                className="btn btn-primary btn-lg">Join Room</button>
            </>
          )}
        </motion.div>
      </div>
      <footer>
        <nav>
          <button onClick={() => setScreen('rules')}><BookOpen />Rules</button>
          <button onClick={() => setScreen('leaderboard')}><Trophy />Leaderboard</button>
          {name.trim() && <button onClick={() => { persistName(); setScreen('profile'); }}><ChartNoAxesColumn />My Stats</button>}
        </nav>
        <p>TUNES v2.4.1 · 33⅓ rpm</p>
      </footer>
    </main>
  );
}
