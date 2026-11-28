exports.up=pgm=>pgm.sql(`
ALTER TABLE kd.deck ADD COLUMN ruleset_id text, ADD COLUMN ruleset_revision integer;
ALTER TABLE kd.deck ADD CONSTRAINT deck_ruleset_binding CHECK (
 (ruleset_id IS NULL AND ruleset_revision IS NULL) OR
 (ruleset_id IS NOT NULL AND ruleset_revision IS NOT NULL AND ruleset_revision>0));
ALTER TABLE kd.deck_card DROP CONSTRAINT deck_card_slot_check;
ALTER TABLE kd.deck_card ADD CONSTRAINT deck_card_slot_check CHECK(slot>=0);
`);
exports.down=()=>{throw Error('Ruleset-bound decks and larger saved decks must be preserved; use an additive correction.');};
