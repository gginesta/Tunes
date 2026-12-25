import { Server, Socket } from 'socket.io';
import { randomInt } from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  Room,
  Player,
  GameState,
} from '@tunes/shared';
import {
  MAX_PLAYERS,
  MIN_PLAYERS,
  ROOM_CODE_LENGTH,
  STARTING_TOKENS,
  DEFAULT_CARDS_TO_WIN,
  MIN_CARDS_TO_WIN,
  MAX_CARDS_TO_WIN,
} from '@tunes/shared';
import type { GameMode } from '@tunes/shared';

const VALID_GAME_MODES: GameMode[] = ['original', 'pro', 'expert', 'coop'];
import { GameEngine } from './game';
import {
  selectGameDeck,
  resolveTrackIds,
  fetchPlaylistDeck,
  getBuiltInDeckFilters,
  getEffectiveSongPack,
  hasPreviewSongs,
} from './songs';
import { saveRoom, loadAllRooms, deleteRoom, saveGameResult, updateLeaderboard } from './database';
import type { SaveGameParticipant } from './database';
import { registerGameActionHandlers } from './gameActionHandlers';
import { registerStatsHandlers } from './statsHandlers';
import { guestNameKey, isRecord, isShortString } from './validate';
import { logger } from './logger';
import {
  restoreHostSpotifyCredential,
  spotifyTokenForHost,
  type HostSpotifyCredential,
} from './spotifyCredentials';

type TunesSocket = Socket<ClientToServerEvents, ServerToClientEvents>;
type TunesServer = Server<ClientToServerEvents, ServerToClientEvents>;

const rooms = new Map<string, Room>();
const games = new Map<string, GameEngine>();
const socketToRoom = new Map<string, { code: string; playerId: string }>();
const supersededSockets = new WeakMap<TunesSocket, { code: string; playerId: string }>();
const roomSpotifyCredentials = new Map<string, HostSpotifyCredential>();
// A room stays in the lobby while Spotify resolves the deck. A second
// click (or a reconnect) must not start another batch in parallel.
const preparingDeck = new WeakSet<Room>();

/** Timers for delayed room cleanup when all players disconnect */
const roomCleanupTimers = new Map<string, ReturnType<typeof setTimeout>>();
const EMPTY_LOBBY_GRACE_MS = 5 * 60 * 1000;
const EMPTY_GAME_GRACE_MS = 30 * 60 * 1000;

const ALLOWED_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

function generateRoomCode(): string {
  let code: string;
  do {
    code = '';
    for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
      code += ALLOWED_CHARS[randomInt(ALLOWED_CHARS.length)];
    }
  } while (rooms.has(code));
  return code;
}

function createDefaultGameState(): GameState {
  return {
    phase: 'lobby',
    currentTurnPlayerId: null,
    currentSong: null,
    pendingPlacement: null,
    challengers: [],
    turnOrder: [],
    turnIndex: 0,
    deckSize: 0,
    sharedTimeline: [],
  };
}

/**
 * Persist the current room state to SQLite.
 */
function persistRoom(code: string): void {
  const room = rooms.get(code);
  if (!room) return;
  const spotifyToken = spotifyTokenForHost(room.hostId, roomSpotifyCredentials.get(code));
  try {
    saveRoom(code, room, spotifyToken);
  } catch (err) {
    logger.error('Failed to persist room', { code, error: String(err) });
  }
}

/**
 * Set up the game-end callback to save results to the database.
 */
