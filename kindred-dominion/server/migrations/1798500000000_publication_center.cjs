exports.up=pgm=>pgm.sql(`
CREATE TABLE kd.content_release (
 id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES kd.player(id),
 title text NOT NULL, payload jsonb NOT NULL, digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
 environment text NOT NULL CHECK(environment IN ('dev','integration','test')),
 target_database text NOT NULL, base_content text NOT NULL REFERENCES kd.content_version(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE kd.content_release_lab (
 id uuid PRIMARY KEY, draft_id uuid NOT NULL REFERENCES kd.content_publication_draft(id),
 actor_id uuid NOT NULL REFERENCES kd.player(id), scenario_id text NOT NULL,
 draft_digest text NOT NULL, scenario_digest text NOT NULL, scenario jsonb NOT NULL,
 report jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE kd.content_release_approval (
 id uuid PRIMARY KEY, release_id uuid NOT NULL REFERENCES kd.content_release(id),
 actor_id uuid NOT NULL REFERENCES kd.player(id), request_id uuid NOT NULL,
 digest text NOT NULL, reason text NOT NULL,
 content_approval uuid REFERENCES kd.content_approval(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(release_id,request_id), UNIQUE(id,release_id)
);
CREATE TABLE kd.content_release_state (
 release_id uuid PRIMARY KEY REFERENCES kd.content_release(id),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approved','scheduled','published','cancelled','failed')),
 approval_id uuid, run_at timestamptz, result jsonb, failure_code text, failure_message text,
 updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(approval_id,release_id) REFERENCES kd.content_release_approval(id,release_id),
 CHECK(status NOT IN ('approved','scheduled','published') OR approval_id IS NOT NULL),
 CHECK(status<>'scheduled' OR run_at IS NOT NULL),
 CHECK(status<>'published' OR result IS NOT NULL)
);
CREATE INDEX content_release_due ON kd.content_release_state(run_at,release_id) WHERE status='scheduled';
CREATE TABLE kd.content_release_event (
 id bigserial PRIMARY KEY, release_id uuid NOT NULL REFERENCES kd.content_release(id),
 actor_id uuid REFERENCES kd.player(id), operation text NOT NULL, details jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER immutable_content_release BEFORE UPDATE OR DELETE ON kd.content_release FOR EACH ROW EXECUTE FUNCTION kd.reject_immutable_write();
CREATE TRIGGER immutable_content_release_lab BEFORE UPDATE OR DELETE ON kd.content_release_lab FOR EACH ROW EXECUTE FUNCTION kd.reject_immutable_write();
CREATE TRIGGER immutable_release_approval BEFORE UPDATE OR DELETE ON kd.content_release_approval FOR EACH ROW EXECUTE FUNCTION kd.reject_immutable_write();
CREATE TRIGGER immutable_release_event BEFORE UPDATE OR DELETE ON kd.content_release_event FOR EACH ROW EXECUTE FUNCTION kd.reject_immutable_write();
`);
exports.down=()=>{throw Error('Forward recovery only; preserve release approvals, schedules and publication history.');};
