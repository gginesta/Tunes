# Tunes

A real-time multiplayer music party game where players compete to build a chronological timeline of hit songs. Inspired by the popular Tunes card game, powered by Spotify.

## How It Works

1. **Host a room** -- One player connects to Spotify, creates a game room, and shares the 4-letter code
2. **Others join** -- Friends enter the code to join the lobby (no Spotify account needed)
3. **A song plays** -- Each turn, a mystery song plays via Spotify on the host's device
4. **Place it on your timeline** -- The active player guesses where the song falls chronologically among their existing cards
5. **Challenge!** -- Other players have 15 seconds to spend a token and challenge if they think the placement is wrong
6. **First to collect enough cards wins!**

### Spotify on the host’s device

**Host with Spotify** reuses a saved sign-in if present. Use **Sign in to Spotify again** to authorize a different account. Only the host needs Premium. Wait for **Spotify ready on this device** in the lobby. On iPhone, the first transfer can pause until you tap **Play**. The clock waits for the host’s player to report the current song playing. If the speaker goes offline, **Reconnect player** reloads the same room. **Sign in again** renews the account.

### Hosting on an iPhone

Tunes asks Safari to keep your screen awake while you host. If your phone locks or loses its connection during a song, open Tunes again in the same Safari browser. Your friends can stay in the room while you return. Tap **Resume music** if prompted to continue the same turn.

## Features

- **Real-time multiplayer** -- 2-12 players per room via Socket.io (late joiners welcome)
- **Spotify integration** -- Web Playback SDK with PKCE OAuth for the host; HTML5 Audio fallback using preview URLs
- **Device polling** -- Matches the current SDK device ID, then the unique player name when Spotify rewrites the ID
- **614 songs** spanning 1930s-2020s with decade-balanced deck selection
- **4 fully implemented game modes** -- Original, Pro, Expert, and Co-op
- **Token economy** -- Skip songs (1 token), challenge placements (1 token), buy cards (3 tokens), or earn tokens by naming songs
- **Challenge system** -- 15-second countdown window with circular timer (turns red at 5s, synced from server); "No Challenge" button alongside Challenge button
- **Song naming** -- Optional in Original mode, required in Pro/Expert
- **Exact year guessing** -- Required in Expert mode
- **Co-op mode** -- Shared timeline for all players with wrong-placement penalties
- **Sound effects** -- Web Audio API sounds (correct, wrong, challenge, stolen, tick, start) with mute toggle
- **Post-game rankings** -- Results screen with 1st/2nd/3rd medal colors and staggered animations
- **Play Again** -- Host-only button to restart the game in the same room
- **Turn timer** -- 45-second countdown for the active player to place their card; circular timer visible on the song card with color transitions (blue -> orange at 10s -> red at 5s); auto-skips on timeout
- **Persistent storage** -- SQLite database (via better-sqlite3 with WAL mode) preserves rooms across server restarts; Spotify tokens are encrypted at rest (AES-256-GCM)
- **Structured logging** -- JSON structured logger with debug/info/warn/error levels; LOG_LEVEL env var; pretty-print in dev, JSON in production; request and game event logging
- **Health check** -- GET /health returns status, uptime, room/player counts, and version
- **Guest identity** -- No accounts or passwords: leaderboards, stats and history are keyed by your stage name (keep using the same name to build your record)
- **Connection handling** -- An interrupted host can return to their seat and current turn. Choosing to leave hands hosting to a connected player.
- **Anchor card animation** -- Starting cards dealt with a flip animation before the first turn
- **Fuzzy song matching** -- Levenshtein distance with typo tolerance for song naming in Pro/Expert modes
- **Genre & decade packs** -- Filter songs by genre, decade, or both for themed game nights
- **Regional packs** -- UK, Latin, K-Pop, and Bollywood song collections (140 songs)
- **Custom playlists** -- Import any Spotify playlist as a game deck
- **Shareable invite links** -- /join/CODE URLs with copy-to-clipboard and native share
- **"I know this!" buzz** -- Non-active players can signal they know the song
- **Waiting state** -- Music trivia, animated visualizer, and buzz badges between turns
- **Leaderboards & stats** -- Global ranked table, personal stats, and game history
- **Duplicate song dedup** -- Ensures no duplicate songs appear in the same game deck
- **Preview Mode** -- Host without Spotify using 30-second preview clips (no account needed)
- **End-of-game awards** -- Fastest Fingers, Sharpshooter, Hot Streak, Challenge King, Name That Tune
- **Responsive UI** -- Tailwind CSS 4 with Motion animations

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 19, Vite, Tailwind CSS 4, Zustand, Motion |
| Backend | Node.js, Express, Socket.io, TypeScript |
| Database | SQLite via better-sqlite3 (WAL mode) |
| Music | Spotify Web Playback SDK, PKCE OAuth, Web API, HTML5 Audio fallback |
| Logging | Structured JSON logger (server/src/logger.ts) |
| Shared | TypeScript types, constants, and typed Socket.io events |
| Monorepo | npm workspaces (shared, server, app) |

