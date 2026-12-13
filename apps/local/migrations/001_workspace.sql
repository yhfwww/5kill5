-- 5KILL5 local SQLite, independent of the legacy D1 migrations.
-- The application supplies stable IDs, canonical path keys and UTC epoch seconds.
PRAGMA foreign_keys = ON;
BEGIN IMMEDIATE;

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  root_path TEXT NOT NULL,
  root_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived','removed')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE TABLE agents (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('codex','dsh')),
  name TEXT NOT NULL,
  home_key TEXT NOT NULL,
  version TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  UNIQUE (kind,home_key)
) STRICT;

CREATE TABLE bindings (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects,
  agent_id TEXT NOT NULL REFERENCES agents,
  query_enabled INTEGER NOT NULL DEFAULT 0 CHECK (query_enabled IN (0,1)),
  report_enabled INTEGER NOT NULL DEFAULT 0 CHECK (report_enabled IN (0,1)),
  revoked_at INTEGER,
  UNIQUE (id,project_id)
) STRICT;
CREATE UNIQUE INDEX active_binding ON bindings(project_id,agent_id) WHERE revoked_at IS NULL;
CREATE TRIGGER binding_create_guard BEFORE INSERT ON bindings
WHEN NOT EXISTS (SELECT 1 FROM projects WHERE id=NEW.project_id AND status='active')
  OR NOT EXISTS (SELECT 1 FROM agents WHERE id=NEW.agent_id AND active=1)
BEGIN SELECT RAISE(ABORT, 'inactive project or agent'); END;

-- Revocation is terminal. A new association always gets a new identity.
CREATE TRIGGER binding_guard BEFORE UPDATE ON bindings
WHEN OLD.revoked_at IS NOT NULL OR NEW.id <> OLD.id
  OR NEW.project_id <> OLD.project_id OR NEW.agent_id <> OLD.agent_id
BEGIN SELECT RAISE(ABORT, 'binding is immutable or revoked'); END;
CREATE TRIGGER retire_project AFTER UPDATE OF status ON projects
WHEN NEW.status <> 'active'
BEGIN
  UPDATE bindings SET revoked_at=unixepoch() WHERE project_id=NEW.id AND revoked_at IS NULL;
END;
CREATE TRIGGER retire_agent AFTER UPDATE OF active ON agents
WHEN NEW.active=0
BEGIN
  UPDATE bindings SET revoked_at=unixepoch() WHERE agent_id=NEW.id AND revoked_at IS NULL;
END;
CREATE VIEW active_bindings AS
SELECT b.id, b.project_id, b.agent_id, a.kind, b.query_enabled, b.report_enabled
FROM bindings b JOIN agents a ON a.id=b.agent_id JOIN projects p ON p.id=b.project_id
WHERE b.revoked_at IS NULL AND a.active=1 AND p.status='active';

