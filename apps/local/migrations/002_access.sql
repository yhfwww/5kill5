BEGIN IMMEDIATE;
ALTER TABLE agents ADD COLUMN shared_path TEXT;
CREATE TABLE binding_keys (
  binding_id TEXT PRIMARY KEY REFERENCES bindings,
  digest TEXT NOT NULL UNIQUE CHECK(length(digest)=64)
) STRICT;
CREATE TRIGGER revoke_key AFTER UPDATE OF revoked_at ON bindings
WHEN NEW.revoked_at IS NOT NULL
BEGIN DELETE FROM binding_keys WHERE binding_id=NEW.id; END;
PRAGMA user_version=2;
COMMIT;
