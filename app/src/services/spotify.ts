const CLIENT_ID = import.meta.env.VITE_SPOTIFY_CLIENT_ID;
// Use 127.0.0.1 in dev because Spotify rejects "localhost" as insecure
const REDIRECT_URI = window.location.hostname === 'localhost'
  ? `http://127.0.0.1:${window.location.port}/callback.html`
  : `${window.location.origin}/callback.html`;
const SCOPES = [
  'streaming',
  'user-read-email',
  'user-read-private',
  'user-modify-playback-state',
  'user-read-playback-state',
].join(' ');

const TOKEN_ENDPOINT = 'https://accounts.spotify.com/api/token';
const AUTH_ENDPOINT = 'https://accounts.spotify.com/authorize';

function generateRandomString(length: number): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  const array = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(array, (b) => chars[b % chars.length]).join('');
}

async function sha256(plain: string): Promise<ArrayBuffer> {
  const encoder = new TextEncoder();
  return crypto.subtle.digest('SHA-256', encoder.encode(plain));
}

function base64UrlEncode(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function getSpotifyAuthUrl(codeVerifier: string, state: string): Promise<string> {
  if (!CLIENT_ID) throw new Error('Spotify is not configured on this server.');
  const challenge = base64UrlEncode(await sha256(codeVerifier));

  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: 'code',
    state,
    show_dialog: 'true',
    redirect_uri: REDIRECT_URI,
    scope: SCOPES,
    code_challenge_method: 'S256',
    code_challenge: challenge,
  });

  return `${AUTH_ENDPOINT}?${params.toString()}`;
}

async function exchangeCodeForToken(code: string, codeVerifier: string) {
  const res = await fetch(TOKEN_ENDPOINT, {
    signal: AbortSignal.timeout(15000),
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
      code_verifier: codeVerifier,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error_description || 'Token exchange failed');
  }

  const data = await res.json();
  if (!data.access_token || !data.refresh_token) throw new Error('Incomplete Spotify login. Try signing in again.');

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresIn: data.expires_in,
  };
}

export async function refreshAccessToken(
  refreshToken: string,
): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
  const res = await fetch(TOKEN_ENDPOINT, {
    signal: AbortSignal.timeout(15000),
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }),
  });

  if (!res.ok) {
    if (res.status === 400 && localStorage.getItem('spotify_refresh_token') === refreshToken) {
      localStorage.removeItem('spotify_refresh_token');
    }
    throw new Error('Token refresh failed');
  }

  const data = await res.json();
  if (!data.access_token) throw new Error('Spotify sign-in expired.');
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || refreshToken,
    expiresIn: data.expires_in,
  };
}

export async function openSpotifyLogin(): Promise<{ accessToken: string; refreshToken: string }> {
  // Open in the original tap, before the async PKCE digest can lose user activation.
  const verifier = generateRandomString(64);
  const state = generateRandomString(32);
  const popup = window.open('about:blank', '_blank', 'popup,width=500,height=700');
  if (!popup) throw new Error('Allow pop-ups for Tunes, then tap Sign in again.');

  const code = await new Promise<string>((resolve, reject) => {
    const finish = (error?: string, value?: string) => {
      window.removeEventListener('message', handleMessage);
      clearInterval(pollTimer);
      clearTimeout(timeout);
      popup.close();
      if (error || !value) reject(new Error(error || 'Spotify sign-in failed.'));
      else resolve(value);
    };
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== new URL(REDIRECT_URI).origin || event.source !== popup
        || event.data?.type !== 'spotify-auth-callback') return;
      if (event.data.state !== state) return finish('Spotify sign-in expired. Please try again.');
      finish(event.data.error, event.data.code);
    };
    window.addEventListener('message', handleMessage);
    const pollTimer = setInterval(() => {
      if (popup.closed) finish('Spotify sign-in cancelled.');
    }, 500);
    const timeout = setTimeout(() => finish('Spotify sign-in timed out. Try again.'), 180_000);
    void getSpotifyAuthUrl(verifier, state)
      .then(url => { if (!popup.closed) popup.location.replace(url); })
      .catch(() => finish('Could not start Spotify sign-in. Check the site configuration.'));
  });
  return exchangeCodeForToken(code, verifier);
}