function setupGameEndHook(engine: GameEngine, roomCode: string): void {
  engine.onGameEnd(() => {
    try {
      const room = engine.getRoom();
      const { playerStats, totalRounds } = engine.getGameStats();
      const winnerId = engine.getWinnerId();
      const isCoop = room.settings.mode === 'coop';

      // Every guest participates in stats, keyed by their display name
      const participants: SaveGameParticipant[] = [];
      let winnerUsername: string | null = null;

      for (const [playerId, player] of Object.entries(room.players)) {
        const username = guestNameKey(player.name);
        if (!username) continue;

        const stats = playerStats.get(playerId);
        const isWinner = isCoop ? true : playerId === winnerId;
        const cardsWon = isCoop
          ? room.gameState.sharedTimeline.length
          : player.timeline.length;

        if (isWinner && !isCoop) {
          winnerUsername = username;
        }

        participants.push({
          username,
          displayName: player.name,
          cardsWon,
          correctPlacements: stats?.correctPlacements ?? 0,
          totalPlacements: stats?.totalPlacements ?? 0,
          longestStreak: stats?.longestStreak ?? 0,
          challengesWon: stats?.challengesWon ?? 0,
          songsNamed: stats?.songsNamed ?? 0,
          fastestPlacementMs: stats?.fastestPlacementMs ?? null,
          isWinner,
        });
      }

      if (participants.length === 0) return;

      saveGameResult(
        roomCode,
        room.settings.mode,
        winnerUsername,
        Object.keys(room.players).length,
        totalRounds,
        participants,
      );

      for (const p of participants) {
        updateLeaderboard(p.username, p.displayName, {
          isWinner: p.isWinner,
          correctPlacements: p.correctPlacements,
          totalPlacements: p.totalPlacements,
          longestStreak: p.longestStreak,
          challengesWon: p.challengesWon,
          songsNamed: p.songsNamed,
          fastestPlacementMs: p.fastestPlacementMs,
        });
      }

      logger.info('Game results saved to database', { roomCode, participantCount: participants.length });
    } catch (err) {
      logger.error('Failed to save game results', { roomCode, error: String(err) });
    }
  });
}

/**
 * Load all rooms from the database on server startup.
 * GameEngine instances are recreated for rooms with active games.
 */
export function restoreRoomsFromDatabase(_io: TunesServer): void {
  const saved = loadAllRooms();
  for (const { room, spotifyToken: legacySpotifyToken } of saved) {
    // Pre-intent rows can be classified safely from server state: preview
    // rooms never persisted a room token, while Spotify rooms did. Preserve
    // only that mode marker; the unowned credential itself is still dropped.
    room.playbackMode = room.playbackMode
      ?? (legacySpotifyToken ? 'spotify' : 'preview');
    rooms.set(room.code, room);
    // Pre-owner rows cannot prove which player supplied the room-scoped token.
    // Never assign that credential to whoever happens to be host after restart.
    const restoredCredential = restoreHostSpotifyCredential(legacySpotifyToken, undefined);
    if (restoredCredential) roomSpotifyCredentials.set(room.code, restoredCredential);

    // Mark all players as disconnected since this is a fresh server start
    for (const player of Object.values(room.players)) {
      player.connected = false;
    }

    // Rooms with active games cannot be resumed (deck is not persisted),
    // so reset them to lobby phase instead of trying to continue.
    if (room.gameState.phase !== 'lobby' && room.gameState.phase !== 'game_over') {
      logger.warn('Restored room had active game with no deck, resetting to lobby', {
        code: room.code,
        previousPhase: room.gameState.phase,
      });
      room.gameState = createDefaultGameState();
      for (const player of Object.values(room.players)) {
        player.timeline = [];
        player.tokens = STARTING_TOKENS;
      }
    }

    if (legacySpotifyToken && !restoredCredential) {
      // Rewrite the row without the unowned credential. A current Spotify host
      // sends their own existing/refreshed token on the next Start action.
      saveRoom(room.code, room);
      logger.info('Discarded ownerless persisted Spotify credential', { code: room.code });
    }

    logger.info('Restored room from database', { code: room.code, phase: room.gameState.phase });
  }
  logger.info('Room restoration complete', { count: saved.length });
}