-- One physical source can have several explicitly granted consumers.
CREATE TABLE sources (
  id TEXT PRIMARY KEY,
  root_path TEXT NOT NULL,
  root_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('project','agent','shared','plugin'))
) STRICT;
CREATE TABLE source_grants (
  source_id TEXT NOT NULL REFERENCES sources,
  agent_id TEXT NOT NULL REFERENCES agents,
  writable INTEGER NOT NULL DEFAULT 0 CHECK (writable IN (0,1)),
  PRIMARY KEY (source_id,agent_id)
) STRICT;
CREATE TABLE binding_sources (
  binding_id TEXT NOT NULL REFERENCES bindings,
  source_id TEXT NOT NULL REFERENCES sources,
  PRIMARY KEY (binding_id,source_id)
) STRICT;
CREATE TABLE files (
  id TEXT PRIMARY KEY,
  path_key TEXT NOT NULL UNIQUE,
  display_path TEXT NOT NULL,
  digest TEXT CHECK (length(digest)=64 AND digest NOT GLOB '*[^0-9a-f]*'),
  size_bytes INTEGER CHECK (size_bytes>=0),
  availability TEXT NOT NULL CHECK (availability IN ('present','missing','offline','unknown')),
  checked_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
-- Global rules belong to an agent, even when there are no projects.
CREATE TABLE agent_rules (
  agent_id TEXT NOT NULL REFERENCES agents,
  file_id TEXT NOT NULL REFERENCES files,
  scope TEXT NOT NULL CHECK (scope IN ('global','shared')),
  ordinal INTEGER NOT NULL CHECK (ordinal>=0),
  PRIMARY KEY (agent_id,file_id),
  UNIQUE (agent_id,ordinal)
) STRICT;
CREATE TABLE rule_traces (
  binding_id TEXT NOT NULL REFERENCES bindings,
  cwd_key TEXT NOT NULL,
  ordinal INTEGER NOT NULL CHECK (ordinal>=0),
  file_id TEXT NOT NULL REFERENCES files,
  scope TEXT NOT NULL CHECK (scope IN ('project','nested')),
  result TEXT NOT NULL CHECK (result IN ('expected','verified','skipped','unknown')),
  reason TEXT NOT NULL,
  checked_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (binding_id,cwd_key,ordinal)
) STRICT;
CREATE INDEX rule_consumers ON rule_traces(file_id,binding_id);
CREATE TABLE rule_templates (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, body TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1
) STRICT;

CREATE TABLE plugins (
  id TEXT PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES agents,
  name TEXT NOT NULL, version TEXT, origin TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('enabled','disabled','unknown'))
) STRICT;
CREATE TABLE skill_instances (
  id TEXT PRIMARY KEY, root_key TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  description TEXT, declared_version TEXT, plugin_id TEXT REFERENCES plugins,
  bundle_digest TEXT NOT NULL CHECK (length(bundle_digest)=64 AND bundle_digest NOT GLOB '*[^0-9a-f]*')
) STRICT;
CREATE INDEX skill_names ON skill_instances(name,bundle_digest);
CREATE TABLE skill_sources (
  instance_id TEXT NOT NULL REFERENCES skill_instances, source_id TEXT NOT NULL REFERENCES sources,
  PRIMARY KEY (instance_id,source_id)
) STRICT;
-- Read models still require caller authentication and a binding filter.
CREATE VIEW query_skills AS
SELECT DISTINCT b.id AS binding_id, i.id AS instance_id, i.name,
       i.declared_version, i.bundle_digest
