exports.up=pgm=>pgm.sql(`
CREATE TABLE kd.asset_revision (
 id text NOT NULL, revision text NOT NULL, manifest jsonb NOT NULL,
 origin text NOT NULL CHECK(origin IN ('repository','runtime')),
 production bytea, source bytea,
 PRIMARY KEY(id,revision),
 CHECK(id ~ '^[a-z][a-z0-9-]{0,79}$' AND revision ~ '^[a-f0-9]{16}$'),
 CHECK((manifest->>'id'=id AND manifest->>'revision'=revision AND substring(manifest->>'sha256',1,16)=revision) IS TRUE),
 CHECK((manifest->>'approval' IN ('testing','production')) IS TRUE),
 CHECK(origin<>'runtime' OR ((manifest->>'sha256'=encode(sha256(production),'hex') AND (manifest->>'bytes')::bigint=octet_length(production) AND manifest->'source'->>'sha256'=encode(sha256(source),'hex') AND (manifest->'source'->>'bytes')::bigint=octet_length(source) AND octet_length(production)<=4194304 AND octet_length(source)<=31457280) IS TRUE)),
 CHECK((origin='repository' AND production IS NULL AND source IS NULL) OR (origin='runtime' AND production IS NOT NULL AND source IS NOT NULL))
);
CREATE UNIQUE INDEX asset_revision_path ON kd.asset_revision((manifest->>'path'));
CREATE TABLE kd.content_publication_draft (
 id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES kd.player(id),
 payload jsonb NOT NULL, payload_digest text NOT NULL, artwork bytea NOT NULL, artwork_digest text NOT NULL,
 base_version text NOT NULL REFERENCES kd.content_version(id), source_environment text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE kd.content_approval (
 id uuid PRIMARY KEY, draft_id uuid NOT NULL REFERENCES kd.content_publication_draft(id),
 actor_id uuid NOT NULL REFERENCES kd.player(id), digest text NOT NULL,
 base_version text NOT NULL REFERENCES kd.content_version(id), reason text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE kd.content_publication (
 version_id text PRIMARY KEY REFERENCES kd.content_version(id),
 draft_id uuid UNIQUE NOT NULL REFERENCES kd.content_publication_draft(id),
 approval_id uuid UNIQUE NOT NULL REFERENCES kd.content_approval(id),
 digest text NOT NULL, environment text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER immutable_asset_revision BEFORE UPDATE OR DELETE ON kd.asset_revision FOR EACH ROW EXECUTE FUNCTION kd.reject_immutable_write();
CREATE TRIGGER immutable_content_draft BEFORE UPDATE OR DELETE ON kd.content_publication_draft FOR EACH ROW EXECUTE FUNCTION kd.reject_immutable_write();
CREATE TRIGGER immutable_content_approval BEFORE UPDATE OR DELETE ON kd.content_approval FOR EACH ROW EXECUTE FUNCTION kd.reject_immutable_write();
CREATE TRIGGER immutable_content_publication BEFORE UPDATE OR DELETE ON kd.content_publication FOR EACH ROW EXECUTE FUNCTION kd.reject_immutable_write();
`);
exports.down=()=>{throw Error('Forward recovery only; preserve runtime content and source masters.');};
