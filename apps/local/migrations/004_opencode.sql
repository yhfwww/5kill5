-- The migration runner disables foreign keys only during this table rebuild,
-- checks all references before commit and restores the connection settings.
CREATE TABLE agents_next (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('codex','dsh','opencode')),
  name TEXT NOT NULL,
  home_key TEXT NOT NULL,
  version TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  shared_path TEXT,
  skill_dirs TEXT NOT NULL DEFAULT '[]',
  claude_path TEXT,
  UNIQUE (kind,home_key)
) STRICT;
INSERT INTO agents_next(rowid,id,kind,name,home_key,version,active,shared_path,skill_dirs)
  SELECT rowid,id,kind,name,home_key,version,active,shared_path,skill_dirs FROM agents;
DROP TABLE agents;
ALTER TABLE agents_next RENAME TO agents;
CREATE TRIGGER retire_agent AFTER UPDATE OF active ON agents
WHEN NEW.active=0
BEGIN
  UPDATE bindings SET revoked_at=unixepoch() WHERE agent_id=NEW.id AND revoked_at IS NULL;
END;
PRAGMA user_version=4;
