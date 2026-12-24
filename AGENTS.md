# Agent instructions for Tunes

## Deploying

- Production deploys use the restricted `tunes-deploy` SSH account. It accepts only the commands listed in [DEPLOYMENT.md](DEPLOYMENT.md). Any other command is rejected.
- Get the key from Guillermo or Forge. Never print, paste, or commit the private key.
- Put `--` before the remote command:

```bash
SSH="ssh -i <path-to-tunes-deploy-key> -o IdentitiesOnly=yes tunes-deploy@<apps-server-tailnet-address> --"
$SSH --status
$SSH --logs 100
$SSH --dry-run main
$SSH deploy main
$SSH --rollback <basename-from-status>
```

## Rules

1. Only deploy commits that are merged into `main` and have passing CI. The server enforces this, but check it yourself too.
2. Always run `--dry-run <ref>` before `deploy`.
3. `deploy` and `--rollback` restart `tunes-app` and end any active games. Only run them when Guillermo has approved that deploy, and prefer a time when nobody is playing.
4. Deploy only Tunes. Never try to reach other applications, other folders, or server settings; the account cannot, and must not.
5. After deploying, verify with `--status` (commit, `health=healthy`, `restarts=0`) and check the version on https://tunes.buzzrounds.com.
6. If the deploy fails or the site misbehaves, run `--status` and `--logs`, then roll back with `--rollback <basename>` if needed, and report what happened.
7. Do not merge pull requests or change `main` as part of a deploy unless Guillermo asked for it.
