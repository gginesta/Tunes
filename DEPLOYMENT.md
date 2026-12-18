# Tunes deployment

Production: https://tunes.buzzrounds.com

Tunes runs as a single Docker container (`tunes-app`) in its own compose project on the Apps server. Its SQLite database and song data live in a host folder mounted into the container, and the Spotify client ID is baked into the frontend at build time from a server-side build file. A deploy only rebuilds and recreates `tunes-app`. It never touches the database, the Spotify configuration, the domain/proxy, or any other application on the server.

## Deploy access

Deploys go through a restricted SSH account, `tunes-deploy`, on the Apps server. The account has no shell and no general privileges: every SSH command is forced through a wrapper that accepts only the commands below, and the account can only run the Tunes deploy script as root.

The server's SSH port is reachable only over Tailscale, and only from devices the server firewall allows. Ask Guillermo (or Forge) for the key and for network access; never paste the private key into chat, logs, issues, or commits.

```bash
# Set up once (paths are examples)
ssh -i <path-to-tunes-deploy-key> -o IdentitiesOnly=yes tunes-deploy@<apps-server-tailnet-address> -- --status
```

Use `--` before the remote command so flags like `--status` are not read by the local `ssh` client.

## Commands

| Command | What it does | Restarts Tunes? |
| --- | --- | --- |
| `--status` | Deployed version, commit SHA, image and image digest, container health, uptime, restarts, `/health` output, and available rollback points | No |
| `--logs [lines]` | Recent `tunes-app` logs, sanitized (default 50, max 200) | No |
| `--dry-run [ref]` | Resolves `ref` (default `main`), checks it is on `main` and passed CI, checks the Tunes config/data files and container health | No |
| `deploy [ref]` | Full Tunes-only deploy of `ref` (default `main`) | Yes, recreates `tunes-app` only |
| `--rollback <basename>` | Restores the compose file from a rollback point listed by `--status` (for example `pre-v2.3.2-20261218`) | Yes, recreates `tunes-app` only |

## Safety gates

- Only commits on `main` can be deployed: `main` itself, or a commit SHA that is on `main` (an ancestor of the current `main` tip). Unmerged branches and commits are rejected.
- Before building, the deploy checks GitHub's check runs for that commit. The CI `verify` check must be completed successfully, and no other check run may be failing or unfinished.
- Before changing anything, the deploy checks that the Tunes build config, app env, compose file, and SQLite database exist.
- Every deploy saves a rollback point first: the current compose file, app env, a copy of the data folder, and consistent online SQLite backups.
- The new image is built with the existing Spotify client ID and labeled with the commit SHA. Only `tunes-app` is recreated (`--no-deps`).
- If `tunes-app` does not become healthy, the previous compose file is restored automatically.
- If the requested commit is already running, the deploy does nothing.

## Typical flow

1. Merge the change into `main` through a pull request and wait for CI to pass.
2. `--dry-run main` and confirm it reports the expected commit, `on_main=yes`, and `verify=success`.
3. `--status` and note the current commit and rollback points.
4. `deploy main`. This briefly restarts `tunes-app`, so do it only when nobody is playing, or when Guillermo has approved the deploy.
5. `--status` and confirm the new commit, `health=healthy`, and `restarts=0`. Open https://tunes.buzzrounds.com and check the version shown on the home screen.
6. If something is wrong, `--rollback <basename>` using a rollback point from `--status`, then check `--status` again.
