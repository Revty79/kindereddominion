const fs=require('node:fs'),crypto=require('node:crypto');
exports.up=pgm=>pgm.sql(`
CREATE TABLE kd.social_preference (
 player_id uuid PRIMARY KEY REFERENCES kd.player(id),
 visibility text NOT NULL CHECK(visibility IN('known-username','friends','private')),
 friend_requests boolean NOT NULL,
 direct_invites text NOT NULL CHECK(direct_invites IN('everyone','friends','none')),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE kd.friend_request (
 id uuid PRIMARY KEY,sender_id uuid NOT NULL REFERENCES kd.player(id),recipient_id uuid NOT NULL REFERENCES kd.player(id),
 status text NOT NULL CHECK(status IN('pending','accepted','declined','cancelled','blocked')),
 created_at timestamptz NOT NULL DEFAULT now(),responded_at timestamptz,CHECK(sender_id<>recipient_id)
);
CREATE UNIQUE INDEX friend_request_pending_pair ON kd.friend_request(least(sender_id,recipient_id),greatest(sender_id,recipient_id)) WHERE status='pending';
CREATE INDEX friend_request_inbox ON kd.friend_request(recipient_id,status,created_at);
CREATE TABLE kd.friendship (
 player_low uuid NOT NULL REFERENCES kd.player(id),player_high uuid NOT NULL REFERENCES kd.player(id),
 request_id uuid NOT NULL UNIQUE REFERENCES kd.friend_request(id),created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(player_low,player_high),CHECK(player_low<player_high)
);
CREATE TABLE kd.network_notification (
 id uuid PRIMARY KEY,player_id uuid NOT NULL REFERENCES kd.player(id),event_key text NOT NULL,
 kind text NOT NULL CHECK(kind IN('friend-request','friend-response','match-invitation','queue-match','lifecycle')),
 title text NOT NULL,body text NOT NULL,friend_request_id uuid REFERENCES kd.friend_request(id),
 lobby_id uuid REFERENCES kd.match_lobby(id),match_id uuid REFERENCES kd.match(id),
 created_at timestamptz NOT NULL DEFAULT now(),read_at timestamptz,UNIQUE(player_id,event_key)
);
CREATE INDEX network_notification_inbox ON kd.network_notification(player_id,created_at,id);
CREATE TABLE kd.network_queue (
 id uuid PRIMARY KEY,player_id uuid NOT NULL REFERENCES kd.player(id),
 status text NOT NULL CHECK(status IN('searching','matched','cancelled','expired','invalidated')),
 ruleset_ref jsonb NOT NULL,deck_id uuid NOT NULL REFERENCES kd.deck(id),deck_revision integer NOT NULL CHECK(deck_revision>0),
 configuration jsonb NOT NULL,policy jsonb NOT NULL,bucket text NOT NULL,region text NOT NULL,
 expires_at timestamptz NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),last_checked_at timestamptz,failure_reason text,
 lobby_id uuid REFERENCES kd.match_lobby(id),match_id uuid REFERENCES kd.match(id),
 CHECK((status='matched')=(match_id IS NOT NULL)),CHECK((match_id IS NULL)=(lobby_id IS NULL))
);
CREATE UNIQUE INDEX network_queue_one_search ON kd.network_queue(player_id) WHERE status='searching';
CREATE INDEX network_queue_candidates ON kd.network_queue(bucket,created_at,id) WHERE status='searching';
CREATE TABLE kd.network_lifecycle (
 match_id uuid PRIMARY KEY REFERENCES kd.network_match(match_id),policy jsonb NOT NULL,
 status text NOT NULL CHECK(status IN('active','finished')),turn_revision integer NOT NULL CHECK(turn_revision>=0),
 turn_deadline timestamptz,opening_deadline timestamptz NOT NULL,abandon_deadline timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),completed_at timestamptz,result jsonb,
 CHECK((status='finished')=(result IS NOT NULL)),CHECK((status='finished')=(completed_at IS NOT NULL))
);
CREATE INDEX network_lifecycle_due ON kd.network_lifecycle(status,turn_deadline);
CREATE TABLE kd.network_presence (
 match_id uuid NOT NULL,participant_id uuid NOT NULL,last_seen_at timestamptz NOT NULL,reconnect_deadline timestamptz NOT NULL,
 PRIMARY KEY(match_id,participant_id),FOREIGN KEY(match_id,participant_id) REFERENCES kd.match_participant(match_id,id)
);
CREATE TABLE kd.network_event (
 id uuid PRIMARY KEY,match_id uuid NOT NULL REFERENCES kd.network_match(match_id),revision integer NOT NULL CHECK(revision>=0),
 event_key text NOT NULL,type text NOT NULL,actor jsonb NOT NULL,public jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(match_id,event_key)
);
CREATE INDEX network_event_replay ON kd.network_event(match_id,revision,created_at,id);
CREATE TABLE kd.network_policy_clock (
 singleton boolean PRIMARY KEY CHECK(singleton),last_tick timestamptz NOT NULL,
 paused_milliseconds bigint NOT NULL DEFAULT 0 CHECK(paused_milliseconds>=0),sweep_after uuid
);
CREATE TABLE kd.network_clock_pause (
 id uuid PRIMARY KEY,from_timestamp timestamptz NOT NULL,to_timestamp timestamptz NOT NULL,
 milliseconds bigint NOT NULL CHECK(milliseconds>0),created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(to_timestamp>from_timestamp),UNIQUE(from_timestamp,to_timestamp)
);
CREATE FUNCTION kd.protect_lifecycle_policy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' OR NEW.policy IS DISTINCT FROM OLD.policy OR OLD.status='finished' THEN
  RAISE EXCEPTION 'Captured private lifecycle policy and completed results are immutable';
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER lifecycle_policy_immutable BEFORE UPDATE OR DELETE ON kd.network_lifecycle FOR EACH ROW EXECUTE FUNCTION kd.protect_lifecycle_policy();
CREATE TRIGGER network_event_immutable BEFORE UPDATE OR DELETE ON kd.network_event FOR EACH ROW EXECUTE FUNCTION kd.protect_network_history();
CREATE TRIGGER network_clock_pause_immutable BEFORE UPDATE OR DELETE ON kd.network_clock_pause FOR EACH ROW EXECUTE FUNCTION kd.protect_network_history();
INSERT INTO kd.migration_checksum(name,sha256) VALUES('1798800000000_social_match_lifecycle.cjs','${crypto.createHash('sha256').update(fs.readFileSync(__filename)).digest('hex')}');
`);
exports.down=()=>{throw Error('Friend, queue and lifecycle history require additive recovery.');};