export function registerRoomHandlers(io: TunesServer, socket: TunesSocket) {
  socket.on('create-room', (payload) => {
    if (!isRecord(payload)) return;
    const { playerName, spotifyAccessToken } = payload;
    if (spotifyAccessToken !== undefined && !isShortString(spotifyAccessToken, 1000)) return;
    if (!isShortString(playerName, 100)) {
      socket.emit('error', { message: 'Player name must be between 1 and 30 characters' });
      return;
    }
    const trimmedName = playerName.trim();
    if (trimmedName.length < 1 || trimmedName.length > 30) {
      socket.emit('error', { message: 'Player name must be between 1 and 30 characters' });
      return;
    }

    const code = generateRoomCode();
    const playerId = uuidv4();

    const player: Player = {
      id: playerId,
      name: trimmedName,
      timeline: [],
      tokens: STARTING_TOKENS,
      isHost: true,
      connected: true,
    };

    const room: Room = {
      code,
      players: { [playerId]: player },
      hostId: playerId,
      originalHostId: playerId,
      playbackMode: spotifyAccessToken ? 'spotify' : 'preview',
      settings: { mode: 'original', cardsToWin: DEFAULT_CARDS_TO_WIN, songPack: 'standard' },
      gameState: createDefaultGameState(),
    };

    rooms.set(code, room);
    bindPlayerSocket(io, socket, room, playerId);

    const engine = new GameEngine(room, io);
    setupGameEndHook(engine, code);
    games.set(code, engine);

    if (spotifyAccessToken) {
      engine.setSpotifyToken(spotifyAccessToken);
      roomSpotifyCredentials.set(code, { hostId: playerId, token: spotifyAccessToken });
    }

    persistRoom(code);

    logger.info('Room created', { code, hostId: room.hostId, playerCount: Object.keys(room.players).length });
    socket.emit('room-created', { code, playerId, room });
    // Also send state-sync so the host's player data is fully populated
    socket.emit('state-sync', room);
  });

  socket.on('join-room', (payload) => {
    if (!isRecord(payload)) return;
    const { code, playerName } = payload;
    if (!isShortString(code, 10)) return;
    if (!isShortString(playerName, 100)) {
      socket.emit('error', { message: 'Player name must be between 1 and 30 characters' });
      return;
    }
    const trimmedName = playerName.trim();
    if (trimmedName.length < 1 || trimmedName.length > 30) {
      socket.emit('error', { message: 'Player name must be between 1 and 30 characters' });
      return;
    }

    const upperCode = code.toUpperCase();
    const room = rooms.get(upperCode);

    if (!room) {
      socket.emit('error', { message: 'Room not found' });
      return;
    }

    if (room.gameState.phase === 'game_over') {
      socket.emit('error', { message: 'Game is over — ask the host to restart' });
      return;
    }

    if (Object.keys(room.players).length >= MAX_PLAYERS) {
      socket.emit('error', { message: 'Room is full' });
      return;
    }

    const playerId = uuidv4();
    const player: Player = {
      id: playerId,
      name: trimmedName,
      timeline: [],
      tokens: STARTING_TOKENS,
      isHost: false,
      connected: true,
    };

    room.players[playerId] = player;
    bindPlayerSocket(io, socket, room, playerId);

    // Cancel any pending room cleanup (someone came back)
    cancelRoomCleanup(upperCode);

    // If game is in progress, integrate the late joiner
    const isGameActive = room.gameState.phase !== 'lobby';
    if (isGameActive) {
      const engine = games.get(upperCode);
      if (engine) {
        engine.addLatecomer(playerId);
      }
    }

    persistRoom(upperCode);

    socket.emit('room-joined', { room, playerId });
    socket.to(upperCode).emit('player-joined', player);

    // If game is active, send game state so the late joiner enters the game screen
    if (isGameActive) {
      socket.emit('game-started', { gameState: room.gameState });
      if (room.gameState.currentTurnPlayerId && room.gameState.currentSong) {
        socket.emit('new-turn', {
          turnPlayerId: room.gameState.currentTurnPlayerId,
          songCard: { id: room.gameState.currentSong.id },
        });
      }
    }
  });

  socket.on('rejoin-room', (payload) => {
    if (!isRecord(payload)) return;
    const { code, playerId, waitForPlayback } = payload;
    if (!isShortString(code, 10) || !isShortString(playerId, 64)) return;
    const upperCode = code.toUpperCase();
    const room = rooms.get(upperCode);

    if (!room || !room.players[playerId]) {
      socket.emit('error', { message: 'Room not found or player unknown', code: 'REJOIN_FAILED' });
      return;
    }
    const superseded = supersededSockets.get(socket);
    if (superseded?.code === upperCode && superseded.playerId === playerId) return;

    const player = room.players[playerId];
    const previous = socketToRoom.get(socket.id);
    const sameSocket = previous?.code === upperCode && previous.playerId === playerId;
    player.connected = true;
    bindPlayerSocket(io, socket, room, playerId);

    // Cancel any pending room cleanup (player came back)
    cancelRoomCleanup(upperCode);

    // Restore host role if this is the original host (e.g. they have Spotify connected)
    if (playerId === room.originalHostId && room.hostId !== playerId) {
      const currentHost = room.players[room.hostId];
      if (currentHost) {
        currentHost.isHost = false;
      }
      room.hostId = playerId;
      player.isHost = true;
      roomSpotifyCredentials.delete(upperCode);
      games.get(upperCode)?.setSpotifyToken(null);
      logger.info('Original host restored', { code: upperCode, playerId, name: player.name });
    }

    const engine = games.get(upperCode);
    if (!sameSocket) {
      if (playerId === room.hostId && isActiveGame(room)) {
        if (waitForPlayback === true) holdForHost(room);
        else releaseHostRecovery(room);
      }
      engine?.handlePlayerReconnect(playerId);
      logger.info('Player rejoined', { code: upperCode, playerId, name: player.name });
    }

    // One snapshot preserves challenge and reveal without replaying a turn.
    socket.emit('room-joined', { room, playerId, rejoined: true });
    if (!sameSocket) socket.to(upperCode).emit('state-sync', room);
    if (waitForPlayback !== true) sendLegacyRejoinState(socket, room, playerId);

    // Re-send song history if available
    if (engine) {
      const history = engine.getSongHistory();
      if (history.length > 0) {
        socket.emit('song-history', { history });
      }
    }

    persistRoom(upperCode);
  });

  socket.on('host-playback-suspended', () => {
    const room = getSocketHostRoom(socket);
    if (!room || !isActiveGame(room)) return;
    holdForHost(room);
    io.to(room.code).emit('state-sync', room);
  });

  // Only fixed categories, never host-supplied messages or device details.
  // A sound-check event cannot advance the room clock.
  socket.on('sound-check', (payload) => {
    const room = getSocketHostRoom(socket);
    if (!room || !isRecord(payload)) return;
    const { speaker, result } = payload;
    if (speaker !== 'browser' && speaker !== 'connect') return;
    if (!['progress', 'stalled', 'muted', 'denied', 'offline', 'limited', 'expired', 'unavailable', 'error'].includes(result)) return;
    logger.info('Spotify playback check', { speaker, result, phase: room.gameState.phase });
  });

  socket.on('song-playing', (payload) => {
    const room = getSocketHostRoom(socket);
    if (!room || room.hostRecovery || !isRecord(payload) || !isShortString(payload.cardId, 128)) return;
    games.get(room.code)?.confirmSong(payload.cardId);
  });

  socket.on('host-playback-ready', (payload) => {
    const room = getSocketHostRoom(socket);
    if (!room?.hostRecovery || !isRecord(payload) || payload.recoveryId !== room.hostRecovery.id) return;
    // A recovery can interrupt the very first transfer, before the clock starts.
    if (room.gameState.currentSong) games.get(room.code)?.confirmSong(room.gameState.currentSong.id);
    releaseHostRecovery(room);
    io.to(room.code).emit('state-sync', room);
  });

  socket.on('leave-room', () => {
    handleLeave(io, socket, true);
  });

  socket.on('update-settings', (settings) => {
    if (!isRecord(settings)) return;
    const mapping = socketToRoom.get(socket.id);
    if (!mapping) return;
    const room = rooms.get(mapping.code);
    if (!room || room.hostId !== mapping.playerId) return;

    // Validate free-form settings fields before merging
    if (settings.playlistUrl != null && !isShortString(settings.playlistUrl, 300)) {
      socket.emit('error', { message: 'Playlist URL is too long' });
      return;
    }
    for (const field of ['decades', 'genres', 'regions'] as const) {
      const value = settings[field];
      if (value == null) continue;
      if (!Array.isArray(value) || value.length > 50 || !value.every((v) => isShortString(v, 50))) {
        socket.emit('error', { message: `Invalid ${field} filter` });
        return;
      }
    }

    // Validate cardsToWin
    if (settings.cardsToWin != null) {
      const ctw = Number(settings.cardsToWin);
      if (isNaN(ctw) || ctw < MIN_CARDS_TO_WIN || ctw > MAX_CARDS_TO_WIN) {
        socket.emit('error', { message: `cardsToWin must be between ${MIN_CARDS_TO_WIN} and ${MAX_CARDS_TO_WIN}` });
        return;
      }
      settings.cardsToWin = ctw;
    }

    // Validate mode
    if (settings.mode != null && !VALID_GAME_MODES.includes(settings.mode as GameMode)) {
      socket.emit('error', { message: 'Invalid game mode' });
      return;
    }

    room.settings = { ...room.settings, ...settings };
    io.to(mapping.code).emit('settings-updated', room.settings);
    persistRoom(mapping.code);
  });

  // The host can keep the table together when Spotify is unavailable.
  // Never switch an active game, a different room or a deck being prepared.
  socket.on('switch-to-previews', (payload) => {
    const room = getSocketHostRoom(socket);
    if (!room || !isRecord(payload) || room.code !== payload.code || room.playbackMode !== 'spotify'
      || room.gameState.phase !== 'lobby' || preparingDeck.has(room)) return;
    if (!hasPreviewSongs()) {
      socket.emit('error', { message: 'There are too few clips available to switch this room.' });
      return;
    }
    roomSpotifyCredentials.delete(room.code);
    games.get(room.code)?.setSpotifyToken(null);
    room.playbackMode = 'preview';
    room.settings = { mode: room.settings.mode, cardsToWin: room.settings.cardsToWin, songPack: 'standard' };
    persistRoom(room.code);
    io.to(room.code).emit('state-sync', room);
  });

  socket.on('start-game', async (data) => {
    let pendingRoom: Room | undefined;
    try {
      const mapping = socketToRoom.get(socket.id);
      if (!mapping) {
        socket.emit('error', { message: 'Connection lost. Please refresh and rejoin the room.' });
        return;
      }
      const room = rooms.get(mapping.code);
      if (!room) {
        socket.emit('error', { message: 'Room no longer exists.' });
        return;
      }
      if (room.hostId !== mapping.playerId) {
        socket.emit('error', { message: 'Only the host can start the game.' });
        return;
      }

      // Guard against double start
      if (room.gameState.phase !== 'lobby') {
        socket.emit('error', { message: 'Game already in progress' });
        return;
      }

      const playerCount = Object.keys(room.players).length;
      if (playerCount < MIN_PLAYERS) {
        socket.emit('error', { message: `Need at least ${MIN_PLAYERS} players` });
        return;
      }
      if (preparingDeck.has(room)) {
        socket.emit('resolving-tracks');
        return;
      }
      preparingDeck.add(room);
      pendingRoom = room;

      // Accept a fresh Spotify token from the client (handles token expiry)
      if (room.playbackMode !== 'preview' && data?.spotifyAccessToken && isShortString(data.spotifyAccessToken, 1000)) {
        roomSpotifyCredentials.set(mapping.code, {
          hostId: mapping.playerId,
          token: data.spotifyAccessToken,
        });
        const engine = games.get(mapping.code);
        if (engine) engine.setSpotifyToken(data.spotifyAccessToken);
      }

      const spotifyToken = spotifyTokenForHost(
        room.hostId,
        roomSpotifyCredentials.get(mapping.code),
      );
      logger.info('Starting game', {
        code: mapping.code,
        hasSpotifyToken: !!spotifyToken,
        songPack: room.settings.songPack,
      });
      const { songPack, decades, genres, regions, playlistUrl } = room.settings;
      const requirePreview = !spotifyToken;
      const effectiveSongPack = getEffectiveSongPack(songPack, requirePreview);
      let deck: import('@tunes/shared').SongCard[];

      if (effectiveSongPack === 'playlist') {
        // Validate playlist URL is provided
        if (!playlistUrl || playlistUrl.trim() === '') {
          socket.emit('error', { message: 'Please enter a Spotify playlist URL before starting.' });
          return;
        }

        if (!spotifyToken) {
          socket.emit('error', { message: 'Spotify connection required for playlist mode.' });
          return;
        }

        // Fetch songs directly from a Spotify playlist
        io.to(mapping.code).emit('resolving-tracks');
        deck = await fetchPlaylistDeck(playlistUrl, spotifyToken);
        if (deck.length === 0) {
          socket.emit('error', { message: 'Could not load songs from that playlist. It may be empty, private, or the link is invalid.' });
          return;
        }
        if (deck.length < 10) {
          socket.emit('error', {
            message: `That playlist only has ${deck.length} playable track${deck.length === 1 ? '' : 's'}. A minimum of 10 are needed for a good game. Try a larger playlist.`,
          });
          return;
        }
      } else {
        // Use built-in song database with optional decade/genre/region filters
        const filters = getBuiltInDeckFilters(
          effectiveSongPack,
          decades,
          genres,
          regions,
          requirePreview,
        );
        // In preview mode, select from the playable catalogue up front. If we
        // select first and filter afterwards, a healthy preview catalogue can
        // still randomly produce too few playable cards.
        deck = selectGameDeck(
          undefined,
          filters.decades,
          filters.genres,
          filters.regions,
          requirePreview,
        );
        if (deck.length === 0) {
          socket.emit('error', { message: 'Not enough songs for the selected filters. Try broadening your selection.' });
          return;
        }

        // Resolve Spotify track IDs if token available
        if (spotifyToken) {
          io.to(mapping.code).emit('resolving-tracks');
          const playable = await resolveTrackIds(deck, spotifyToken);
          if (playable.length === 0) {
            socket.emit('error', { message: 'Could not find any songs on Spotify. Please try again.' });
            return;
          }
          deck = playable;
        } else {
          // Preview mode: only keep songs that have a pre-baked previewUrl
          deck = deck.filter((s) => !!s.previewUrl);
          if (deck.length === 0) {
            socket.emit('error', {
              message: 'No song previews available. Please use "Host with Spotify" to play.',
            });
            return;
          }
          if (deck.length < 10) {
            socket.emit('error', {
              message: `Only ${deck.length} songs have preview audio. Try broadening your selection or use "Host with Spotify".`,
            });
            return;
          }
        }
      }

      if (socketToRoom.get(socket.id)?.playerId !== mapping.playerId || room.hostId !== mapping.playerId
        || room.gameState.phase !== 'lobby') return;

      let engine = games.get(mapping.code);
      if (!engine) {
        engine = new GameEngine(room, io);
        setupGameEndHook(engine, mapping.code);
        games.set(mapping.code, engine);
      }

      // Re-register hook in case engine was reused from a previous game
      setupGameEndHook(engine, mapping.code);

      engine.startGame(deck, !!spotifyToken && data?.waitForPlayback === true);
      persistRoom(mapping.code);
    } catch (err) {
      logger.error('start-game handler failed', { error: String(err) });
      socket.emit('error', { message: 'Failed to start game. Please try again.' });
    } finally {
      if (pendingRoom) preparingDeck.delete(pendingRoom);
    }
  });

  registerGameActionHandlers(socket, {
    getEngine,
    getMapping: (socketId) => socketToRoom.get(socketId),
    getRoom: (code) => rooms.get(code),
    persistRoom,
  });

  socket.on('restart-game', () => {
    const mapping = socketToRoom.get(socket.id);
    if (!mapping) return;
    const room = rooms.get(mapping.code);
    if (!room) return;

    // Only the host can restart
    if (room.hostId !== mapping.playerId) {
      socket.emit('error', { message: 'Only the host can restart the game' });
      return;
    }

    // Reset engine state
    const engine = games.get(mapping.code);
    if (engine) {
      engine.resetGame();
    } else {
      // No engine — reset room state manually
      room.gameState = createDefaultGameState();
      for (const player of Object.values(room.players)) {
        player.timeline = [];
        player.tokens = STARTING_TOKENS;
      }
    }

    // Remove disconnected players
    for (const [id, player] of Object.entries(room.players)) {
      if (!player.connected) {
        delete room.players[id];
      }
    }

    persistRoom(mapping.code);

    io.to(mapping.code).emit('game-restarted', { room });
  });

  socket.on('buzz', () => {
    const mapping = socketToRoom.get(socket.id);
    if (!mapping) return;
    const room = rooms.get(mapping.code);
    if (!room || room.hostRecovery || room.gameState.phase !== 'playing') return;
    if (mapping.playerId === room.gameState.currentTurnPlayerId) return;
    io.to(mapping.code).emit('player-buzzed', { playerId: mapping.playerId });
  });

  registerStatsHandlers(socket);

  socket.on('disconnect', () => {
    handleLeave(io, socket, false);
  });
}

