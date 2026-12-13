BEGIN IMMEDIATE;
ALTER TABLE agents ADD COLUMN skill_dirs TEXT NOT NULL DEFAULT '[]';
-- Unlike live skill_instances these versions are independent of all source directories.
CREATE TABLE saved_skills (
  id TEXT PRIMARY KEY CHECK(length(id)=64),
  name TEXT NOT NULL, version TEXT, description TEXT NOT NULL,
  layout TEXT NOT NULL CHECK(layout IN ('bundle','flat')),
  origin TEXT NOT NULL, created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  bytes INTEGER NOT NULL, file_count INTEGER NOT NULL
) STRICT;
CREATE TABLE saved_files (
  skill_id TEXT NOT NULL REFERENCES saved_skills ON DELETE CASCADE,
  entry TEXT NOT NULL, contents BLOB, PRIMARY KEY(skill_id,entry)
) STRICT;
CREATE TABLE saved_groups (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE TABLE saved_members (
  group_id TEXT NOT NULL REFERENCES saved_groups ON DELETE CASCADE,
  skill_id TEXT NOT NULL REFERENCES saved_skills, ordinal INTEGER NOT NULL,
  PRIMARY KEY(group_id,skill_id), UNIQUE(group_id,ordinal)
) STRICT;
PRAGMA user_version=3;
COMMIT;
