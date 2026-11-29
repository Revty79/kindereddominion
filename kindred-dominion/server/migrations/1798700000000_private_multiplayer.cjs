const fs=require('node:fs'),crypto=require('node:crypto');
exports.up=pgm=>pgm.sql(`
ALTER TABLE kd.match DROP CONSTRAINT match_opponent_type_check;
ALTER TABLE kd.match ADD CONSTRAINT match_opponent_type_check CHECK(opponent_type IN('computer','participants'));
ALTER TABLE kd.match ADD CONSTRAINT private_network_matches CHECK(opponent_type='computer' OR testing_access);
CREATE TABLE kd.match_lobby (
 id uuid PRIMARY KEY, host_id uuid NOT NULL REFERENCES kd.player(id),
 schema_version integer NOT NULL CHECK(schema_version=1),
 version_id text NOT NULL REFERENCES kd.content_version(id), ruleset_id text NOT NULL,
 ruleset_revision integer NOT NULL CHECK(ruleset_revision>0),
 capacity integer NOT NULL CHECK(capacity>=2), configuration jsonb NOT NULL,
 status text NOT NULL CHECK(status IN('open','started','cancelled')),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0), match_id uuid UNIQUE REFERENCES kd.match(id),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK((status='started')=(match_id IS NOT NULL))
);
CREATE TABLE kd.match_team (
 lobby_id uuid NOT NULL REFERENCES kd.match_lobby(id), id uuid NOT NULL,
 label text NOT NULL, PRIMARY KEY(lobby_id,id)
);
CREATE TABLE kd.match_participant (
 id uuid PRIMARY KEY, lobby_id uuid NOT NULL REFERENCES kd.match_lobby(id),
 match_id uuid REFERENCES kd.match(id), seat integer NOT NULL CHECK(seat>=0),
 registration_order integer NOT NULL CHECK(registration_order>=0),
 controller text NOT NULL CHECK(controller IN('human','computer')),
 player_id uuid REFERENCES kd.player(id), ai_profile jsonb,
 team_id uuid, deck_id uuid REFERENCES kd.deck(id), ready boolean NOT NULL DEFAULT false,
 ready_snapshot jsonb, accepted_snapshot jsonb, presentation jsonb,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(lobby_id,seat), UNIQUE(lobby_id,registration_order), UNIQUE(lobby_id,player_id),
 UNIQUE(match_id,seat), UNIQUE(match_id,player_id), UNIQUE(match_id,id),
 FOREIGN KEY(lobby_id,team_id) REFERENCES kd.match_team(lobby_id,id),
 CHECK((controller='human' AND player_id IS NOT NULL AND ai_profile IS NULL) OR
       (controller='computer' AND player_id IS NULL AND ai_profile IS NOT NULL)),
 CHECK(NOT ready OR (deck_id IS NOT NULL AND ready_snapshot IS NOT NULL)),
 CHECK(match_id IS NULL OR accepted_snapshot IS NOT NULL)
);
CREATE INDEX match_participant_account ON kd.match_participant(player_id,created_at);
CREATE FUNCTION kd.protect_accepted_participant() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.match_id IS NOT NULL THEN RAISE EXCEPTION 'Accepted participant and deck snapshots are immutable'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER accepted_participant_immutable BEFORE UPDATE OR DELETE ON kd.match_participant
 FOR EACH ROW EXECUTE FUNCTION kd.protect_accepted_participant();
CREATE TABLE kd.match_invitation (
 id uuid PRIMARY KEY, lobby_id uuid NOT NULL REFERENCES kd.match_lobby(id),
 sender_id uuid NOT NULL REFERENCES kd.player(id), recipient_id uuid NOT NULL REFERENCES kd.player(id),
 status text NOT NULL CHECK(status IN('pending','accepted','declined','cancelled','expired')),
 expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), responded_at timestamptz,
 CHECK(sender_id<>recipient_id)
);
CREATE UNIQUE INDEX match_invitation_pending ON kd.match_invitation(lobby_id,recipient_id) WHERE status='pending';
CREATE INDEX match_invitation_recipient ON kd.match_invitation(recipient_id,status,created_at);
CREATE TABLE kd.network_operation (
 actor_id uuid NOT NULL REFERENCES kd.player(id), request_id text NOT NULL,
 operation text NOT NULL, fingerprint text NOT NULL, result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(actor_id,request_id)
);
CREATE TABLE kd.network_match (
 match_id uuid PRIMARY KEY REFERENCES kd.match(id), lobby_id uuid NOT NULL UNIQUE REFERENCES kd.match_lobby(id),
 protocol_version integer NOT NULL CHECK(protocol_version=1), engine_family text NOT NULL,
 ruleset_ref jsonb NOT NULL, initialization jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE kd.network_result (
 match_id uuid PRIMARY KEY REFERENCES kd.network_match(match_id), schema_version integer NOT NULL CHECK(schema_version=1),
 result jsonb NOT NULL, fingerprint text NOT NULL, eligibility text NOT NULL CHECK(eligibility='private-testing'),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE kd.network_public_appearance (
 match_id uuid NOT NULL REFERENCES kd.network_match(match_id), participant_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN('card_back','alternate_art','treatment')),
 cosmetic_id text NOT NULL, card_id text NOT NULL DEFAULT '',
 asset_id text, asset_revision text, first_revision integer NOT NULL CHECK(first_revision>=0),
 PRIMARY KEY(match_id,participant_id,kind,cosmetic_id,card_id),
 FOREIGN KEY(match_id,participant_id) REFERENCES kd.match_participant(match_id,id),
 CHECK((kind='treatment' AND asset_id IS NULL AND asset_revision IS NULL) OR
       (kind<>'treatment' AND asset_id IS NOT NULL AND asset_revision IS NOT NULL))
);
CREATE INDEX network_public_appearance_asset ON kd.network_public_appearance(asset_id,asset_revision,match_id);
CREATE FUNCTION kd.protect_network_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Network initialization, results and idempotency receipts are immutable'; END; $$;
CREATE TRIGGER network_initialization_immutable BEFORE UPDATE OR DELETE ON kd.network_match
 FOR EACH ROW EXECUTE FUNCTION kd.protect_network_history();
CREATE TRIGGER network_result_immutable BEFORE UPDATE OR DELETE ON kd.network_result
 FOR EACH ROW EXECUTE FUNCTION kd.protect_network_history();
CREATE TRIGGER network_receipt_immutable BEFORE UPDATE OR DELETE ON kd.network_operation
 FOR EACH ROW EXECUTE FUNCTION kd.protect_network_history();
CREATE TRIGGER network_public_appearance_immutable BEFORE UPDATE OR DELETE ON kd.network_public_appearance
 FOR EACH ROW EXECUTE FUNCTION kd.protect_network_history();
ALTER TABLE kd.match_request ADD COLUMN participant_id uuid REFERENCES kd.match_participant(id);
ALTER TABLE kd.match_request ADD COLUMN expected_revision integer CHECK(expected_revision>=0);
ALTER TABLE kd.match_request ADD COLUMN protocol_version integer CHECK(protocol_version=1);
ALTER TABLE kd.match_action ADD COLUMN participant_id uuid REFERENCES kd.match_participant(id);
INSERT INTO kd.migration_checksum(name,sha256) VALUES('1798700000000_private_multiplayer.cjs','${crypto.createHash('sha256').update(fs.readFileSync(__filename)).digest('hex')}');
`);
exports.down=()=>{throw Error('Network rosters, immutable deck snapshots and command history require additive recovery.');};
