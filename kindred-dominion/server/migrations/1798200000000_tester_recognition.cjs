exports.up=pgm=>pgm.sql(`
CREATE TABLE kd.tester_recognition (
 id uuid PRIMARY KEY, cohort text NOT NULL, evidence text NOT NULL,
 status text NOT NULL DEFAULT 'unverified' CHECK(status IN ('unverified','approved','revoked')),
 player_id uuid REFERENCES kd.player(id), import_digest text,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(cohort,player_id)
);
CREATE TABLE kd.tester_recognition_event (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 recognition_id uuid NOT NULL REFERENCES kd.tester_recognition(id),
 actor_id uuid NOT NULL REFERENCES kd.player(id), operation text NOT NULL,
 reason text NOT NULL, details jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE kd.tester_award (
 recognition_id uuid NOT NULL REFERENCES kd.tester_recognition(id), edition_id text NOT NULL,
 receipt jsonb NOT NULL, imported boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(recognition_id,edition_id)
);
`);
exports.down=()=>{throw Error('Forward recovery only; retain tester recognition and award history.');};
