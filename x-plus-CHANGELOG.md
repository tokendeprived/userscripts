# X Plus changelog

## How versions work

The version is set in one place: the `// @version` line of `userscript/x-plus.user.js`.
`node build.mjs` copies it into the Chrome and Firefox manifests, `package.json` and `package-lock.json`.

X Plus is still in early development, so it is on **0.x**:

- **0.MINOR.0** (0.4.x → 0.5.0): new features, or a visible change to an existing one.
- **0.x.PATCH** (0.4.1 → 0.4.2): bug fixes and speedups, with no visible change in what X Plus does.
- **1.0.0**: once X Plus is stable, meaning it goes a while without breaking X or needing reverts.
  After that it follows normal semver: MAJOR for redesigns or removed features, MINOR for features, PATCH for fixes.

A version only ever goes up. Tampermonkey ignores an update whose version isn't higher
than the installed one, so a revert still ships as a new version.
Each published version gets the commit message `X Plus <version>: <what changed>`
and a git tag `x-plus-v<version>`.

## 0.9.0 (2026-12-01)

- **Block ads in timelines**, on by default: hides promoted posts on Home and other timelines across both X's
  new layout and Classic X, collapsing their virtualized slots cleanly without leaving blank gaps. Turn it off
  with "Block ads in timelines" in the settings panel.
- **Built-in debug log** ("Copy debug log" in the settings panel, or `Alt+Shift+X` anywhere on X): records recent
  errors, freezes (long tasks), crash screens, route changes, and All-tab state in memory with no network calls
  and no tweet text, so breakages can be diagnosed from one paste.
- **Navigation stability fixes**: cleans up parked All rows when leaving a post for Home or other pages (instead
  of keeping hidden React roots mounted), caps the parked observer's lifetime, ignores parked panels in the row
  runtime, and widens the React chunk lookup window so All still finds X's live rows after browsing Home first.

## 0.8.2 (2026-12-01)

- X Plus no longer looks for the page markers X removed in 0.8.1's update at all, only for X's own data,
  so it no longer depends on markers that X can drop again. No change in what you see.

## 0.8.1 (2026-12-01)

- Fixes All after X's update today. X removed the markers X Plus used to find a profile's timeline, so
  All could only show copies of posts: opening a post reloaded the whole page, the buttons only opened
  the post, and X's list was switched to Reposts and back. All now finds the timeline through X's own
  data when the markers are missing, and shows X's real posts again.

## 0.8.0 (2026-12-01)

- **One-click unfollow**, on by default: clicking **Following** (on a profile or in a follow list)
  unfollows straight away. X Plus answers X's "Unfollow @name?" dialog itself, and only when the dialog
  names the account you clicked. Turn it off with "Unfollow in one click" in the settings panel.

## 0.7.0 (2026-12-01)

- Go to date now opens a small panel with **From** and **To** days instead of a single date, so it can
  show posts after a day, before a day, or between two days. Results are newest first, as X's search
  can't sort oldest first.

## 0.6.0 (2026-12-01)

- **Go to date** on profiles, beside "Joined …". Pick a day and X's Latest search opens on that
  profile's posts (replies left out) up to the end of that day in your time zone, with older posts as
  you scroll. It opens without reloading the page, and Back returns to the profile. X's profile feed
  can't start at a date, so this uses X's search, which can skip some posts.

## 0.5.1 (2026-11-30)

- Brings back the fallback 0.5.0 removed: when X Plus can't get X's own way of loading a profile's
  posts or reposts, All again switches X's hidden list to load them, instead of saying it is broken.
  The merged reader from 0.5.0 stays.

## 0.5.0 (2026-11-30)

- All no longer works around a missing feed. When X Plus can't get X's own way of loading a profile's
  posts or reposts (usually because X changed something), All now says "All is broken" and names
  what it can't load, with a Retry button. Before, it quietly switched X's hidden list between Posts
  and Reposts to load the pages some other way, which could move the page around unexpectedly.
- One reader for X's timeline data instead of two near-identical copies (one for X's network replies,
  one for X's in-page data store). It reads only what All uses, and now also reads threads from the data store.
- About 250 lines shorter.

## 0.4.2 (2026-11-30)

- Extension: the All tab now uses X's own posts, as the userscript does.
  Before, the extension's settings half tried to load X's code itself, which browsers don't allow
  extensions to do, so All always fell back to hidden copies of X loaded in frames. That meant slow
  loading, copied posts whose buttons only opened the post, and posts swapped in place as better copies arrived.
  Now the half that runs beside X's code looks it up and passes the result on.
- Userscript: no change in behaviour.

## 0.4.1 (2026-11-30)

Versions renumbered from 4.0.51 to 0.x to match how young X Plus is. Same code as 4.0.51.
Because the number went down, existing Tampermonkey installs have to reinstall once by hand.

## 0.4.0: speed (was 4.0.40–4.0.51, 2026-11-30)

- Stopped freezing X on every page load (fonts decoded in idle time).
- Stopped slowing down X everywhere (All tab CSS no longer uses `:has` on the tab bar).
- All no longer freezes the page while its rows load, uses X's own rows again, and loads reposts through X's own code.
- Less stalling while scrolling, opening posts and going back.
- Flag emoji in X's new layout; fixed the language model download failing with 406; translate button matches Edit image.
- Withdrawn: 4.0.50 unloaded All posts far off screen. It broke loading and was undone in 4.0.51.

## 0.3.0: image translation (was 4.0.30–4.0.39, 2026-11-30)

- Reads the text in images and translates it in place. Runs in a background worker and uses the GPU when available.
- Translate button on images, beside X's Edit image button.
- All tab finds X's timeline code by its exports.

## 0.2.0: All tab and compact layout (was 4.0.0–4.0.29, 2026-11-28 to 2026-11-29)

- Profile All tab: posts and reposts merged in order, pages through X's data layer, Back keeps your place.
- Compact layout, hidden suggestions, Classic X support.
- Settings panel above the floating Grok button, scrollable accounts list, dock and drawer fixes, color emoji.
- Old versions 4.0.13–4.0.18 and 4.0.20 were never published.

## 0.1.0: first release (was 3.0.0, 2026-11-27)

Media layouts and the country flag emoji fix.
