-- Retiradas only: append-only operator decisions, separate from automatic reads.
-- Rollback: revert API and retain history.
CREATE TABLE IF NOT EXISTS delivery_classifications (
 id bigserial PRIMARY KEY, delivery_key text NOT NULL, client_code text NOT NULL,
 items jsonb NOT NULL CHECK(jsonb_typeof(items)='array'),
 operator_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS delivery_classifications_latest ON delivery_classifications(delivery_key,client_code,id DESC);
