# CowsNBulls 1.3.0 testing report

30 December 2026

**Everything that can be tested without an iPhone passes. The checks on a real iPhone have not been done.** They are listed at the end.

| Suite | Result | Command |
| --- | --- | --- |
| Rules, in Node | 13 of 13 pass | `npm run test:unit` |
| Full app, in Chromium at iPhone sizes | 14 of 14 pass | `npm run test:browser` |
| Smoke test, in WebKitGTK 2.52.6 | 4 of 4 checks pass | `xvfb-run -a node tests/webkit.mjs` |

WebKit is the engine Safari uses, but this is the Linux build. It is good evidence for iPhone, not proof.

## Word library

| Criterion | Result | How it was checked |
| --- | --- | --- |
| Exactly 3,000 target words | Pass | Automated |
| Every word has five letters | Pass | Automated |
| All words unique | Pass | Automated |
| All are valid English words | Pass | 2,998 appear in both source dictionaries. The other two, "emoji" and "popup", appear in one and were added by hand. |
| No proper nouns, offensive or obscure words | Reviewed | Candidates were reviewed by hand and checked against a list of offensive words. This is a judgement, so you may meet a word you would drop. |

The list includes some plurals, such as "books". There are not 3,000 common five-letter words without them.

## No-repeat system

| Criterion | Result | How it was checked |
| --- | --- | --- |
| No repeat within a cycle | Pass | All 3,000 words taken through the real database, in Chromium and in WebKit |
| Daily and Practice share one history | Pass | The Chromium run mixes 1 Daily to 4 Practice games |
| Closing and reopening keeps the position | Pass | Browser closed and restarted; saved data identical |
| Resumes an interrupted game | Pass | Reopened after three guesses with the server switched off |
| New random cycle after 3,000 | Pass | Cycle 2 starts with a different order and 1 word used |
| Actions close together | Pass | 40 simultaneous requests from two windows took one word |
| Failed or damaged data | Pass | A failed write rolls back; a deleted sequence is rebuilt with used words kept |

## Gameplay

| Criterion | Result | How it was checked |
| --- | --- | --- |
| Six attempts, then the answer is revealed | Pass | Played on the on-screen keyboard |
| Repeated letters | Pass | Hand-worked examples, plus 20,000 word pairs |
| Invalid words cost no attempt | Pass | Short and unknown words |
| Letters in any order | Pass | Squares picked, overwritten, deleted and cleared by tapping |
| Keyboard colours | Pass | Compared with the scoring rules |
| Modes are independent | Pass | Separate games and statistics |
| Daily follows the local date | Pass | Clock moved past midnight in India time |
| No guesses after the end, no Daily restart | Pass | Typed and direct attempts refused |

## App

| Criterion | Result | How it was checked |
| --- | --- | --- |
| Works offline after installation | Pass in browsers | Server switched off, app restarted, game finished |
| Keeps data after reopening | Pass in browsers | As above |
| Updates keep existing data | Pass in browsers | New version installed during a game; saved data identical |
| Backup and restore | Pass in browsers | Restored into an empty browser; damaged files refused |
| Nothing sent elsewhere | Pass in browsers | All requests recorded; the page's security policy also blocks other addresses |
| Fits iPhone screens, light and dark | Pass in browsers | Five sizes from 320 × 568 to 430 × 932 |
| Installs through Safari on an iPhone | **Not tested** | Needs your iPhone |
| Opens without Safari's controls | **Not tested** | Needs your iPhone |

## Checks to do on the iPhone

Install CowsNBulls with the steps in the [README](../README.md), then:

1. The Home Screen shows the green icon with the bull.
2. Opened from the icon, there is no address bar.
3. Settings in CowsNBulls says Offline play: Ready.
4. Make two guesses. Turn on Airplane Mode, swipe the app away and reopen it. Both guesses are still there, and you can finish the game.
5. Restart the iPhone. Statistics still show the same numbers.
6. Switch the iPhone between light and dark. CowsNBulls follows.
7. Tap Save backup and save the file to Files.
8. After the next update is published, tap Update. Statistics are unchanged.
