BEGIN IMMEDIATE;
CREATE TABLE hub_settings(id INTEGER PRIMARY KEY CHECK(id=1), root TEXT NOT NULL) STRICT;
CREATE TABLE hub_sources(id TEXT PRIMARY KEY, root TEXT NOT NULL, root_key TEXT NOT NULL UNIQUE) STRICT;
CREATE TABLE hub_packs(
  slot TEXT PRIMARY KEY COLLATE NOCASE, name TEXT NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('follow','pin')),
  saved_id TEXT NOT NULL REFERENCES saved_skills, digest TEXT NOT NULL
) STRICT;
CREATE TABLE hub_refs(
  entry_key TEXT PRIMARY KEY, entry TEXT NOT NULL, target TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode IN ('follow','pin','external','grant')),
  slot TEXT REFERENCES hub_packs, context TEXT NOT NULL
) STRICT;
PRAGMA user_version=5;
COMMIT;
