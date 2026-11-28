exports.up=pgm=>pgm.sql(`
ALTER TABLE kd.tester_recognition ADD COLUMN source_account_ref uuid;
-- Preserve the actual existing account association, not inferred qualification.
UPDATE kd.tester_recognition SET source_account_ref=player_id WHERE player_id IS NOT NULL;
COMMENT ON COLUMN kd.tester_recognition.source_account_ref IS 'Private opaque archived account reference; never authentication or an automatic link to a reset account.';
`);
exports.down=()=>{throw Error('Forward recovery only; preserve archived tester account references.');};
