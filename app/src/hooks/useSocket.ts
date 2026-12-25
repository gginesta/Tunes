import { useEffect } from 'react';
import type { Room } from '@tunes/shared';
import {
  getSocket,
  saveSession,
  getSession,
  clearSession,
  migrateSessionPlaybackIntent,
  getSessionPlaybackIntent,
  setSessionPlaybackIntent,
} from '../services/socket';
import { useGameStore } from '../store';
import { playBuzzSound, playBuzzAlertSound, playTurnSound } from '../services/sounds';
import { cancelSpotifyPlaybackAttempt, restoreSpotifyForCurrentHost } from '../services/spotifySession';
import { pauseOutput } from '../services/spotifySound';
import { pauseFallback } from '../services/audioFallback';
import { disconnect as disconnectSpotify } from '../services/spotifyPlayer';

// Switch only on the server's confirmation, including after a lost response
// and rejoin. Leave the saved login intact for the host's next Spotify room.
function syncPreviewHost(room: Room, playerId: string) {
  if (room.playbackMode !== 'preview' || playerId !== room.hostId
    || getSessionPlaybackIntent() !== 'spotify') return;
  setSessionPlaybackIntent('preview');
  cancelSpotifyPlaybackAttempt();
  disconnectSpotify();
  useGameStore.setState({
    spotifyToken: null, spotifyRefreshToken: null, spotifyDeviceId: null, spotifyOutput: null,
    testingSound: false, soundTestResult: null, spotifyReady: false, spotifyError: null, error: null,
  });
}

