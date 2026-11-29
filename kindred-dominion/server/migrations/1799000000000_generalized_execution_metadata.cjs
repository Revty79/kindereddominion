const fs=require('node:fs'),crypto=require('node:crypto');
exports.up=pgm=>pgm.sql(`
ALTER TABLE kd.match ALTER COLUMN seed DROP NOT NULL;
ALTER TABLE kd.match ALTER COLUMN starting_player DROP NOT NULL;
ALTER TABLE kd.match ADD CONSTRAINT versioned_match_initial_identity CHECK(
 COALESCE((record->>'format'='kindred-private-execution-record'
  AND opponent_type='participants' AND seed IS NULL AND starting_player IS NULL
  AND record->>'family'=state->>'family'
  AND record->>'engineVersion'=engine_version AND state->>'engineVersion'=engine_version),false)
 OR ((record->>'format') IS DISTINCT FROM 'kindred-private-execution-record'
  AND seed IS NOT NULL AND starting_player IS NOT NULL)
);
ALTER TABLE kd.match_participant DROP CONSTRAINT match_participant_check1;
ALTER TABLE kd.match_participant ADD CONSTRAINT match_participant_ready_snapshot CHECK(
 NOT ready OR (ready_snapshot IS NOT NULL AND (controller='computer' OR deck_id IS NOT NULL))
);
ALTER TABLE kd.match_action ADD CONSTRAINT match_action_scoped_participant
 FOREIGN KEY(match_id,participant_id) REFERENCES kd.match_participant(match_id,id);
ALTER TABLE kd.match_request ADD CONSTRAINT match_request_scoped_participant
 FOREIGN KEY(match_id,participant_id) REFERENCES kd.match_participant(match_id,id);
INSERT INTO kd.migration_checksum(name,sha256) VALUES('1799000000000_generalized_execution_metadata.cjs','${crypto.createHash('sha256').update(fs.readFileSync(__filename)).digest('hex')}');
`);
exports.down=()=>{throw Error('Generalized initialization and AI readiness require additive recovery.');};