function getEngine(socket: TunesSocket): GameEngine | null {
  const mapping = socketToRoom.get(socket.id);
  if (!mapping || rooms.get(mapping.code)?.hostRecovery) return null;
  return games.get(mapping.code) || null;
}

function getSocketHostRoom(socket: TunesSocket): Room | undefined {
  const mapping = socketToRoom.get(socket.id);
  if (!mapping) return;
  const room = rooms.get(mapping.code);
  if (room?.hostId === mapping.playerId) return room;
}

function isActiveGame(room: Room): boolean {
  return room.gameState.phase !== 'lobby' && room.gameState.phase !== 'game_over';
}

function sendLegacyRejoinState(socket: TunesSocket, room: Room, playerId: string): void {
  const gs = room.gameState;
  if (isActiveGame(room)) socket.emit('game-started', { gameState: gs });
  socket.emit('state-sync', room);
  if (gs.phase === 'game_over' && gs.winnerId !== undefined) {
    socket.emit('game-over', { winnerId: gs.winnerId, players: room.players });
  } else if (gs.phase === 'reveal' && gs.lastReveal) {
    socket.emit('reveal', gs.lastReveal);
  } else if (gs.phase === 'challenge' && gs.currentTurnPlayerId && gs.pendingPlacement !== null) {
    socket.emit('card-placed', {
      playerId: gs.currentTurnPlayerId,
      position: gs.pendingPlacement,
      challengeDeadline: gs.challengeDeadline ?? undefined,
    });
  } else if (gs.currentTurnPlayerId && gs.turnDeadline) {
    socket.emit('turn-started', { turnPlayerId: gs.currentTurnPlayerId, turnDeadline: gs.turnDeadline });
  }
  if (gs.phase === 'playing' && gs.currentSong && playerId === room.hostId) {
    const { spotifyTrackId, previewUrl } = gs.currentSong;
    if (spotifyTrackId || previewUrl) socket.emit('play-song', { spotifyTrackId: spotifyTrackId || '', previewUrl });
  }
}

