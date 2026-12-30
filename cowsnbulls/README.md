# CowsNBulls

An offline five-letter word puzzle for iPhone, built as a Progressive Web App with plain HTML, CSS and JavaScript. It has no dependencies, server, accounts or tracking.

`app/` is the whole game and the only folder that gets published.

## Install it

### 1. Put it online

It needs an HTTPS address for the first download and for updates. **Keep that address for good**: the saved game belongs to it, so a new address starts from zero.

**GitHub Pages**

1. In the repository, open Settings, then Pages, and set Source to **GitHub Actions**.
2. Merge to `master`, or open Actions, choose **Publish CowsNBulls** and tap **Run workflow**.
3. The finished run shows the address, normally `https://felix-roger.github.io/repo-1/`.

**Any other static host**, such as Netlify or Cloudflare Pages: upload the contents of `app/`, or the ready-made `cowsnbulls-site.zip`.

Either way the address can be opened by anyone who knows it. It asks search engines not to list it, and each visitor gets their own separate game, so nobody can see yours.

### 2. Add it to the iPhone

Use iOS 16.4 or later.

1. Open the address in **Safari**, not in a Private tab.
2. Tap **Share**. On iOS 26 it is behind the three dots beside the address bar.
3. Scroll down and tap **Add to Home Screen**.
4. If you see **Open as Web App**, leave it on. Tap **Add**.
5. While still online, open CowsNBulls **from its new icon**. In its Settings, **Offline play** should say **Ready**.

Start playing in the Home Screen app, not in Safari. iOS keeps their saved games apart.

### 3. Play offline

Turn on Airplane Mode and open CowsNBulls from the icon. Everything works except receiving updates.

### 4. Update it

1. Change files in `app/`, raise the version in `app/js/version.js`, and run `npm run build`.
2. Publish to the **same address**.
3. Open CowsNBulls online. When it says a new version is ready, tap **Update**, or close and reopen the app.

Updates replace only the program files. Statistics, history and used words live in a separate database that updates never touch.

### Keep your progress safe

Deleting the Home Screen app deletes its saved game. So can clearing website data in the iPhone's settings. Use **Settings, Save backup** in CowsNBulls now and then, and always before removing the app. **Restore backup** brings everything back.

## How words are chosen

Daily and Practice draw from one shuffled bag of 3,000 words.

- The saved state is the shuffled sequence, the current index and the cycle number. Everything before the index is used; everything after it is available.
- Practice takes the next word in the sequence.
- Daily starts from a fixed schedule that gives each date a word. If that word is already used, it takes the next unused one in the schedule. It then moves that word to the current index, so both modes stay in one sequence.
- Taking a word, logging it and creating the game are one database transaction. It either all happens or none of it does. The database also rejects the same word twice in one cycle.
- After 3,000 words a new shuffle begins and the cycle number goes up. The new cycle never opens with the word just played.
- At start-up the sequence is checked against the used-word log, and rebuilt from the log if they disagree.

A date cannot always give the same word *and* never repeat a word Practice has used. No repeats wins: the Daily depends on the date and on which words you have already used.

## Choices the brief left open

- An unfinished Daily closes when you return on a later day. It counts as a loss if you made at least one guess. If you are mid-game at midnight you can finish it.
- The Daily streak counts consecutive days. The Practice streak counts consecutive wins.
- Switching to Practice opens the current game. **New game** appears when it ends.

## Code

| File in `app/js` | What it does |
| --- | --- |
| `selection.js` | The no-repeat system |
| `evaluate.js`, `stats.js`, `dates.js` | Scoring, statistics and calendar rules |
| `db.js`, `store.js` | IndexedDB, and every saved operation |
| `draft.js` | The row being typed, letters in any order |
| `app.js`, `board.js`, `sheets.js`, `dom.js` | Screens and input |
| `pwa.js`, `../service-worker.js` | Offline use and updates |
| `words-target.js`, `words-guess.js` | 3,000 answers, and 9,643 more accepted guesses |

```
npm start          # http://localhost:8080
npm run build      # after any change in app/
npm test           # browser tests need Playwright with Chromium
```

See [the testing report](docs/TESTING.md) for what has been checked.

## Word sources

Answers were chosen from the SCOWL-based `wordlist-english` package, ranked by everyday use with `wordfreq`, then reviewed by hand. Extra guesses come mainly from `an-array-of-english-words`, with slurs removed. Neither package is used at run time.
