import type {
  GameSettings,
  GameStats,
  GameHistoryEntry,
  LeaderboardEntry,
  PlayedSong,
  Player,
  RevealResult,
  Room,
  SongCard,
  SongGuess,
} from './types';

export interface ClientToServerEvents {
  'create-room': (data: { playerName: string; spotifyAccessToken?: string }) => void;
  'join-room': (data: { code: string; playerName: string }) => void;
  'rejoin-room': (data: { code: string; playerId: string; waitForPlayback?: boolean }) => void;
  'host-playback-suspended': () => void;
  'host-playback-ready': (data: { recoveryId: string }) => void;
  'leave-room': () => void;
  'switch-to-previews': (data: { code: string }) => void;
  'update-settings': (settings: Partial<GameSettings>) => void;
  'start-game': (data?: { spotifyAccessToken?: string; waitForPlayback?: boolean }) => void;
  'song-playing': (data: { cardId: string }) => void;
  'sound-check': (data: {
    speaker: 'browser' | 'connect';
    result: 'progress' | 'stalled' | 'muted' | 'denied' | 'offline' | 'limited' | 'expired' | 'unavailable' | 'error';
  }) => void;
  'place-card': (data: { position: number }) => void;
  'challenge': (data?: { position: number }) => void;
  'name-song': (guess: SongGuess) => void;
  'play-anchor': (data: { index: number }) => void;
  'skip-anchors': () => void;
  'skip-song': () => void;
  'buy-card': () => void;
  'confirm-reveal': () => void;
  'ready-for-reveal': (data: { songId: string }) => void;
  'restart-game': () => void;
  'buzz': () => void;
  'get-leaderboard': () => void;
  'get-my-stats': (data: { name: string }) => void;
  'get-my-history': (data: { name: string }) => void;
}

export interface ServerToClientEvents {
  'room-created': (data: { code: string; playerId: string; room: Room }) => void;
  'room-joined': (data: { room: Room; playerId: string; rejoined?: true }) => void;
  'player-joined': (player: Player) => void;
  'player-left': (playerId: string) => void;
  'settings-updated': (settings: GameSettings) => void;
  'game-started': (data: { gameState: Room['gameState']; anchorCards?: Record<string, SongCard> }) => void;
  'new-turn': (data: { turnPlayerId: string; songCard: Partial<SongCard>; deckSize?: number }) => void;
  'card-bought': (data: { playerId: string; deckSize: number }) => void;
  'turn-started': (data: { turnPlayerId: string; turnDeadline: number }) => void;
  'play-song': (data: { spotifyTrackId: string; previewUrl?: string }) => void;
  'card-placed': (data: { playerId: string; position: number; challengeDeadline?: number }) => void;
  'challenge-made': (data: { challengerId: string; position?: number }) => void;
  'reveal-readiness': (data: { playerIds: string[] }) => void;
  'reveal': (data: RevealResult) => void;
  'shared-timeline-updated': (data: { timeline: SongCard[] }) => void;
  'tokens-updated': (data: { playerId: string; tokens: number }) => void;
  'timeline-updated': (data: { playerId: string; timeline: SongCard[] }) => void;
  'song-named': (data: { playerId: string; correct: boolean; titleMatch?: boolean; artistMatch?: boolean }) => void;
  'game-over': (data: { winnerId: string; players: Record<string, Player> }) => void;
  'resolving-tracks': () => void;
  'game-restarted': (data: { room: Room }) => void;
  'error': (data: { message: string; code?: string }) => void;
  'server-config': (data: { previewSongsAvailable: boolean }) => void;
  'state-sync': (room: Room) => void;
  'song-history': (data: { history: PlayedSong[] }) => void;
  'game-stats': (data: GameStats) => void;
  'player-disconnected': (data: { playerId: string; reconnectDeadline: number }) => void;
  'player-reconnected': (data: { playerId: string }) => void;
  'player-timed-out': (data: { playerId: string }) => void;
  'player-buzzed': (data: { playerId: string }) => void;
  'leaderboard': (data: { entries: LeaderboardEntry[] }) => void;
  'my-stats': (data: { stats: LeaderboardEntry | null }) => void;
  'my-history': (data: { games: GameHistoryEntry[] }) => void;
}