## Project Structure

```
tunes/
├── app/                    # React frontend
│   └── src/
│       ├── components/     # Home, Lobby, Game, Results, Rules screens
│       ├── hooks/          # useSocket, useSpotifyPlayer
│       ├── services/       # Socket.io client, Spotify OAuth, Playback SDK, Audio fallback, Sound effects
│       └── store.ts        # Zustand state management
├── server/                 # Express + Socket.io backend
│   └── src/
│       ├── index.ts        # Server entry point
│       ├── rooms.ts        # Room creation, joining, leaving
│       ├── game.ts         # GameEngine — turns, placement, challenges, scoring
│       ├── songs.ts        # Song loading, deck selection, Spotify track resolution
│       ├── gameActionHandlers.ts # In-game socket actions
│       ├── statsHandlers.ts # Leaderboard & stats lookups
│       ├── validate.ts     # Socket payload guards
│       ├── tokenCrypto.ts  # Spotify token encryption at rest
│       ├── database.ts     # SQLite database setup and room persistence
│       └── logger.ts       # Structured JSON logger
├── shared/                 # Shared TypeScript package
│   └── src/
│       ├── types.ts        # Player, Room, GameState, SongCard, etc.
│       ├── constants.ts    # Game constants (tokens, costs, limits)
│       └── events.ts       # Typed client/server Socket.io events
└── data/
    ├── songs.json          # Song database
    └── tunes.db          # SQLite database (created at runtime)
```

## Getting Started

### Prerequisites

- Node.js 18+
- Spotify Premium account (for the host)
- Spotify Developer App (for the Client ID)

### Spotify Setup

1. Go to https://developer.spotify.com/dashboard
2. Create a new app with Web API and Web Playback SDK enabled
3. Add redirect URI: `http://localhost:5173/callback.html`
4. Copy the Client ID

### Install and Run

```bash
# Install dependencies
npm install

# Create environment file
cp app/.env.example app/.env
# Edit app/.env and add your Spotify Client ID

# Optional: set log level (default: "info")
# export LOG_LEVEL=debug

# Start development (server on :3000, frontend on :5173)
npm run dev
```

Open **http://localhost:5173** in your browser.

### Tests & Lint

```bash
# Run the server test suite (vitest — game engine, fuzzy matching, shuffle)
npm test

# Lint all workspaces (ESLint flat config)
npm run lint
```

Both run in CI on every push; the auto-merge workflow only merges to `main` when they pass.

### Build for Production

```bash
npm run build:shared
npm run build:server
npm run build:app
```

Production configuration (see `.env.example`): `ALLOWED_ORIGINS` for cross-origin
clients (unset = same-origin only) and `TOKEN_ENCRYPTION_KEY` for Spotify token
encryption at rest (auto-generated at `data/.token-key` when unset).

## Game Rules

### Objective

Be the first player to collect the target number of song cards (default: 10) by placing them in the correct chronological order on your timeline.

### Tokens

Each player starts with 2 tokens (max 5). Use them for:

| Action | Cost |
|--------|------|
| Skip a song | 1 token |
| Challenge a placement | 1 token |
| Buy a card (auto-placed correctly) | 3 tokens |
| Name the song correctly | +1 token |

### Turn Flow

1. A mystery song card is drawn from the deck and plays via Spotify
2. The active player has 45 seconds to place the card on their timeline (circular countdown visible on the song card)
3. Other players have 15 seconds to challenge the placement (costs 1 token) or click "No Challenge"
4. The song is revealed:
   - **Correct placement** -- the active player keeps the card
   - **Wrong placement + challenger** -- the first challenger steals the card
   - **Wrong placement + no challenger** -- the card is discarded

### Game Modes

- **Original** -- Place the card. Optionally name the song for a bonus token.
- **Pro** -- Must place correctly AND name the song to keep the card.
- **Expert** -- Must place, name, AND guess the exact year.
- **Co-op** -- Shared timeline for all players. Wrong placements cost the team a token.

## License

Private project.
