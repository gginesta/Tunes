import { Server } from 'socket.io';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  Room,
  SongCard,
  SongGuess,
  PlayedSong,
  PlayerStats,
  GameStats,
} from '@tunes/shared';
import {
  STARTING_TOKENS,
  MAX_TOKENS,
  SKIP_COST,
  CHALLENGE_COST,
  BUY_CARD_COST,
  CHALLENGE_WINDOW_MS,
  TURN_TIME_MS,
  COOP_WRONG_PENALTY,
  DISCONNECT_GRACE_MS,
} from '@tunes/shared';
import { logger } from './logger';
import { fuzzyMatch } from './fuzzy';
import { fisherYatesShuffle } from './shuffle';

type TunesServer = Server<ClientToServerEvents, ServerToClientEvents>;

export class GameEngine {
  private room: Room;
  private io: TunesServer;
  private deck: SongCard[] = [];
  private spotifyAccessToken: string | null = null;
  private challengeTimer: ReturnType<typeof setTimeout> | null = null;
  private waitForPlayback = false;
  private awaitingSong = false;
  private turnTimer: ReturnType<typeof setTimeout> | null = null;
  private anchorTimer: ReturnType<typeof setTimeout> | null = null;
  private phaseDeadline: number | null = null;
  private hostPause: { startedAt: number; remaining: number | null } | null = null;
  private songNamed = new Set<string>();
  /** Tracks whether each player's song name guess was correct this round */
  private songNameCorrect = new Map<string, boolean>();
  /** Tracks the active player's year guess for Expert mode */
  private yearGuess: number | null = null;
  /** Grace period timers for disconnected players */
  private disconnectTimers: Map<string, ReturnType<typeof setTimeout>> = new Map();
  /** Per-player stats tracked throughout the game */
  private playerStats: Map<string, PlayerStats> = new Map();
  /** Timestamp when the current turn started (for fastest placement tracking) */
  private turnStartTime: number = 0;
  /** Total rounds played */
  private totalRounds: number = 0;
  /** History of all played songs */
  private songHistory: PlayedSong[] = [];
  /** Current round number */
  private roundNumber: number = 0;
  /** Callback invoked after game ends */
  private onGameEndCallback: (() => void) | null = null;
  /** Challenger's proposed positions for the current round */
  private challengerPositions = new Map<string, number>();

  constructor(room: Room, io: TunesServer) {
    this.room = room;
    this.io = io;
  }

  onGameEnd(callback: () => void) {
    this.onGameEndCallback = callback;
  }

  private get mode() {
    return this.room.settings.mode;
  }

  private get isCoop() {
    return this.mode === 'coop';
  }

  setSpotifyToken(token: string | null) {
    this.spotifyAccessToken = token;
    if (!token) {
      this.waitForPlayback = false;
      if (this.awaitingSong) this.confirmSong(this.room.gameState.currentSong?.id ?? '');
    }
  }

  getSongHistory(): PlayedSong[] {
    return this.songHistory;
  }

  getGameStats(): { playerStats: Map<string, PlayerStats>; totalRounds: number } {
    return { playerStats: this.playerStats, totalRounds: this.totalRounds };
  }

  getWinnerId(): string {
    if (this.isCoop) {
      return this.room.gameState.turnOrder[0] || '';
    }
    let winnerId = '';
    let maxCards = 0;
    for (const [id, player] of Object.entries(this.room.players)) {
      if (player.timeline.length > maxCards) {
        maxCards = player.timeline.length;
        winnerId = id;
      }
    }
    return winnerId;
  }

  getRoom(): Room {
    return this.room;
  }

