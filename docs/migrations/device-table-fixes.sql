BEGIN;

-- Remove duplicate sensor rows, keeping the earliest (lowest id) per (device, sensor_id) pair
DELETE FROM sensor_config
WHERE id IN (
  SELECT id FROM (
    SELECT
      id,
      ROW_NUMBER() OVER (PARTITION BY device, sensor_id ORDER BY id) AS rn
    FROM sensor_config
  ) ranked
  WHERE rn > 1
);

-- Prevent duplicates at the database level
-- If the DELETE above left any duplicates (shouldn't happen), this will error and the
-- whole transaction rolls back, leaving the table untouched.
ALTER TABLE sensor_config
  ADD CONSTRAINT sensor_config_device_sensor_id_unique
  UNIQUE (device, sensor_id);

COMMIT;
