# apple-music-cli

Manage your local Apple Music (Music.app) playlists from the shell. **macOS only** — drives Music.app via JXA (`osascript`). No Apple Developer account, no tokens, no auth.

## Requirements

- macOS with the **Music** app
- **Node.js ≥ 18**
- On first run, macOS asks to allow your terminal to control Music: System Settings → Privacy & Security → Automation → enable Music for your terminal.

## Install

```bash
git clone https://github.com/chriha/apple-music-cli.git
cd apple-music-cli
node music.mjs help
```

No dependencies to install — it only uses Node's standard library and the built-in `osascript`.

## Commands

```bash
node music.mjs list                       # all playlists + ids + track counts
node music.mjs show "Deep House"          # tracks in a playlist (id, duration, genre, artist — title)
node music.mjs search "radiohead" 20      # search YOUR library (not Apple's catalog)
node music.mjs create "Road Trip"
node music.mjs rename "Road Trip" "Roadtrip 2026"
node music.mjs add "Roadtrip 2026" 13581 13147       # add track(s) by id
node music.mjs remove "Roadtrip 2026" 13581          # remove track(s) by id
node music.mjs move "Deep House" "Melodic House" 17442 17444   # add to 2nd, remove from 1st
node music.mjs whereis 17442                         # which playlists contain a track
node music.mjs whereis --in "Least Played"           # same, for every track in a playlist
node music.mjs delete "Roadtrip 2026"
```

Track ids are the first column of `show` / `search` output (Music.app `databaseID`).

| Command | Description |
|---|---|
| `list` | List all playlists with id and track count |
| `show <playlist>` | List tracks (id, duration, genre, artist — title) |
| `search <query> [limit]` | Search your library by text |
| `create <name>` | Create an empty playlist |
| `rename <old> <new>` | Rename a playlist |
| `delete <name>` | Delete a playlist |
| `add <playlist> <id...>` | Add track(s) to a playlist |
| `remove <playlist> <id...>` | Remove **all** matching entries of each id |
| `move <from> <to> <id...>` | Add to `<to>` (skips if already there), remove from `<from>` |
| `whereis <id...>` | Show which playlists contain each track (manual vs smart) |
| `whereis --in <playlist>` | Run `whereis` for every track in a playlist |

### zsh note

Unquoted `$VAR` does **not** word-split in zsh, so a space-joined id list arrives as a single argument. Use an array instead:

```zsh
ids=(17442 17444 17446)
node music.mjs move "Deep House" "Melodic House" $ids
```

## Limits

- **Library only.** Search/add operate on tracks already in your library. Adding brand-new songs from Apple's full catalog requires the cloud Apple Music API (Apple Developer account + MusicKit tokens) — out of scope here.
- **Smart playlists** are rule-driven and effectively read-only; create/add/move target normal playlists. `whereis` flags smart vs manual membership so you can tell deliberate placement from automatic.
- Cloud (streaming, not downloaded) tracks live only inside playlists, not the library master — the tool handles this when resolving ids.

## How it works

`music.mjs` (Node CLI) spawns `osascript -l JavaScript jxa/bridge.js <cmd> <jsonArgs>`. The bridge talks to Music.app and returns a single line of JSON. Add a command by adding a `case` in `jxa/bridge.js` and a handler in `music.mjs`.

Because `bridge.js` returns plain JSON, you can script on top of it (dedupe, rule-based playlist building, scheduled sync) by calling commands from any Node script with `execFileSync`.

## License

[MIT](LICENSE) © Chris Hartmann