FROM active_bindings b
JOIN binding_sources bs ON bs.binding_id=b.id
JOIN source_grants g ON g.agent_id=b.agent_id AND g.source_id=bs.source_id
JOIN skill_sources ss ON ss.source_id=bs.source_id
JOIN skill_instances i ON i.id=ss.instance_id
WHERE b.query_enabled=1;
-- Recommendations survive missing packages and upgrades. They never grant access.
CREATE TABLE skill_recommendations (
  binding_id TEXT NOT NULL REFERENCES bindings,
  skill_name TEXT NOT NULL CHECK (length(skill_name)>0 AND skill_name=trim(skill_name)),
  PRIMARY KEY (binding_id,skill_name)
) STRICT;
CREATE VIEW query_recommendations AS
SELECT r.binding_id, r.skill_name, count(q.instance_id) AS candidate_count
FROM skill_recommendations r
JOIN active_bindings b ON b.id=r.binding_id AND b.query_enabled=1
LEFT JOIN query_skills q ON q.binding_id=r.binding_id AND q.name=r.skill_name
GROUP BY r.binding_id,r.skill_name;
CREATE TABLE bundle_entries (
  instance_id TEXT NOT NULL REFERENCES skill_instances,
  relative_key TEXT NOT NULL, file_id TEXT NOT NULL REFERENCES files,
  PRIMARY KEY (instance_id,relative_key)
) STRICT;
CREATE TABLE skill_packs (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
CREATE TABLE pack_members (
  pack_id TEXT NOT NULL REFERENCES skill_packs, instance_id TEXT NOT NULL REFERENCES skill_instances,
  expected_digest TEXT NOT NULL CHECK (length(expected_digest)=64),
  PRIMARY KEY (pack_id,instance_id)
) STRICT;

-- Task keys identify a submission workflow only. No chat/session identifiers.
CREATE TABLE reports (
  id TEXT PRIMARY KEY, binding_id TEXT NOT NULL, project_id TEXT NOT NULL,
  task_key TEXT NOT NULL, report_key TEXT NOT NULL, payload_digest TEXT NOT NULL CHECK (length(payload_digest)=64),
  title TEXT NOT NULL, received_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (binding_id,project_id) REFERENCES bindings(id,project_id),
  UNIQUE (binding_id,task_key,report_key), UNIQUE (id,project_id)
) STRICT;
CREATE TRIGGER report_guard BEFORE INSERT ON reports
WHEN NOT EXISTS (SELECT 1 FROM active_bindings WHERE id=NEW.binding_id
                 AND project_id=NEW.project_id AND report_enabled=1)
BEGIN SELECT RAISE(ABORT, 'report not authorized'); END;

CREATE TABLE revisions (
  id TEXT PRIMARY KEY, file_id TEXT NOT NULL REFERENCES files,
  digest TEXT NOT NULL CHECK (length(digest)=64 AND digest NOT GLOB '*[^0-9a-f]*'),
  size_bytes INTEGER NOT NULL CHECK (size_bytes>=0),
  UNIQUE (file_id,digest)
) STRICT;
CREATE TABLE suggestions (
  project_id TEXT NOT NULL REFERENCES projects, revision_id TEXT NOT NULL REFERENCES revisions,
  decision TEXT NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending','deferred','ignored','accepted')),
  decided_at INTEGER,
  CHECK ((decision='pending')=(decided_at IS NULL)),
  PRIMARY KEY (project_id,revision_id)
) STRICT;
CREATE INDEX review_queue ON suggestions(project_id,decision,revision_id);
CREATE TABLE report_items (
  report_id TEXT NOT NULL, project_id TEXT NOT NULL, revision_id TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('deliverable','intermediate','temporary')),
  reason TEXT NOT NULL,
  FOREIGN KEY (report_id,project_id) REFERENCES reports(id,project_id),
  FOREIGN KEY (project_id,revision_id) REFERENCES suggestions(project_id,revision_id),
  PRIMARY KEY (report_id,revision_id)
) STRICT;
CREATE TABLE project_artifacts (
  project_id TEXT NOT NULL REFERENCES projects, revision_id TEXT NOT NULL REFERENCES revisions,
  title TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'current' CHECK (state IN ('current','superseded','archived')),
  replaced_by TEXT, accepted_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (project_id,revision_id),
  FOREIGN KEY (project_id,replaced_by) REFERENCES project_artifacts(project_id,revision_id),
  CHECK (replaced_by IS NULL OR (state<>'current' AND replaced_by<>revision_id))
) STRICT;
CREATE INDEX artifact_list ON project_artifacts(project_id,state,accepted_at DESC);
CREATE TABLE artifact_snapshots (
  revision_id TEXT PRIMARY KEY REFERENCES revisions, storage_key TEXT NOT NULL UNIQUE,
  verified_at INTEGER NOT NULL
) STRICT;

CREATE TABLE changes (
  id TEXT PRIMARY KEY, operation TEXT NOT NULL, state TEXT NOT NULL
    CHECK (state IN ('planned','applying','applied','reverted','failed','recovery_required','cancelled')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()), confirmed_at INTEGER,
  CHECK (state NOT IN ('applying','applied','reverted','recovery_required') OR confirmed_at IS NOT NULL)
) STRICT;
CREATE TABLE change_items (
  change_id TEXT NOT NULL REFERENCES changes, target_key TEXT NOT NULL,
  before_digest TEXT, after_digest TEXT, backup_key TEXT,
  state TEXT NOT NULL CHECK (state IN ('prepared','written','verified','restored','failed')),
  CHECK (before_digest IS NOT NULL OR after_digest IS NOT NULL),
  PRIMARY KEY (change_id,target_key)
) STRICT;
CREATE TABLE recycle_entries (
  change_id TEXT NOT NULL, target_key TEXT NOT NULL, backup_key TEXT NOT NULL UNIQUE,
  deleted_at INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at INTEGER GENERATED ALWAYS AS (deleted_at+30*86400) STORED,
  state TEXT NOT NULL DEFAULT 'retained' CHECK (state IN ('retained','restored','purged')),
  PRIMARY KEY (change_id,target_key),
  FOREIGN KEY (change_id,target_key) REFERENCES change_items(change_id,target_key)
) STRICT;
PRAGMA user_version = 1;
COMMIT;
