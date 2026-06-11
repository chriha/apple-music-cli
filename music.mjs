#!/usr/bin/env node
// Apple Music (local Music.app) playlist manager.
// Drives Music.app via a JXA bridge. macOS only.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dir = dirname(fileURLToPath(import.meta.url));
const BRIDGE = join(__dir, 'jxa', 'bridge.js');

function call(cmd, args = {}) {
  let raw;
  try {
    raw = execFileSync('osascript', ['-l', 'JavaScript', BRIDGE, cmd, JSON.stringify(args)], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (e) {
    const msg = (e.stderr || e.message || '').toString().trim();
    throw new Error(msg.replace(/^.*Error:\s*/, '') || 'osascript failed');
  }
  return JSON.parse(raw);
}

const fmtDur = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

const commands = {
  list() {
    const pls = call('listPlaylists');
    const w = Math.max(...pls.map((p) => p.name.length));
    for (const p of pls) {
      const tag = p.smart ? ' (smart)' : '';
      console.log(`${String(p.count).padStart(5)}  ${p.name.padEnd(w)}  #${p.id}${tag}`);
    }
    console.error(`\n${pls.length} playlists`);
  },

  show([name]) {
    if (!name) die('usage: show <playlist name>');
    const p = call('showPlaylist', { name });
    const gw = Math.max(5, ...p.tracks.map((t) => t.genre.length));
    console.log(`# ${p.name}  (${p.tracks.length} tracks)\n`);
    for (const t of p.tracks) {
      console.log(`${String(t.id).padStart(7)}  ${fmtDur(t.durationSec)}  ${t.genre.padEnd(gw)}  ${t.artist} — ${t.name}`);
    }
  },

  search([query, limit]) {
    if (!query) die('usage: search <query> [limit]');
    const hits = call('searchLibrary', { query, limit: limit ? Number(limit) : 50 });
    for (const t of hits) {
      console.log(`${String(t.id).padStart(7)}  ${t.artist} — ${t.name}  [${t.album}]`);
    }
    console.error(`\n${hits.length} hits (your library only — not Apple's catalog)`);
  },

  create([name]) {
    if (!name) die('usage: create <name>');
    const r = call('createPlaylist', { name });
    console.log(`created "${r.name}" (#${r.id})`);
  },

  rename([name, newName]) {
    if (!name || !newName) die('usage: rename <oldName> <newName>');
    const r = call('renamePlaylist', { name, newName });
    console.log(`renamed to "${r.name}" (#${r.id})`);
  },

  delete([name]) {
    if (!name) die('usage: delete <name>');
    const r = call('deletePlaylist', { name });
    console.log(`deleted "${r.name}"`);
  },

  add([name, ...ids]) {
    if (!name || !ids.length) die('usage: add <playlist> <trackId> [trackId...]');
    const r = call('addToPlaylist', { name, trackIds: ids });
    console.log(`added ${r.added} track(s) to "${r.playlist}"`);
  },

  remove([name, ...ids]) {
    if (!name || !ids.length) die('usage: remove <playlist> <trackId> [trackId...]');
    const r = call('removeFromPlaylist', { name, trackIds: ids });
    console.log(`removed ${r.removed} track(s) from "${r.playlist}"`);
  },

  move([from, to, ...ids]) {
    if (!from || !to || !ids.length) die('usage: move <fromPlaylist> <toPlaylist> <trackId> [trackId...]');
    const r = call('moveTracks', { from, to, trackIds: ids });
    const skip = r.skipped ? `, ${r.skipped} already in "${r.to}" (skipped add)` : '';
    console.log(`moved: ${r.added} added to "${r.to}", ${r.removed} removed from "${r.from}"${skip}`);
  },

  whereis(argv) {
    // whereis <id...>   OR   whereis --in "Playlist Name"
    const inIdx = argv.indexOf('--in');
    let rows;
    if (inIdx !== -1) {
      const pl = argv[inIdx + 1];
      if (!pl) die('usage: whereis --in <playlist>');
      rows = call('whereis', { inPlaylist: pl });
    } else if (argv.length) {
      rows = call('whereis', { trackIds: argv });
    } else {
      die('usage: whereis <trackId...>   |   whereis --in <playlist>');
    }
    for (const r of rows) {
      const manual = r.playlists.filter((p) => !p.smart).map((p) => p.name);
      const smart = r.playlists.filter((p) => p.smart).map((p) => p.name);
      const tag = manual.length ? manual.join(', ') : '⚠ no manual playlist (library only)';
      console.log(`${String(r.id).padStart(7)}  ${r.artist} — ${r.title}`);
      console.log(`         manual: ${tag}`);
      if (smart.length) console.log(`         smart:  ${smart.join(', ')}`);
    }
    const orphans = rows.filter((r) => !r.playlists.some((p) => !p.smart)).length;
    console.error(`\n${rows.length} track(s), ${orphans} in no manual playlist`);
  },

  help() {
    console.log(`music.mjs — local Apple Music playlist manager

  list                          list all playlists
  show <playlist>               show tracks in a playlist
  search <query> [limit]        search your library (not Apple catalog)
  create <name>                 create empty playlist
  rename <old> <new>            rename playlist
  delete <name>                 delete playlist
  add <playlist> <id...>        add library track(s) by id
  remove <playlist> <id...>     remove track(s) by id
  move <from> <to> <id...>      move track(s): add to <to>, remove from <from>
  whereis <id...>               which playlists contain track(s)
  whereis --in <playlist>       same, for every track in a playlist

ids come from 'show' / 'search' output.`);
  },
};

function die(msg) { console.error(msg); process.exit(1); }

const [cmd, ...rest] = process.argv.slice(2);
const fn = commands[cmd] || commands.help;
try {
  fn(rest);
} catch (e) {
  die('error: ' + e.message);
}
