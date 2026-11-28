# Reviewing hosted solo campaigns

The hosted game records a balance checkpoint when a solo campaign opens, every fifth turn, and on victory or elimination. Players can turn sharing off in Settings. A report contains the map seed and setup, reporting build, player civilization, winner and victory condition. Each checkpoint records every empire’s economy, population, military size, culture, government and research. Personal combat totals and dated research discoveries come from the player’s event history.

Use the private VPS shell to list recent completed campaigns, then select one by its report ID. The reviewer script can be streamed over an existing authenticated SSH connection.

```sh
ssh meridian-admin 'python3 - --finished' < packaging/hosting/review-campaigns.py
ssh meridian-admin 'python3 - --id REPORT_ID' < packaging/hosting/review-campaigns.py
```

Replace `meridian-admin` with the configured VPS SSH destination. Omit `--finished` to include campaigns in progress. Compare competitors at the same turn and difficulty, check the player’s discovery turns, and inspect the checkpoints leading up to the outcome. The first and last observed turns indicate how much of the campaign was captured. Browser-submitted reports are observational data. Offline checkpoints upload when the hosted game next has a connection.

The private archive uses the room service’s persistent state directory, outside the web root. Reports expire 90 days after their last update. Each keeps its first observation and the latest 95 additional checkpoints. The archive accepts up to 1,024 campaigns. Reloads merge by campaign and turn, and the first recorded ending is preserved. Continuing a finished campaign for total conquest starts a separate report with the same seed.

For games finished before reporting shipped, reopen the campaign in the updated hosted game to submit its surviving position and research history. For the full saved position and written chronicle, the player can use **Load game → Export** in the browser they played in and share the resulting `.meridian.json` file. Earlier economic snapshots cannot be reconstructed from that final position alone.
