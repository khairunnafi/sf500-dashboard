BEGIN;

-- Create lora_nodes table
-- Must be created before sensor_config FK reference
CREATE TABLE lora_nodes (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  device     text        NOT NULL,
  channel    int         NOT NULL,
  address    int         NOT NULL,
  label      text,
  is_active  boolean     NOT NULL DEFAULT true,
  last_seen  timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (device, channel, address)
);

-- Extend sensor_config with source tracking and active flag
ALTER TABLE sensor_config
  ADD COLUMN lora_node_id uuid REFERENCES lora_nodes(id) ON DELETE SET NULL,
  ADD COLUMN is_active    boolean NOT NULL DEFAULT true;

COMMIT;