  resetGame() {
    this.clearPhaseTimers();
    this.hostPause = null;

    // Clear disconnect timers
    for (const timer of this.disconnectTimers.values()) {
      clearTimeout(timer);
    }
    this.disconnectTimers.clear();
    delete this.room.hostRecovery;
    delete this.room.reconnectDeadlines;

    // Clear engine state
    this.deck = [];
    this.awaitingSong = false;
    this.waitForPlayback = false;
    this.songNamed.clear();
    this.songNameCorrect.clear();
    this.challengerPositions.clear();
    this.yearGuess = null;
    this.songHistory = [];
    this.roundNumber = 0;
    this.playerStats.clear();
    this.totalRounds = 0;
    this.turnStartTime = 0;

    // Reset all players: clear timelines, restore starting tokens
    for (const player of Object.values(this.room.players)) {
      player.timeline = [];
      player.tokens = STARTING_TOKENS;
    }

    // Reset game state to lobby defaults
    this.room.gameState = {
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
   * Add a late-joining player to an active game.
   * Deals them a starting card and inserts them into the turn order.
   */
  addLatecomer(playerId: string) {
    const gs = this.room.gameState;
    const player = this.room.players[playerId];
    if (!player) return;

    // Deal a starting anchor card if deck has enough cards
    if (this.deck.length >= 2) {
      const card = this.deck.pop()!;
      player.timeline = [card];
      player.tokens = STARTING_TOKENS;
      gs.deckSize = this.deck.length;

      this.io.to(this.room.code).emit('timeline-updated', {
        playerId,
        timeline: player.timeline,
      });
    }

    // Insert into turn order after the current turn index
    const insertAt = gs.turnIndex + 1;
    gs.turnOrder.splice(insertAt, 0, playerId);

    // Initialize stats
    this.playerStats.set(playerId, {
      correctPlacements: 0,
      totalPlacements: 0,
      challengesWon: 0,
      challengesLost: 0,
      longestStreak: 0,
      currentStreak: 0,
      fastestPlacementMs: null,
      decadeAccuracy: {},
      songsNamed: 0,
    });

    logger.info('Late joiner added to game', {
      roomCode: this.room.code,
      playerId,
      playerName: player.name,
      turnOrderPosition: insertAt,
      deckRemaining: this.deck.length,
    });
  }

  /**
   * Skip the anchor card preview phase and start the first turn immediately.
   * Called by the host via the 'skip-anchors' socket event.
   */
  skipAnchors() {
    if (!this.anchorTimer) return;
    this.clearPhaseTimers();
    this.startTurn();
  }

  pauseForHost(): void {
    const now = Date.now();
    this.hostPause ??= {
      startedAt: now,
      remaining: this.phaseDeadline === null ? null : Math.max(0, this.phaseDeadline - now),
    };
    this.clearPhaseTimers();
  }

  resumeCurrentPhase(): void {
    const gs = this.room.gameState;
    const active = gs.currentTurnPlayerId;
    if (!active || this.room.hostRecovery || this.awaitingSong) return;
    if (gs.phase !== 'playing' && gs.phase !== 'challenge') {
      this.hostPause = null;
      return;
    }

    if (!this.room.players[active]?.connected) {
      // A guest can still be away when the host comes back. Wait their normal
      // grace period before changing the turn that everyone just recovered.
      if (!this.disconnectTimers.has(active)) this.handlePlayerDisconnect(active);
      return;
    }

    const pause = this.hostPause;
    this.hostPause = null;
    const remaining = pause?.remaining ?? undefined;
    if (gs.phase === 'challenge') {
      this.startChallengeTimer(remaining);
    } else if (!gs.currentSong) {
      this.startAnchorTimer(remaining);
    } else {
      if (pause) this.turnStartTime += Date.now() - pause.startedAt;
      this.startTurnTimer(active, remaining);
    }
  }

  /**
   * Play a specific anchor card's song during the preview phase.
   * Currently a no-op — the client handles anchor preview visually.
   * Reserved for future audio preview of anchor cards.
   */
  playAnchor(_index: number) {
    // Intentionally empty — anchor preview is visual only for now
  }

  startGame(deck: SongCard[], waitForPlayback = false) {
    this.waitForPlayback = waitForPlayback;
    this.awaitingSong = false;
    this.deck = [...deck];
    this.totalRounds = 0;
    const playerIds = Object.keys(this.room.players);

    // Initialize player stats
    this.playerStats.clear();
    for (const id of playerIds) {
      this.playerStats.set(id, {
        correctPlacements: 0,
        totalPlacements: 0,
        challengesWon: 0,
        challengesLost: 0,
        longestStreak: 0,
        currentStreak: 0,
        fastestPlacementMs: null,
        decadeAccuracy: {},
        songsNamed: 0,
      });
    }

    // Give each player a starting card (or shared timeline for co-op)
    if (this.isCoop) {
      const card = this.deck.pop();
      for (const id of playerIds) {
        this.room.players[id].timeline = [];
        this.room.players[id].tokens = STARTING_TOKENS;
      }
      // Shared timeline starts with one card
      const sharedTimeline = card ? [card] : [];
      this.room.gameState.sharedTimeline = sharedTimeline;
    } else {
      for (const id of playerIds) {
        const card = this.deck.pop();
        if (card) {
          this.room.players[id].timeline = [card];
          this.room.players[id].tokens = STARTING_TOKENS;
        }
      }
    }

    // Shuffle turn order
    const turnOrder = fisherYatesShuffle([...playerIds]);
    this.room.gameState = {
      ...this.room.gameState,
      phase: 'playing',
      currentTurnPlayerId: turnOrder[0],
      currentSong: null,
      pendingPlacement: null,
      challengers: [],
      turnOrder,
      turnIndex: 0,
      deckSize: this.deck.length,
      sharedTimeline: this.room.gameState.sharedTimeline || [],
    };

    logger.info('Game started', {
      roomCode: this.room.code,
      playerCount: playerIds.length,
      mode: this.mode,
      deckSize: this.deck.length,
    });

    // Collect anchor cards for the dealing animation
    const anchorCards: Record<string, SongCard> = {};
    if (this.isCoop) {
      const sharedCard = this.room.gameState.sharedTimeline[0];
      if (sharedCard) {
        // Use a special key so the client knows it's the shared timeline card
        anchorCards['__shared__'] = sharedCard;
      }
    } else {
      for (const id of playerIds) {
        const card = this.room.players[id].timeline[0];
        if (card) {
          anchorCards[id] = card;
        }
      }
    }

    this.io.to(this.room.code).emit('game-started', { gameState: this.room.gameState, anchorCards });

    // Sync each player's starting timeline
    if (this.isCoop) {
      this.io.to(this.room.code).emit('shared-timeline-updated', {
        timeline: this.room.gameState.sharedTimeline,
      });
    } else {
      for (const id of playerIds) {
        this.io.to(this.room.code).emit('timeline-updated', {
          playerId: id,
          timeline: this.room.players[id].timeline,
        });
      }
    }

    // Delay first turn to let clients show the anchor card animation
    this.startAnchorTimer();
  }

  private startAnchorTimer(delay = 3500) {
    this.phaseDeadline = Date.now() + delay;
    this.anchorTimer = setTimeout(() => {
      this.anchorTimer = null;
      this.startTurn();
    }, delay);
  }

  private startTurn() {
    this.hostPause = null;
    const song = this.deck.pop();
    if (!song) {
      this.endGame();
      return;
    }

    this.room.gameState.currentSong = song;
    this.room.gameState.phase = 'playing';
    this.room.gameState.pendingPlacement = null;
    delete this.room.gameState.lastReveal;
    this.room.gameState.challengers = [];
    this.room.gameState.readyForReveal = [];
    delete this.room.gameState.activeGuess;
    this.room.gameState.deckSize = this.deck.length;
    this.songNamed.clear();
    this.songNameCorrect.clear();
    this.challengerPositions.clear();
    this.yearGuess = null;
    this.turnStartTime = Date.now();
    this.roundNumber++;

    const turnPlayerId = this.room.gameState.currentTurnPlayerId!;
    const turnPlayer = this.room.players[turnPlayerId];

    logger.info('Turn prepared', {
      roomCode: this.room.code,
      playerName: turnPlayer?.name,
      songTitle: song.title,
      songArtist: song.artist,
      cardsRemaining: this.deck.length,
    });

    // Send song info to all players (year hidden for active player)
    this.io.to(this.room.code).emit('new-turn', {
      turnPlayerId,
      songCard: { id: song.id },
      deckSize: this.deck.length,
    });

    // The host opts in so older clients and preview rooms keep their timers.
    this.awaitingSong = this.waitForPlayback && !!song.spotifyTrackId;
    if (!this.awaitingSong) this.startTurnTimer(turnPlayerId);

    // Tell host to play the song
    if (song.spotifyTrackId || song.previewUrl) {
      this.io.to(this.room.code).emit('play-song', {
        spotifyTrackId: song.spotifyTrackId || '',
        previewUrl: song.previewUrl,
      });
    }
  }

  confirmSong(cardId: string) {
    const gs = this.room.gameState;
    if (!this.awaitingSong || gs.phase !== 'playing' || gs.currentSong?.id !== cardId) return;
    logger.info('Host confirmed song playback');
    this.awaitingSong = false;
    this.turnStartTime = Date.now();
    this.hostPause = null;
    this.resumeCurrentPhase();
  }

  private startTurnTimer(turnPlayerId: string, delay = TURN_TIME_MS) {
    const turnDeadline = Date.now() + delay;
    this.phaseDeadline = turnDeadline;
    this.room.gameState.turnDeadline = turnDeadline;
    this.io.to(this.room.code).emit('turn-started', { turnPlayerId, turnDeadline });
    this.turnTimer = setTimeout(() => {
      this.turnTimer = null;
      this.room.gameState.turnDeadline = null;
      if (this.room.gameState.phase === 'playing' && this.room.gameState.currentTurnPlayerId === turnPlayerId) {
        this.advanceTurn();
      }
    }, delay);
  }

  private startChallengeTimer(delay = this.isCoop ? 2000 : CHALLENGE_WINDOW_MS) {
    this.phaseDeadline = Date.now() + delay;
    this.room.gameState.challengeDeadline = this.isCoop ? null : this.phaseDeadline;
    this.challengeTimer = setTimeout(() => this.resolveRound(), delay);
  }

  private clearPhaseTimers() {
    if (this.anchorTimer) clearTimeout(this.anchorTimer);
    if (this.turnTimer) clearTimeout(this.turnTimer);
    if (this.challengeTimer) clearTimeout(this.challengeTimer);
    this.anchorTimer = null;
    this.turnTimer = null;
    this.challengeTimer = null;
    this.phaseDeadline = null;
    this.room.gameState.turnDeadline = null;
    this.room.gameState.challengeDeadline = null;
  }

  placeCard(playerId: string, position: number) {
    if (this.awaitingSong) return;
    const gs = this.room.gameState;
    if (gs.phase !== 'playing' || gs.currentTurnPlayerId !== playerId) return;

    // Bounds-check position
    const timeline = this.isCoop ? gs.sharedTimeline : this.room.players[playerId]?.timeline;
    if (!timeline || position < 0 || position > timeline.length) return;

    this.clearPhaseTimers();

    // Track placement speed for stats
    const placementMs = Date.now() - this.turnStartTime;
    const stats = this.playerStats.get(playerId);
    if (stats && (stats.fastestPlacementMs === null || placementMs < stats.fastestPlacementMs)) {
      stats.fastestPlacementMs = placementMs;
    }

    gs.pendingPlacement = position;
    gs.phase = 'challenge';

    this.startChallengeTimer();
    this.io.to(this.room.code).emit('card-placed', {
      playerId,
      position,
      challengeDeadline: gs.challengeDeadline ?? undefined,
    });
  }

  readyForReveal(playerId: string, songId: string) {
    const gs = this.room.gameState;
    if (this.isCoop || this.hostPause || gs.phase !== 'challenge' || gs.currentSong?.id !== songId) return;
    if (!this.room.players[playerId]?.connected || gs.challengers.includes(playerId)) return;
    const ready = gs.readyForReveal ??= [];
    if (ready.includes(playerId)) return;
    ready.push(playerId);
    this.io.to(this.room.code).emit('reveal-readiness', { playerIds: [...ready] });
    this.checkRevealReadiness();
  }

  // Everyone, including the player who can still name the song, must finish.
  // Keep the original deadline for older clients and reconnecting players.
  private checkRevealReadiness() {
    const gs = this.room.gameState;
    if (this.hostPause || !gs.currentTurnPlayerId || !gs.readyForReveal?.includes(gs.currentTurnPlayerId)) return;
    if (Object.keys(this.room.players).every(id =>
      gs.readyForReveal?.includes(id) || gs.challengers.includes(id))) {
      this.resolveRound();
    }
  }

  challenge(challengerId: string, position: number): { error?: string } {
    const gs = this.room.gameState;
    if (gs.phase !== 'challenge') return {};
    if (challengerId === gs.currentTurnPlayerId || gs.readyForReveal?.includes(challengerId)) return {};
    // No challenges in co-op mode
    if (this.isCoop) return {};

    const player = this.room.players[challengerId];
    if (!player || player.tokens < CHALLENGE_COST) return {};

    // Validate position against the active player's timeline
    const activePlayerId = gs.currentTurnPlayerId!;
    const timeline = this.room.players[activePlayerId]?.timeline;
    if (!timeline || position < 0 || position > timeline.length) return {};

    // Reject if another challenger already picked this position
    for (const [, existingPos] of this.challengerPositions) {
      if (existingPos === position) {
        return { error: 'That position is already taken by another challenger' };
      }
    }

    if (gs.challengers.includes(challengerId)) return {};

    gs.challengers.push(challengerId);
    player.tokens -= CHALLENGE_COST;
    this.challengerPositions.set(challengerId, position);

    logger.info('Challenge made', {
      roomCode: this.room.code,
      challengerName: player.name,
      activePlayerId: gs.currentTurnPlayerId,
      challengePosition: position,
    });

    this.io.to(this.room.code).emit('challenge-made', { challengerId, position });
    this.io.to(this.room.code).emit('tokens-updated', {
      playerId: challengerId,
      tokens: player.tokens,
    });
    this.checkRevealReadiness();
    return {};
  }

  nameSong(playerId: string, guess: SongGuess) {
    const gs = this.room.gameState;
    if ((gs.phase !== 'playing' && gs.phase !== 'challenge') || gs.readyForReveal?.includes(playerId)) return;
    if (!gs.currentSong) return;
    if (this.songNamed.has(playerId)) return;

    this.songNamed.add(playerId);

    const titleMatch = fuzzyMatch(guess.title, gs.currentSong.title);
    const artistMatch = guess.artist?.trim()
      ? fuzzyMatch(guess.artist, gs.currentSong.artist)
      : false;

    // Original/coop: title alone is enough for the token
    // Pro/expert: both title and artist required
    const correct = (this.mode === 'original' || this.mode === 'coop')
      ? titleMatch
      : titleMatch && artistMatch;

    logger.info('Song name attempt', {
      roomCode: this.room.code,
      playerName: this.room.players[playerId]?.name,
      guessTitle: guess.title,
      guessArtist: guess.artist || '(empty)',
      actualTitle: gs.currentSong.title,
      actualArtist: gs.currentSong.artist,
      titleMatch,
      artistMatch,
      correct,
      mode: this.mode,
    });

    this.songNameCorrect.set(playerId, correct);
    if (gs.currentTurnPlayerId === playerId) {
      gs.activeGuess = { playerId, correct, titleMatch, artistMatch };
    }

    // Track year guess for Expert mode (only for active player)
    if (this.mode === 'expert' && playerId === gs.currentTurnPlayerId && guess.year != null) {
      this.yearGuess = guess.year;
    }

    if (correct) {
      // Track songsNamed stat
      const stats = this.playerStats.get(playerId);
      if (stats) {
        stats.songsNamed++;
      }

      const player = this.room.players[playerId];
      if (player && player.tokens < MAX_TOKENS) {
        player.tokens += 1;
        this.io.to(this.room.code).emit('tokens-updated', {
          playerId,
          tokens: player.tokens,
        });
      }
    }

    this.io.to(this.room.code).emit('song-named', { playerId, correct, titleMatch, artistMatch });
  }

  skipSong(playerId: string) {
    const gs = this.room.gameState;
    if (gs.phase !== 'playing' || gs.currentTurnPlayerId !== playerId) return;

    // Check affordability before clearing the turn timer — otherwise a
    // broke player's skip would leave the turn with no auto-advance.
    const player = this.room.players[playerId];
    if (!player || player.tokens < SKIP_COST) return;

    this.clearPhaseTimers();

    player.tokens -= SKIP_COST;
    this.io.to(this.room.code).emit('tokens-updated', {
      playerId,
      tokens: player.tokens,
    });

    this.advanceTurn();
  }

  buyCard(playerId: string) {
    const gs = this.room.gameState;
    if (gs.phase === 'lobby' || gs.phase === 'game_over') return;

    const player = this.room.players[playerId];
    if (!player || player.tokens < BUY_CARD_COST) return;

    const card = this.deck.pop();
    if (!card) return;

    player.tokens -= BUY_CARD_COST;
    gs.deckSize = this.deck.length;
    this.io.to(this.room.code).emit('card-bought', { playerId, deckSize: gs.deckSize });

    if (this.isCoop) {
      // In co-op, bought cards go to shared timeline
      this.insertCardInTimeline(this.room.gameState.sharedTimeline, card);
      this.io.to(this.room.code).emit('tokens-updated', { playerId, tokens: player.tokens });
      this.io.to(this.room.code).emit('shared-timeline-updated', {
        timeline: this.room.gameState.sharedTimeline,
      });

      if (this.room.gameState.sharedTimeline.length >= this.room.settings.cardsToWin) {
        this.endGame();
      }
    } else {
      // Insert card in correct chronological position
      this.insertCardInTimeline(player.timeline, card);

      this.io.to(this.room.code).emit('tokens-updated', { playerId, tokens: player.tokens });
      this.io.to(this.room.code).emit('timeline-updated', { playerId, timeline: player.timeline });

      if (player.timeline.length >= this.room.settings.cardsToWin) {
        this.endGame();
      }
    }
  }

  confirmReveal(playerId: string) {
    if (this.room.gameState.phase === 'reveal' && playerId === this.room.hostId) {
      // Set phase immediately to prevent double-tap from calling advanceTurn twice
      this.room.gameState.phase = 'playing';
      this.advanceTurn();
    }
  }

  private resolveRound() {
    this.clearPhaseTimers();

    const gs = this.room.gameState;
    const song = gs.currentSong!;
    const activePlayerId = gs.currentTurnPlayerId!;
    const activePlayer = this.room.players[activePlayerId];
    const position = gs.pendingPlacement!;

    if (this.isCoop) {
      this.resolveCoopRound(song, activePlayerId, activePlayer, position);
      return;
    }

    const timeline = activePlayer.timeline;
    const placementCorrect = this.isPlacementCorrect(timeline, song, position);
    const { correct, activePlayerNamedSong, yearCorrect } = this.evaluateModeResult(
      activePlayerId,
      song,
      placementCorrect,
    );

    this.updateRoundStats(activePlayerId, song, correct, placementCorrect);

    const { winnerId, stolenBy } = this.applyPlacementOutcome(
      activePlayerId,
      song,
      position,
      correct,
    );

    logger.info('Card placed', {
      roomCode: this.room.code,
      playerName: activePlayer.name,
      correct,
      placementCorrect,
      stolenBy: stolenBy ? this.room.players[stolenBy]?.name : null,
      songTitle: song.title,
      songYear: song.year,
    });

    gs.phase = 'reveal';

    this.emitReveal(song, {
      correct,
      winnerId,
      stolenBy,
      placementCorrect,
      songNamed: activePlayerNamedSong,
      yearCorrect,
      timeline,
    });

    // Record song history entry
    this.songHistory.push({
      song,
      turnPlayerId: activePlayerId,
      correct,
      stolenBy,
      roundNumber: this.roundNumber,
    });
    this.io.to(this.room.code).emit('song-history', { history: this.songHistory });

    // Only emit timeline-updated for winnerId if the card wasn't stolen
    // (stolen cards already had their timeline-updated emitted above)
    if (winnerId && !stolenBy) {
      this.io.to(this.room.code).emit('timeline-updated', {
        playerId: winnerId,
        timeline: this.room.players[winnerId].timeline,
      });
    }

    // Check win condition
    if (winnerId && this.room.players[winnerId].timeline.length >= this.room.settings.cardsToWin) {
      this.endGame();
      return;
    }
  }

  /**
   * Combine placement correctness with the extra requirements of the
   * current mode (pro: name the song; expert: name it and nail the year).
   */
  private evaluateModeResult(
    activePlayerId: string,
    song: SongCard,
    placementCorrect: boolean,
  ): { correct: boolean; activePlayerNamedSong: boolean; yearCorrect: boolean | undefined } {
    const activePlayerNamedSong = this.songNameCorrect.get(activePlayerId) === true;
    const yearCorrect = this.mode === 'expert' ? this.yearGuess === song.year : undefined;

    let correct = placementCorrect;
    if (this.mode === 'pro') {
      correct = placementCorrect && activePlayerNamedSong;
    } else if (this.mode === 'expert') {
      correct = placementCorrect && activePlayerNamedSong && yearCorrect === true;
    }
    return { correct, activePlayerNamedSong, yearCorrect };
  }

  /** Update active-player and challenger stats for a resolved round. */
  private updateRoundStats(
    activePlayerId: string,
    song: SongCard,
    correct: boolean,
    placementCorrect: boolean,
  ): void {
    this.totalRounds++;
    const activeStats = this.playerStats.get(activePlayerId);
    if (activeStats) {
      activeStats.totalPlacements++;
      if (correct) {
        activeStats.correctPlacements++;
        activeStats.currentStreak++;
        if (activeStats.currentStreak > activeStats.longestStreak) {
          activeStats.longestStreak = activeStats.currentStreak;
        }
      } else {
        activeStats.currentStreak = 0;
      }
      // Update decade accuracy
      const decade = Math.floor(song.year / 10) * 10;
      if (!activeStats.decadeAccuracy[decade]) {
        activeStats.decadeAccuracy[decade] = { correct: 0, total: 0 };
      }
      activeStats.decadeAccuracy[decade].total++;
      if (placementCorrect) {
        activeStats.decadeAccuracy[decade].correct++;
      }
    }

    for (const challengerId of this.room.gameState.challengers) {
      const challengerStats = this.playerStats.get(challengerId);
      if (challengerStats) {
        if (!correct) {
          // Challenger was right (placement was wrong)
          challengerStats.challengesWon++;
        } else {
          // Challenger was wrong (placement was correct)
          challengerStats.challengesLost++;
        }
      }
    }
  }

  /**
   * Give the card to the active player when correct; otherwise let the
   * first challenger with a correct position steal it. Returns who won
   * the card (or null when it is discarded).
   */
  private applyPlacementOutcome(
    activePlayerId: string,
    song: SongCard,
    position: number,
    correct: boolean,
  ): { winnerId: string | null; stolenBy: string | null } {
    const gs = this.room.gameState;
    const activePlayer = this.room.players[activePlayerId];
    let stolenBy: string | null = null;
    let winnerId: string | null = null;

    if (correct) {
      // Active player keeps the card
      activePlayer.timeline.splice(position, 0, song);
      winnerId = activePlayerId;
    } else if (gs.challengers.length > 0) {
      // Find the first challenger who picked the correct position
      let stealerId: string | null = null;
      for (const cid of gs.challengers) {
        const challengePos = this.challengerPositions.get(cid);
        if (challengePos != null && this.isPlacementCorrect(activePlayer.timeline, song, challengePos)) {
          stealerId = cid;
          break;
        }
      }
      if (stealerId) {
        const stealer = this.room.players[stealerId];
        this.insertCardInTimeline(stealer.timeline, song);
        stolenBy = stealerId;
        winnerId = stealerId;

        this.io.to(this.room.code).emit('timeline-updated', {
          playerId: stealerId,
          timeline: stealer.timeline,
        });
      }
      // If no challenger picked the correct position, card is discarded
    }
    // If incorrect and no challengers, card is discarded

    return { winnerId, stolenBy };
  }

  /** Emit the reveal event with per-challenger feedback. */
  private emitReveal(
    song: SongCard,
    result: {
      correct: boolean;
      winnerId: string | null;
      stolenBy: string | null;
      placementCorrect: boolean;
      songNamed: boolean;
      yearCorrect: boolean | undefined;
      timeline: SongCard[];
    },
  ): void {
    const challengeResults: Record<string, { position: number; correct: boolean }> = {};
    for (const cid of this.room.gameState.challengers) {
      const pos = this.challengerPositions.get(cid);
      if (pos != null) {
        challengeResults[cid] = {
          position: pos,
          correct: this.isPlacementCorrect(result.timeline, song, pos),
        };
      }
    }

    this.room.gameState.lastReveal = {
      song,
      correct: result.correct,
      winnerId: result.winnerId,
      stolenBy: result.stolenBy,
      modeResult: {
        placementCorrect: result.placementCorrect,
        songNamed: result.songNamed,
        yearCorrect: result.yearCorrect,
      },
      challengeResults: Object.keys(challengeResults).length > 0 ? challengeResults : undefined,
    };
    this.io.to(this.room.code).emit('reveal', this.room.gameState.lastReveal);
  }

  private resolveCoopRound(
    song: SongCard,
    activePlayerId: string,
    activePlayer: { tokens: number; timeline: SongCard[] },
    position: number,
  ) {
    const gs = this.room.gameState;
    const sharedTimeline = gs.sharedTimeline;
    const placementCorrect = this.isPlacementCorrect(sharedTimeline, song, position);

    // Update active player stats for co-op
    this.totalRounds++;
    const activeStats = this.playerStats.get(activePlayerId);
    if (activeStats) {
      activeStats.totalPlacements++;
      if (placementCorrect) {
        activeStats.correctPlacements++;
        activeStats.currentStreak++;
        if (activeStats.currentStreak > activeStats.longestStreak) {
          activeStats.longestStreak = activeStats.currentStreak;
        }
      } else {
        activeStats.currentStreak = 0;
      }
      const decade = Math.floor(song.year / 10) * 10;
      if (!activeStats.decadeAccuracy[decade]) {
        activeStats.decadeAccuracy[decade] = { correct: 0, total: 0 };
      }
      activeStats.decadeAccuracy[decade].total++;
      if (placementCorrect) {
        activeStats.decadeAccuracy[decade].correct++;
      }
    }

    if (placementCorrect) {
      // Card goes into shared timeline
      sharedTimeline.splice(position, 0, song);
    } else {
      // Penalty: active player loses a token
      if (activePlayer.tokens > 0) {
        activePlayer.tokens -= COOP_WRONG_PENALTY;
        this.io.to(this.room.code).emit('tokens-updated', {
          playerId: activePlayerId,
          tokens: activePlayer.tokens,
        });
      }
    }

    gs.phase = 'reveal';

    gs.lastReveal = {
      song,
      correct: placementCorrect,
      winnerId: placementCorrect ? activePlayerId : null,
      stolenBy: null,
      modeResult: {
        placementCorrect,
        songNamed: false,
        coopPenalty: !placementCorrect,
      },
    };
    this.io.to(this.room.code).emit('reveal', gs.lastReveal);

    this.io.to(this.room.code).emit('shared-timeline-updated', {
      timeline: sharedTimeline,
    });

    // Record song history entry
    this.songHistory.push({
      song,
      turnPlayerId: activePlayerId,
      correct: placementCorrect,
      stolenBy: null,
      roundNumber: this.roundNumber,
    });
    this.io.to(this.room.code).emit('song-history', { history: this.songHistory });

    // Check co-op win condition
    if (sharedTimeline.length >= this.room.settings.cardsToWin) {
      this.endGame();
      return;
    }
  }

  private isPlacementCorrect(timeline: SongCard[], song: SongCard, position: number): boolean {
    const before = position > 0 ? timeline[position - 1] : null;
    const after = position < timeline.length ? timeline[position] : null;

    if (before && song.year < before.year) return false;
    if (after && song.year > after.year) return false;

    return true;
  }

  private insertCardInTimeline(timeline: SongCard[], card: SongCard) {
    let insertAt = 0;
    for (let i = 0; i < timeline.length; i++) {
      if (timeline[i].year <= card.year) {
        insertAt = i + 1;
      }
    }
    timeline.splice(insertAt, 0, card);
  }

  /**
   * Called when a player disconnects. Starts a grace period before skipping their turn.
   */
  handlePlayerDisconnect(playerId: string): void {
    const gs = this.room.gameState;
    if (gs.phase === 'lobby' || gs.phase === 'game_over') return;

    // Check if all remaining connected players are gone
    const connected = Object.values(this.room.players).filter((p) => p.connected);
    if (connected.length === 0) return; // room cleanup handles this

    const reconnectDeadline = Date.now() + DISCONNECT_GRACE_MS;

    // A rapid disconnect/reconnect/disconnect can re-enter here while an old
    // grace timer is still pending; clear it so Map.set never orphans a timer.
    this.clearDisconnectTimer(playerId);
    (this.room.reconnectDeadlines ??= {})[playerId] = reconnectDeadline;

    // Emit disconnected event so clients can show a countdown
    this.io.to(this.room.code).emit('player-disconnected', { playerId, reconnectDeadline });

    logger.info('Player disconnect grace period started', {
      roomCode: this.room.code,
      playerId,
      playerName: this.room.players[playerId]?.name,
      graceMs: DISCONNECT_GRACE_MS,
    });

    const heldActiveTurn = gs.currentTurnPlayerId === playerId
      && (gs.phase === 'playing' || gs.phase === 'challenge');
    if (heldActiveTurn) this.clearPhaseTimers();

    const timer = setTimeout(() => {
      this.clearDisconnectTimer(playerId);
      this.io.to(this.room.code).emit('player-timed-out', { playerId });
      if (heldActiveTurn && !this.room.hostRecovery && gs.currentTurnPlayerId === playerId
        && (gs.phase === 'playing' || gs.phase === 'challenge')) {
        this.advanceTurn();
      }
    }, DISCONNECT_GRACE_MS);
    this.disconnectTimers.set(playerId, timer);
  }

  private clearDisconnectTimer(playerId: string): boolean {
    const timer = this.disconnectTimers.get(playerId);
    if (!timer) return false;
    clearTimeout(timer);
    this.disconnectTimers.delete(playerId);
    if (this.room.reconnectDeadlines) delete this.room.reconnectDeadlines[playerId];
    return true;
  }

  /**
   * Called when a player reconnects. Clears any pending disconnect timer
   * and restarts phase-appropriate timers if it was their turn.
   */
  handlePlayerReconnect(playerId: string): void {
    if (!this.clearDisconnectTimer(playerId)) return;
    this.io.to(this.room.code).emit('player-reconnected', { playerId });
    if (this.room.gameState.currentTurnPlayerId === playerId) {
      this.resumeCurrentPhase();
    }
  }

  /**
   * Called when a player voluntarily leaves. Skips grace period and
   * immediately advances the turn if it was their turn.
   */
  handlePlayerVoluntaryLeave(playerId: string): void {
    const gs = this.room.gameState;
    if (gs.phase === 'lobby' || gs.phase === 'game_over') return;

    // Clear any existing disconnect timer for this player
    this.clearDisconnectTimer(playerId);

    // Emit disconnected event (no reconnect expected)
    this.io.to(this.room.code).emit('player-disconnected', { playerId, reconnectDeadline: Date.now() });
    this.io.to(this.room.code).emit('player-timed-out', { playerId });

    // If it's their turn, immediately advance
    if (!this.room.hostRecovery && Object.values(this.room.players).some((p) => p.connected)
      && gs.currentTurnPlayerId === playerId && (gs.phase === 'playing' || gs.phase === 'challenge')) {
      this.clearPhaseTimers();
      this.advanceTurn();
    }
  }

  private advanceTurn() {
    const gs = this.room.gameState;
    gs.turnIndex = (gs.turnIndex + 1) % gs.turnOrder.length;

    // Skip disconnected players
    let attempts = 0;
    while (attempts < gs.turnOrder.length) {
      const pid = gs.turnOrder[gs.turnIndex];
      if (this.room.players[pid]?.connected) break;
      gs.turnIndex = (gs.turnIndex + 1) % gs.turnOrder.length;
      attempts++;
    }

    // If no connected player was found, end the game
    const nextPid = gs.turnOrder[gs.turnIndex];
    if (!this.room.players[nextPid]?.connected) {
      logger.warn('No connected players remaining, ending game', { roomCode: this.room.code });
      this.endGame();
      return;
    }

    gs.currentTurnPlayerId = gs.turnOrder[gs.turnIndex];
    this.startTurn();
  }

  private endGame() {
    this.clearPhaseTimers();
    this.room.gameState.phase = 'game_over';

    let winnerId = '';

    if (this.isCoop) {
      // Co-op: everyone wins (or first player as representative)
      winnerId = this.room.gameState.turnOrder[0];
    } else {
      // Find winner (most cards, or first to reach target)
      let maxCards = 0;
      for (const [id, player] of Object.entries(this.room.players)) {
        if (player.timeline.length > maxCards) {
          maxCards = player.timeline.length;
          winnerId = id;
        }
      }
    }

    const finalScores: Record<string, number> = {};
    this.room.gameState.winnerId = winnerId;
    for (const player of Object.values(this.room.players)) {
      finalScores[player.name] = this.isCoop
        ? this.room.gameState.sharedTimeline.length
        : player.timeline.length;
    }
    const winnerName = winnerId ? this.room.players[winnerId]?.name : 'unknown';

    logger.info('Game over', {
      roomCode: this.room.code,
      winner: winnerName,
      mode: this.mode,
      finalScores,
    });

    // Build and emit game stats
    const playerStatsObj: Record<string, PlayerStats> = {};
    for (const [id, stats] of this.playerStats.entries()) {
      playerStatsObj[id] = { ...stats };
    }
    const gameStats: GameStats = {
      playerStats: playerStatsObj,
      totalRounds: this.totalRounds,
    };
    this.io.to(this.room.code).emit('game-stats', gameStats);

    // Emit final song history
    this.io.to(this.room.code).emit('song-history', { history: this.songHistory });

    this.io.to(this.room.code).emit('game-over', {
      winnerId,
      players: this.room.players,
    });

    if (this.onGameEndCallback) {
      this.onGameEndCallback();
    }
  }
}
