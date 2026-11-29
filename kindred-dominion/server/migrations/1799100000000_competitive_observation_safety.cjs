const fs=require('node:fs'),crypto=require('node:crypto');
exports.up=pgm=>pgm.sql(`
ALTER TABLE kd.social_preference ADD COLUMN mute_friend_notices boolean NOT NULL DEFAULT false;
ALTER TABLE kd.social_preference ADD COLUMN mute_match_notices boolean NOT NULL DEFAULT false;
ALTER TABLE kd.network_notification DROP CONSTRAINT network_notification_kind_check;
ALTER TABLE kd.network_notification ADD CONSTRAINT network_notification_kind_check CHECK(kind IN('friend-request','friend-response','match-invitation','queue-match','lifecycle','spectator-invitation'));
CREATE TABLE kd.network_observer_consent (
 match_id uuid NOT NULL,participant_id uuid NOT NULL,allowed boolean NOT NULL DEFAULT false,
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(match_id,participant_id),FOREIGN KEY(match_id,participant_id) REFERENCES kd.match_participant(match_id,id)
);
CREATE TABLE kd.network_observer_grant (
 id uuid PRIMARY KEY,match_id uuid NOT NULL REFERENCES kd.network_match(match_id),player_id uuid NOT NULL REFERENCES kd.player(id),
 actor_id uuid NOT NULL REFERENCES kd.player(id),status text NOT NULL CHECK(status IN('active','revoked')),
 projection text NOT NULL DEFAULT 'public-only-v1' CHECK(projection='public-only-v1'),
 expires_at timestamptz NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),revoked_at timestamptz,
 CHECK(expires_at>created_at),CHECK((status='revoked')=(revoked_at IS NOT NULL))
);
CREATE UNIQUE INDEX network_observer_one_active ON kd.network_observer_grant(match_id,player_id) WHERE status='active';
CREATE INDEX network_observer_inbox ON kd.network_observer_grant(player_id,created_at,id);
CREATE TABLE kd.player_safety_report (
 id uuid PRIMARY KEY,reporter_id uuid NOT NULL REFERENCES kd.player(id),reported_id uuid NOT NULL REFERENCES kd.player(id),
 context text NOT NULL CHECK(context IN('profile','match')),match_id uuid REFERENCES kd.network_match(match_id),
 category text NOT NULL CHECK(category IN('harassment','cheating','privacy','inappropriate-profile','other')),
 explanation text NOT NULL CHECK(length(explanation) BETWEEN 5 AND 1000),evidence jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),CHECK(reporter_id<>reported_id),CHECK((context='match')=(match_id IS NOT NULL))
);
CREATE INDEX player_safety_queue ON kd.player_safety_report(created_at,id);
CREATE TABLE kd.player_safety_review (
 id uuid PRIMARY KEY,report_id uuid NOT NULL REFERENCES kd.player_safety_report(id),actor_id uuid NOT NULL REFERENCES kd.player(id),
 state text NOT NULL CHECK(state IN('investigating','resolved','dismissed')),note text NOT NULL CHECK(length(note) BETWEEN 5 AND 1000),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX player_safety_review_history ON kd.player_safety_review(report_id,created_at,id);
CREATE TABLE kd.player_safety_retention (
 id uuid PRIMARY KEY,report_id uuid NOT NULL REFERENCES kd.player_safety_report(id),actor_id uuid NOT NULL REFERENCES kd.player(id),
 hold boolean NOT NULL,policy_key text NOT NULL CHECK(length(policy_key) BETWEEN 1 AND 80),
 reason text NOT NULL CHECK(length(reason) BETWEEN 5 AND 1000),created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE kd.fixture_rating_policy (
 id uuid PRIMARY KEY,definition jsonb NOT NULL,checksum text NOT NULL UNIQUE CHECK(checksum~'^[a-f0-9]{64}$'),
 actor_id uuid NOT NULL REFERENCES kd.player(id),reason text NOT NULL CHECK(length(reason) BETWEEN 5 AND 1000),
 created_at timestamptz NOT NULL DEFAULT now(),CHECK(definition->>'classification'='isolated-development'),CHECK(definition->>'actualRatings'='false')
);
CREATE TABLE kd.fixture_rating_head (
 policy_id uuid NOT NULL REFERENCES kd.fixture_rating_policy(id),subject text NOT NULL,rating double precision NOT NULL,
 revision integer NOT NULL CHECK(revision>0),updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(policy_id,subject),
 CHECK(rating>'-Infinity'::float8 AND rating<'Infinity'::float8)
);
CREATE TABLE kd.fixture_rating_settlement (
 id uuid PRIMARY KEY,policy_id uuid NOT NULL REFERENCES kd.fixture_rating_policy(id),match_id uuid REFERENCES kd.network_match(match_id),
 kind text NOT NULL CHECK(kind IN('observation','correction')),corrects_id uuid REFERENCES kd.fixture_rating_settlement(id),
 result_checksum text CHECK(result_checksum~'^[a-f0-9]{64}$'),contract jsonb,actor_id uuid NOT NULL REFERENCES kd.player(id),
 reason text NOT NULL CHECK(length(reason) BETWEEN 5 AND 1000),created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((kind='observation')=(match_id IS NOT NULL AND result_checksum IS NOT NULL AND contract IS NOT NULL)),
 CHECK((kind='correction')=(corrects_id IS NOT NULL))
);
CREATE UNIQUE INDEX fixture_rating_result_once ON kd.fixture_rating_settlement(policy_id,match_id) WHERE kind='observation';
CREATE TABLE kd.fixture_rating_entry (
 settlement_id uuid NOT NULL REFERENCES kd.fixture_rating_settlement(id),subject text NOT NULL,
 before_value double precision NOT NULL,delta double precision NOT NULL,after_value double precision NOT NULL,
 revision integer NOT NULL CHECK(revision>0),PRIMARY KEY(settlement_id,subject),
 CHECK(before_value>'-Infinity'::float8 AND before_value<'Infinity'::float8 AND delta>'-Infinity'::float8 AND delta<'Infinity'::float8 AND after_value>'-Infinity'::float8 AND after_value<'Infinity'::float8)
);
${['player_safety_report','player_safety_review','player_safety_retention','fixture_rating_policy','fixture_rating_settlement','fixture_rating_entry'].map(table=>`CREATE TRIGGER ${table}_immutable BEFORE UPDATE OR DELETE ON kd.${table} FOR EACH ROW EXECUTE FUNCTION kd.protect_network_history();`).join('\n')}
INSERT INTO kd.migration_checksum(name,sha256) VALUES('1799100000000_competitive_observation_safety.cjs','${crypto.createHash('sha256').update(fs.readFileSync(__filename)).digest('hex')}');
`);
exports.down=()=>{throw Error('Safety evidence and fixture observations require additive recovery.');};
