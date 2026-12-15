BEGIN IMMEDIATE;
-- CLI grants remain unchanged. One distinct, revocable MCP grant per active binding.
CREATE TABLE mcp_grants (
  binding_id TEXT PRIMARY KEY REFERENCES bindings,
  digest TEXT NOT NULL UNIQUE CHECK(length(digest)=64),
  can_read INTEGER NOT NULL CHECK(can_read IN (0,1)),
  can_report INTEGER NOT NULL CHECK(can_report IN (0,1)),
  CHECK(can_read OR can_report)
) STRICT;
CREATE TRIGGER revoke_mcp AFTER UPDATE OF revoked_at ON bindings
WHEN NEW.revoked_at IS NOT NULL
BEGIN DELETE FROM mcp_grants WHERE binding_id=NEW.id; END;

-- Existing reports are CLI submissions. Keep the database guard channel-specific.
ALTER TABLE reports ADD COLUMN channel TEXT NOT NULL DEFAULT 'cli' CHECK(channel IN ('cli','mcp'));
DROP TRIGGER report_guard;
CREATE TRIGGER report_guard BEFORE INSERT ON reports
WHEN NOT EXISTS (
  SELECT 1 FROM active_bindings b LEFT JOIN mcp_grants g ON g.binding_id=b.id
  WHERE b.id=NEW.binding_id AND b.project_id=NEW.project_id AND
    ((NEW.channel='cli' AND b.report_enabled=1) OR (NEW.channel='mcp' AND g.can_report=1))
)
BEGIN SELECT RAISE(ABORT, 'report not authorized'); END;

-- Labels only. No URLs, commands, server configs or third-party tokens.
CREATE TABLE mcp_recommendations (
  binding_id TEXT NOT NULL REFERENCES bindings,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 64),
  status TEXT NOT NULL CHECK(status IN ('unknown','configured','missing')),
  PRIMARY KEY (binding_id,name)
) STRICT;

PRAGMA user_version=6;
COMMIT;