function holdForHost(room: Room, reconnectDeadline: number | null = null): void {
  room.hostRecovery = { id: uuidv4(), reconnectDeadline };
  games.get(room.code)?.pauseForHost();
}

function releaseHostRecovery(room: Room): void {
  if (!room.hostRecovery) return;
  delete room.hostRecovery;
  games.get(room.code)?.resumeCurrentPhase();
}

function bindPlayerSocket(io: TunesServer, socket: TunesSocket, room: Room, playerId: string): void {
  const previous = socketToRoom.get(socket.id);
  if (previous?.code === room.code && previous.playerId === playerId) return;
  if (previous) handleLeave(io, socket, true);

  // A foreground reconnect can beat the older transport's timeout. Retire its
  // association now so neither its actions nor its eventual teardown affect this seat.
  for (const [socketId, mapping] of socketToRoom) {
    if (mapping.code === room.code && mapping.playerId === playerId) {
      socketToRoom.delete(socketId);
      const oldSocket = io.sockets.sockets.get(socketId);
      if (oldSocket) {
        supersededSockets.set(oldSocket, mapping);
        oldSocket.leave(room.code);
      }
      break;
    }
  }
  socketToRoom.set(socket.id, { code: room.code, playerId });
  socket.join(room.code);
}

function cancelRoomCleanup(code: string): void {
  const timer = roomCleanupTimers.get(code);
  if (timer) {
    clearTimeout(timer);
    roomCleanupTimers.delete(code);
    const recovery = rooms.get(code)?.hostRecovery;
    if (recovery) recovery.reconnectDeadline = null;
    logger.info('Room cleanup cancelled (player reconnected)', { code });
  }
}

