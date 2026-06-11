// JXA bridge — driven by Node CLI via: osascript -l JavaScript bridge.js <cmd> <jsonArgs>
// Outputs a single JSON line on stdout. Errors go to stderr + non-zero exit.
ObjC.import('stdlib');

function run(argv) {
  const cmd = argv[0];
  const args = argv[1] ? JSON.parse(argv[1]) : {};
  const Music = Application('Music');
  Music.includeStandardAdditions = true;

  const out = (() => {
    switch (cmd) {
      case 'listPlaylists':   return listPlaylists(Music);
      case 'showPlaylist':    return showPlaylist(Music, args);
      case 'createPlaylist':  return createPlaylist(Music, args);
      case 'renamePlaylist':  return renamePlaylist(Music, args);
      case 'deletePlaylist':  return deletePlaylist(Music, args);
      case 'searchLibrary':   return searchLibrary(Music, args);
      case 'addToPlaylist':   return addToPlaylist(Music, args);
      case 'removeFromPlaylist': return removeFromPlaylist(Music, args);
      case 'moveTracks':      return moveTracks(Music, args);
      case 'whereis':         return whereis(Music, args);
      default: throw new Error('unknown command: ' + cmd);
    }
  })();

  return JSON.stringify(out);
}

// ---- helpers ----

// The main user library, used for searching/looking up tracks.
function lib(Music) {
  // libraryPlaylists()[0] is the master "Library" playlist containing all tracks.
  return Music.libraryPlaylists[0];
}

function findPlaylist(Music, args) {
  const pls = Music.userPlaylists();
  for (const p of pls) {
    if (args.id != null && String(p.id()) === String(args.id)) return p;
    if (args.name != null && p.name() === args.name) return p;
  }
  throw new Error('playlist not found: ' + (args.name ?? args.id));
}

function trackInfo(t) {
  return {
    id: t.databaseID(),
    name: t.name(),
    artist: t.artist(),
    album: t.album(),
    genre: safe(() => t.genre()) || '',
    durationSec: Math.round(t.duration()),
  };
}

// ---- commands ----

function listPlaylists(Music) {
  return Music.userPlaylists().map((p) => ({
    id: p.id(),
    name: p.name(),
    count: p.tracks().length,
    // specialKind 'none' => normal user playlist; otherwise smart/folder/etc.
    kind: safe(() => p.specialKind()) || 'unknown',
    smart: safe(() => p.smart()) ?? false,
  }));
}

function showPlaylist(Music, args) {
  const p = findPlaylist(Music, args);
  return { id: p.id(), name: p.name(), tracks: p.tracks().map(trackInfo) };
}

function createPlaylist(Music, args) {
  if (!args.name) throw new Error('name required');
  const p = Music.make({ new: 'userPlaylist', withProperties: { name: args.name } });
  return { id: p.id(), name: p.name(), created: true };
}

function renamePlaylist(Music, args) {
  const p = findPlaylist(Music, args);
  p.name = args.newName;
  return { id: p.id(), name: p.name(), renamed: true };
}

function deletePlaylist(Music, args) {
  const p = findPlaylist(Music, args);
  const name = p.name();
  Music.delete(p);
  return { name, deleted: true };
}

function searchLibrary(Music, args) {
  if (!args.query) throw new Error('query required');
  // Music.search returns tracks within a playlist matching the term.
  const hits = Music.search(lib(Music), { for: args.query });
  const limit = args.limit || 50;
  return hits.slice(0, limit).map(trackInfo);
}

// Resolve track database ids to track objects. whose({databaseID}) does NOT
// match Apple Music cloud (sharedTrack) entries, and cloud-only tracks aren't in
// the library master at all — they only exist inside playlists. So scan with a
// JS filter: library master first, then user playlists for whatever's left.
function resolveTracks(Music, ids) {
  const want = new Set(ids.map(String));
  const found = new Map();

  const scan = (tracks) => {
    for (const t of tracks) {
      const id = String(t.databaseID());
      if (want.has(id) && !found.has(id)) {
        found.set(id, t);
        if (found.size === want.size) return true;
      }
    }
    return false;
  };

  if (!scan(lib(Music).tracks())) {
    for (const p of Music.userPlaylists()) {
      if (scan(p.tracks())) break;
    }
  }

  const missing = [...want].filter((id) => !found.has(id));
  if (missing.length) throw new Error('track id(s) not found anywhere: ' + missing.join(', '));
  return ids.map((id) => found.get(String(id)));
}

function addToPlaylist(Music, args) {
  const p = findPlaylist(Music, args);
  const tracks = resolveTracks(Music, args.trackIds || []);
  let added = 0;
  for (const t of tracks) {
    Music.duplicate(t, { to: p }); // copies the track reference into the target playlist
    added++;
  }
  return { playlist: p.name(), added };
}

function moveTracks(Music, args) {
  const from = findPlaylist(Music, { name: args.from });
  const to = findPlaylist(Music, { name: args.to });
  const ids = new Set((args.trackIds || []).map(String));

  // ids already in the target — skip these on add to avoid duplicating them there
  const inTarget = new Set(to.tracks().map((t) => String(t.databaseID())));

  // add to target only if not already present (resolveTracks handles cloud lookup)
  const tracks = resolveTracks(Music, args.trackIds || []);
  let added = 0, skipped = 0;
  for (const t of tracks) {
    if (inTarget.has(String(t.databaseID()))) { skipped++; continue; }
    Music.duplicate(t, { to });
    added++;
  }

  // remove the matching entries from the source playlist (whether added or skipped)
  let removed = 0;
  for (const t of from.tracks()) {
    if (ids.has(String(t.databaseID()))) { Music.delete(t); removed++; }
  }
  return { from: from.name(), to: to.name(), added, skipped, removed };
}

function removeFromPlaylist(Music, args) {
  const p = findPlaylist(Music, args);
  const ids = new Set((args.trackIds || []).map(String));
  let removed = 0;
  // iterate a snapshot; delete matching playlist tracks
  const tracks = p.tracks();
  for (const t of tracks) {
    if (ids.has(String(t.databaseID()))) {
      Music.delete(t);
      removed++;
    }
  }
  return { playlist: p.name(), removed };
}

// For each requested track id, report which playlists contain it.
// Each containing playlist is tagged smart=true/false so the caller can tell
// rule-derived membership (smart) from deliberate placement (manual).
// If trackIds is omitted, report on every track in args.inPlaylist.
function whereis(Music, args) {
  let want;
  const meta = new Map(); // id -> {artist,name}
  if (args.inPlaylist) {
    const src = findPlaylist(Music, { name: args.inPlaylist });
    want = new Set();
    for (const t of src.tracks()) {
      const id = String(t.databaseID());
      want.add(id);
      if (!meta.has(id)) meta.set(id, { artist: t.artist(), name: t.name() });
    }
  } else {
    want = new Set((args.trackIds || []).map(String));
  }

  const result = new Map();
  for (const id of want) result.set(id, { id: Number(id), playlists: [] });

  for (const p of Music.userPlaylists()) {
    const smart = safe(() => p.smart()) ?? false;
    const name = p.name();
    for (const t of p.tracks()) {
      const id = String(t.databaseID());
      if (want.has(id)) {
        result.get(id).playlists.push({ name, smart });
        if (!meta.has(id)) meta.set(id, { artist: t.artist(), name: t.name() });
      }
    }
  }

  return [...result.values()].map((r) => ({
    ...r,
    artist: meta.get(String(r.id))?.artist || '',
    title: meta.get(String(r.id))?.name || '',
  }));
}

function safe(fn) {
  try { return fn(); } catch (e) { return undefined; }
}
