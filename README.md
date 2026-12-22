# SRH Tracker (unofficial, free)

GitHub Actions updates the data about every 15 minutes, GitHub Pages hosts the site, ntfy sends alerts.

## Set up
1. Create a **public** GitHub repository and add these files.
2. Get a free key at https://cricketdata.org.
3. Settings > Secrets and variables > Actions:
   - Secret `CRICKET_API_KEY`: your key.
   - Variable `NTFY_PREFIX`: a unique word, for example `srh-` plus some random letters.
4. Settings > Pages > Source: **GitHub Actions**.
5. Actions > update > Run workflow. The site address appears on the run.

## Limits
- 100 data hits a day: scores and alerts lag, more so with several matches at once. Some alerts will be missed.
- GitHub can delay or skip scheduled runs, and turns schedules off after 60 days without repository activity.
- ntfy topics are public: anyone who knows one can read it or post to it. ntfy.sh also limits how many messages it accepts.
- The feed's response fields are untested with a real key, and domestic coverage is unconfirmed.
- No "in or out of the XI" alert. The free feed often has no squads, so players are matched by the `teams` in `squad.json`; `fixtures.json` fills gaps in the feed.

`npm test` runs against a fake feed.