export function useSocket() {
  useEffect(() => {
    const socket = getSocket();
    let rejoinTimeout: ReturnType<typeof setTimeout> | undefined;
    let backgrounded = false;

    const clearRejoinTimeout = () => {
      clearTimeout(rejoinTimeout);
      rejoinTimeout = undefined;
    };

    const rejoin = () => {
      const session = getSession();
      if (!session || rejoinTimeout !== undefined) return;
      useGameStore.setState({ reconnecting: true });
      socket.emit('rejoin-room', {
        code: session.roomCode,
        playerId: session.playerId,
        waitForPlayback: true,
      });
      // Safari can wake with a dead transport that still reports connected.
      rejoinTimeout = setTimeout(() => {
        clearRejoinTimeout();
        if (document.hidden || !navigator.onLine) return;
        socket.disconnect();
        socket.connect();
      }, 5000);
    };

    const suspend = (notifyServer: boolean) => {
      const state = useGameStore.getState();
      if (state.screen !== 'game' && state.screen !== 'lobby') return;
      useGameStore.setState({ reconnecting: true });
      if (state.screen !== 'game' || state.myId !== state.hostId) return;
      if (notifyServer && socket.connected) socket.emit('host-playback-suspended');
      cancelSpotifyPlaybackAttempt();
      void pauseOutput(state.spotifyOutput, state.currentTrackId).catch(() => {});
      pauseFallback();
      useGameStore.setState({ isPlaying: false });
    };

    const recover = () => {
      if (document.hidden) return;
      if (socket.connected) {
        rejoin();
      } else {
        socket.connect();
      }
    };
    const onPageHide = () => {
      if (backgrounded) return;
      backgrounded = true;
      suspend(true);
    };
    const onForeground = () => {
      backgrounded = false;
      recover();
    };
    const onVisibility = () => {
      if (document.hidden) onPageHide();
      else onForeground();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) onForeground();
    };

    socket.on('connect', () => {
      useGameStore.getState().setConnected(true);
      rejoin();
    });
    socket.on('disconnect', () => {
      clearRejoinTimeout();
      useGameStore.getState().setConnected(false);
      suspend(false);
    });
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('online', recover);

    socket.on('server-config', ({ previewSongsAvailable }) => {
      useGameStore.setState({ previewSongsAvailable });
    });

    socket.on('room-created', ({ code, playerId, room }) => {
      const store = useGameStore.getState();
      store.setMyId(playerId);
      store.setRoomCode(code);
      store.setPlayers(room.players);
      store.setHostId(room.hostId);
      store.setSettings(room.settings);
      store.setScreen('lobby');
      store.setError(null);
      saveSession(code, playerId);
    });

    socket.on('room-joined', ({ room, playerId, rejoined }) => {
      if (rejoined) clearRejoinTimeout();
      syncPreviewHost(room, playerId);
      migrateSessionPlaybackIntent(
        room.playbackMode,
        playerId === room.originalHostId,
      );
      const store = useGameStore.getState();
      store.setMyId(playerId);
      store.setRoomCode(room.code);
      store.setPlayers(room.players);
      store.setHostId(room.hostId);
      store.setSettings(room.settings);
      const { phase, currentSong, winnerId } = room.gameState;
      if (rejoined) {
        const hasActiveSong = phase === 'playing' || phase === 'challenge';
        const isHost = playerId === room.hostId;
        const showingAnchors = phase === 'anchor_preview' || (phase === 'playing' && !currentSong);
        const sharedAnchor = room.gameState.sharedTimeline[0];
        const anchorCards = showingAnchors
          ? room.settings.mode === 'coop' && sharedAnchor
            ? { __shared__: sharedAnchor }
            : Object.fromEntries(Object.values(room.players).flatMap((player) => {
              const anchor = player.timeline[0];
              return anchor ? [[player.id, anchor]] : [];
            }))
          : null;
        store.syncRoom(room);
        useGameStore.setState({
          screen: phase === 'lobby' ? 'lobby' : phase === 'game_over' ? 'results' : 'game',
          currentTrackId: isHost && hasActiveSong ? currentSong?.spotifyTrackId ?? null : null,
          currentPreviewUrl: isHost && hasActiveSong ? currentSong?.previewUrl ?? null : null,
          reconnecting: false,
          anchorCards,
          winnerId: winnerId ?? null,
          finalPlayers: phase === 'game_over' ? room.players : {},
        });
      } else if (phase === 'lobby') {
        store.setScreen('lobby');
      } else if (phase !== 'game_over') {
        // Late joiner: brief them on the game in progress
        const { mode, cardsToWin } = room.settings;
        const modeLabel = mode.charAt(0).toUpperCase() + mode.slice(1);
        let briefing = `You're in! ${modeLabel} mode — first to ${cardsToWin} cards wins.`;
        const leader = Object.values(room.players)
          .filter((p) => p.id !== playerId)
          .sort((a, b) => b.timeline.length - a.timeline.length)[0];
        if (mode !== 'coop' && leader && leader.timeline.length > 0) {
          briefing += ` ${leader.name} leads with ${leader.timeline.length}.`;
        }
        store.setNotice(briefing);
      }
      store.setError(null);
      saveSession(room.code, playerId);

      // Active-game rejoins bypass Lobby, so restore the fenced host
      // credential here as well. Preview/join sessions fail closed in the
      // session-intent guard without making a token request.
      void restoreSpotifyForCurrentHost(room.code, playerId, room.hostId).catch(() => {});
    });

    socket.on('player-joined', (player) => {
      useGameStore.getState().addPlayer(player);
    });

    socket.on('player-left', (playerId) => {
      useGameStore.getState().removePlayer(playerId);
    });

    socket.on('settings-updated', (settings) => {
      useGameStore.getState().setSettings(settings);
    });

    socket.on('game-started', ({ gameState, anchorCards }) => {
      const store = useGameStore.getState();
      store.setPhase(gameState.phase);
      store.setTurnOrder(gameState.turnOrder || []);
      store.setCurrentTurnPlayerId(gameState.currentTurnPlayerId);
      store.setDeckSize(gameState.deckSize);
      store.setLastReveal(null);
      store.setAnchorCards(anchorCards ?? null);
      useGameStore.setState({ triviaScore: { correct: 0, total: 0 } });
      store.setScreen('game');

      // Request notification permission for background turn alerts
      if ('Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission().catch(() => {});
      }
    });

    socket.on('new-turn', ({ turnPlayerId, songCard, deckSize }) => {
      const store = useGameStore.getState();
      if (deckSize !== undefined) store.setDeckSize(deckSize);
      store.setCurrentTurnPlayerId(turnPlayerId);
      store.setCurrentSong(songCard);
      store.setCurrentTrackId(null);
      store.setPhase('playing');
      store.setPendingPlacement(null);
      store.setLastReveal(null);
      store.setAnchorCards(null);
      cancelSpotifyPlaybackAttempt();
      pauseFallback();
      useGameStore.setState({
        songNameResult: null, turnDeadline: null, challengers: [], readyForReveal: [],
        isPlaying: false, autoplayBlocked: false, spotifyError: null,
      });
      store.clearBuzzedPlayers();

      // Notify player when it's their turn (sound + vibrate + background notification)
      if (turnPlayerId === store.myId) {
        playTurnSound();
        if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
          new Notification('Tunes', { body: "It's your turn!", icon: '/favicon.ico' });
        }
      }
    });

    socket.on('turn-started', ({ turnDeadline }) => {
      useGameStore.setState({ turnDeadline });
    });

    socket.on('play-song', ({ spotifyTrackId, previewUrl }) => {
      useGameStore.getState().setCurrentTrackId(spotifyTrackId, previewUrl);
    });

    socket.on('resolving-tracks', () => {
      // Could show a loading state — for now just log
      console.log('Resolving Spotify track IDs...');
    });

    socket.on('card-placed', ({ playerId, position, challengeDeadline }) => {
      const store = useGameStore.getState();
      store.setPendingPlacement(position);
      useGameStore.setState({ challengeDeadline: challengeDeadline ?? null, turnDeadline: null });
      store.setPhase('challenge');

      // Backgrounded phones would otherwise miss the challenge window entirely
      if (playerId !== store.myId && document.hidden && 'Notification' in window && Notification.permission === 'granted') {
        const placerName = store.players[playerId]?.name || 'Someone';
        new Notification('Tunes', {
          body: `${placerName} placed a card — challenge window is open!`,
          icon: '/favicon.ico',
        });
      }
    });

    socket.on('challenge-made', ({ challengerId }) => {
      useGameStore.getState().addChallenger(challengerId);
    });

    socket.on('reveal-readiness', ({ playerIds }) => {
      useGameStore.setState({ readyForReveal: playerIds });
    });

    socket.on('reveal', (data) => {
      const store = useGameStore.getState();
      store.setLastReveal(data);
      store.setPhase('reveal');
      store.setCurrentSong(data.song);
      useGameStore.setState({ challengeDeadline: null, turnDeadline: null });
    });

    socket.on('tokens-updated', ({ playerId, tokens }) => {
      useGameStore.getState().updatePlayerTokens(playerId, tokens);
    });

    socket.on('timeline-updated', ({ playerId, timeline }) => {
      useGameStore.getState().updatePlayerTimeline(playerId, timeline);
    });

    socket.on('shared-timeline-updated', ({ timeline }) => {
      useGameStore.getState().setSharedTimeline(timeline);
    });

    socket.on('song-named', ({ playerId, correct, titleMatch, artistMatch }) => {
      const store = useGameStore.getState();
      if (playerId === store.currentTurnPlayerId) store.setSongNameResult(playerId, correct, titleMatch, artistMatch);
    });

    socket.on('card-bought', ({ playerId, deckSize }) => {
      const store = useGameStore.getState();
      store.setDeckSize(deckSize);
      if (playerId === store.myId) store.setNotice('Card added. Pick a gap on the updated timeline.');
    });

    socket.on('game-stats', (data) => {
      useGameStore.getState().setGameStats(data);
    });

    socket.on('song-history', ({ history }) => {
      useGameStore.getState().setSongHistory(history);
    });

    socket.on('game-over', ({ winnerId, players }) => {
      const store = useGameStore.getState();
      if (store.myId === store.hostId) {
        void pauseOutput(store.spotifyOutput, store.currentTrackId).catch(() => {});
        pauseFallback();
      }
      store.setWinner(winnerId, players);
      store.setPhase('game_over');
      store.setScreen('results');
      useGameStore.setState({ turnDeadline: null });
    });

    socket.on('game-restarted', ({ room }) => {
      const store = useGameStore.getState();
      if (store.myId === store.hostId) {
        void pauseOutput(store.spotifyOutput, store.currentTrackId).catch(() => {});
        pauseFallback();
      }
      useGameStore.setState({ isPlaying: false, currentTrackId: null, currentPreviewUrl: null });
      store.syncRoom(room);
      store.setScreen('lobby');
      store.setCurrentTrackId(null);
      store.setIsPlaying(false);
      store.setLastReveal(null);
      useGameStore.setState({
        winnerId: null,
        finalPlayers: {},
        gameStats: null,
        songHistory: [],
        songNameResult: null,
        challengeDeadline: null,
        turnDeadline: null,
      });
    });

    socket.on('error', ({ message, code }) => {
      if (code === 'REJOIN_FAILED') {
        // An expired/cleaned-up session is not the user's fault — say so
        // instead of surfacing the raw server error.
        clearRejoinTimeout();
        clearSession();
        const store = useGameStore.getState();
        store.reset();
        useGameStore.setState({ connected: socket.connected, previewSongsAvailable: store.previewSongsAvailable });
        useGameStore.getState().setError('Your previous game session has ended — host or join a new room.');
        return;
      }
      useGameStore.getState().setError(message);
      // Legacy fallback: clear saved session when the room is gone
      if (message.includes('not found') || message.includes('unknown')) {
        clearSession();
      }
    });

    socket.on('state-sync', (room) => {
      const store = useGameStore.getState();
      if (store.roomCode !== room.code) return;
      syncPreviewHost(room, store.myId);
      store.syncRoom(room);
    });

    socket.on('player-disconnected', ({ playerId, reconnectDeadline }) => {
      useGameStore.getState().setPlayerDisconnected(playerId, reconnectDeadline);
    });

    socket.on('player-reconnected', ({ playerId }) => {
      useGameStore.getState().setPlayerReconnected(playerId);
    });

    socket.on('player-timed-out', ({ playerId }) => {
      useGameStore.getState().setPlayerTimedOut(playerId);
    });

    socket.on('player-buzzed', ({ playerId }) => {
      const store = useGameStore.getState();
      store.addBuzzedPlayer(playerId);
      // Annoying alert for the active player, normal sound for others
      if (store.currentTurnPlayerId === store.myId) {
        playBuzzAlertSound();
        store.triggerBuzzFlash();
      } else {
        playBuzzSound();
      }
    });

    socket.on('leaderboard', ({ entries }) => {
      useGameStore.getState().setLeaderboard(entries);
    });

    socket.on('my-stats', ({ stats }) => {
      useGameStore.getState().setMyStats(stats);
    });

    socket.on('my-history', ({ games }) => {
      useGameStore.getState().setMyHistory(games);
    });

    socket.connect();

    return () => {
      clearRejoinTimeout();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('online', recover);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, []);
}
