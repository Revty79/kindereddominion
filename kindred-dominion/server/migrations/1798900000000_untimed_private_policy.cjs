const fs=require('node:fs'),crypto=require('node:crypto');
exports.up=pgm=>pgm.sql(`
ALTER TABLE kd.network_lifecycle ALTER COLUMN opening_deadline DROP NOT NULL;
ALTER TABLE kd.network_lifecycle ALTER COLUMN abandon_deadline DROP NOT NULL;
ALTER TABLE kd.network_presence ALTER COLUMN reconnect_deadline DROP NOT NULL;
ALTER TABLE kd.network_lifecycle ADD CONSTRAINT timed_private_deadlines CHECK(
 policy->>'id'<>'private-classic-lifecycle-v1' OR (opening_deadline IS NOT NULL AND abandon_deadline IS NOT NULL)
);
ALTER TABLE kd.network_lifecycle ADD CONSTRAINT casual_private_no_deadlines CHECK(
 policy->>'id'<>'private-classic-untimed-v1' OR (turn_deadline IS NULL AND opening_deadline IS NULL AND abandon_deadline IS NULL)
);
CREATE FUNCTION kd.validate_private_presence_policy() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE policy_id text;
BEGIN
 SELECT policy->>'id' INTO policy_id FROM kd.network_lifecycle WHERE match_id=NEW.match_id;
 IF (policy_id='private-classic-untimed-v1' AND NEW.reconnect_deadline IS NOT NULL)
 OR (policy_id='private-classic-lifecycle-v1' AND NEW.reconnect_deadline IS NULL) THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Presence deadlines must match the captured timing choice';
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER private_presence_policy BEFORE INSERT OR UPDATE ON kd.network_presence
 FOR EACH ROW EXECUTE FUNCTION kd.validate_private_presence_policy();
INSERT INTO kd.migration_checksum(name,sha256) VALUES('1798900000000_untimed_private_policy.cjs','${crypto.createHash('sha256').update(fs.readFileSync(__filename)).digest('hex')}');
`);
exports.down=()=>{throw Error('Untimed match history requires additive recovery.');};
