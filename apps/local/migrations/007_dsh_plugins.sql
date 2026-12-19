BEGIN IMMEDIATE;
CREATE TABLE dsh_preferences (
  agent_id TEXT PRIMARY KEY REFERENCES agents,
  scan INTEGER NOT NULL DEFAULT 0 CHECK(scan IN (0,1)),
  token_digest TEXT UNIQUE
) STRICT;
CREATE TABLE dsh_local_paths (
  agent_id TEXT NOT NULL REFERENCES agents, path TEXT NOT NULL, path_key TEXT NOT NULL,
  PRIMARY KEY(agent_id,path_key)
) STRICT;
CREATE TABLE dsh_objects (
  digest TEXT PRIMARY KEY, data BLOB NOT NULL
) STRICT;
CREATE TABLE dsh_backups (
  id TEXT PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES agents,
  name TEXT NOT NULL, version TEXT NOT NULL, content TEXT NOT NULL,
  source TEXT NOT NULL, profile TEXT NOT NULL, kind TEXT NOT NULL,
  archive TEXT REFERENCES dsh_objects, snapshot TEXT REFERENCES dsh_objects,
  original_integrity TEXT, saved_at INTEGER NOT NULL, reference TEXT
) STRICT;
CREATE UNIQUE INDEX dsh_copy ON dsh_backups(agent_id,name,profile,content,kind,ifnull(archive,''),ifnull(reference,''));
CREATE INDEX dsh_history ON dsh_backups(agent_id,name,saved_at);
CREATE TRIGGER retire_dsh AFTER UPDATE OF active ON agents WHEN NEW.active=0
BEGIN
  DELETE FROM dsh_preferences WHERE agent_id=NEW.id;
  DELETE FROM dsh_local_paths WHERE agent_id=NEW.id;
END;
PRAGMA user_version=7;
COMMIT;
