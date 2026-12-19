-- Same transaction / FK checks as 004. No existing CLI or MCP grant is inherited.
CREATE TABLE dsh_connectors (
  agent_id TEXT PRIMARY KEY REFERENCES agents,
  public_key TEXT NOT NULL UNIQUE,
  skill_digest TEXT NOT NULL,
  config_digest TEXT NOT NULL,
  port INTEGER NOT NULL
) STRICT;
CREATE TABLE connector_grants (
  binding_id TEXT PRIMARY KEY REFERENCES bindings,
  revision TEXT NOT NULL,
  can_read INTEGER NOT NULL CHECK(can_read IN (0,1)),
  can_report INTEGER NOT NULL CHECK(can_report IN (0,1)),
  verified_at INTEGER,
  CHECK(can_read OR can_report)
) STRICT;
CREATE TRIGGER revoke_connector AFTER UPDATE OF revoked_at ON bindings
WHEN NEW.revoked_at IS NOT NULL
BEGIN DELETE FROM connector_grants WHERE binding_id=NEW.id; END;
CREATE TRIGGER reset_connector AFTER DELETE ON dsh_connectors
BEGIN
  DELETE FROM connector_grants WHERE binding_id IN (SELECT id FROM bindings WHERE agent_id=OLD.agent_id);
END;

CREATE TABLE reports_next (
  id TEXT PRIMARY KEY, binding_id TEXT NOT NULL, project_id TEXT NOT NULL,
  task_key TEXT NOT NULL, report_key TEXT NOT NULL, payload_digest TEXT NOT NULL CHECK(length(payload_digest)=64),
  title TEXT NOT NULL, received_at INTEGER NOT NULL DEFAULT (unixepoch()),
  channel TEXT NOT NULL DEFAULT 'cli' CHECK(channel IN ('cli','mcp','connector')),
  FOREIGN KEY (binding_id,project_id) REFERENCES bindings(id,project_id),
  UNIQUE (binding_id,task_key,report_key), UNIQUE (id,project_id)
) STRICT;
INSERT INTO reports_next(rowid,id,binding_id,project_id,task_key,report_key,payload_digest,title,received_at,channel)
  SELECT rowid,id,binding_id,project_id,task_key,report_key,payload_digest,title,received_at,channel FROM reports;
DROP TABLE reports;
ALTER TABLE reports_next RENAME TO reports;
CREATE TRIGGER report_guard BEFORE INSERT ON reports
WHEN NOT EXISTS (
  SELECT 1 FROM active_bindings b LEFT JOIN mcp_grants m ON m.binding_id=b.id
    LEFT JOIN connector_grants c ON c.binding_id=b.id
  WHERE b.id=NEW.binding_id AND b.project_id=NEW.project_id AND
    ((NEW.channel='cli' AND b.report_enabled=1) OR (NEW.channel='mcp' AND m.can_report=1)
      OR (NEW.channel='connector' AND c.can_report=1 AND b.kind='dsh'))
)
BEGIN SELECT RAISE(ABORT, 'report not authorized'); END;
PRAGMA user_version=8;