function handleLeave(io: TunesServer, socket: TunesSocket, voluntary: boolean = false) {
  const mapping = socketToRoom.get(socket.id);
  if (!mapping) return;

  const room = rooms.get(mapping.code);
  if (!room) return;

  const player = room.players[mapping.playerId];
  if (player) {
    player.connected = false;
  }

  socket.to(mapping.code).emit('player-left', mapping.playerId);
  socketToRoom.delete(socket.id);
  socket.leave(mapping.code);

  const engine = games.get(mapping.code);
  const connectedPlayers = Object.values(room.players).filter((p) => p.connected);
  const hostLeft = mapping.playerId === room.hostId;
  if (connectedPlayers.length === 0) {
    const active = isActiveGame(room);
    const delayMs = active ? EMPTY_GAME_GRACE_MS : EMPTY_LOBBY_GRACE_MS;
    const code = mapping.code;
    if (active) holdForHost(room, Date.now() + delayMs);
    logger.info('All players disconnected, room cleanup scheduled', { code, delayMs });

    if (!roomCleanupTimers.has(code)) {
      const timer = setTimeout(() => {
        roomCleanupTimers.delete(code);
        const currentRoom = rooms.get(code);
        if (!currentRoom) return;
        const stillConnected = Object.values(currentRoom.players).filter((p) => p.connected);
        if (stillConnected.length === 0) {
          logger.info('Room destroyed (cleanup timer expired)', { code });
          games.get(code)?.resetGame();
          rooms.delete(code);
          games.delete(code);
          roomSpotifyCredentials.delete(code);
          deleteRoom(code);
        }
      }, delayMs);
      roomCleanupTimers.set(code, timer);
    }
  } else if (hostLeft && !voluntary) {
    if (isActiveGame(room)) holdForHost(room);
  } else if (hostLeft) {
    const oldHost = room.players[mapping.playerId];
    if (oldHost) {
      oldHost.isHost = false;
    }
    const newHost = connectedPlayers[0];
    room.hostId = newHost.id;
    newHost.isHost = true;
    // Spotify credentials belong to the departed host. The successor must
    // explicitly provide their own token when starting, otherwise preview mode
    // is used.
    roomSpotifyCredentials.delete(mapping.code);
    engine?.setSpotifyToken(null);
    logger.info('Host transferred', { code: mapping.code, newHostId: newHost.id });
    if (room.gameState.currentTurnPlayerId === mapping.playerId) delete room.hostRecovery;
    else releaseHostRecovery(room);
    engine?.handlePlayerVoluntaryLeave(mapping.playerId);
  } else if (voluntary) {
    engine?.handlePlayerVoluntaryLeave(mapping.playerId);
  } else {
    engine?.handlePlayerDisconnect(mapping.playerId);
  }
  io.to(mapping.code).emit('state-sync', room);
  persistRoom(mapping.code);
}

export function getRoomCount(): number {
  return rooms.size;
}

export function getTotalPlayerCount(): number {
  let count = 0;
  for (const room of rooms.values()) {
    count += Object.values(room.players).filter((p) => p.connected).length;
  }
  return count;
}
