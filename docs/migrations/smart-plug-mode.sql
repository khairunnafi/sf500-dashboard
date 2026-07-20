-- Migration: smart-plug-mode
-- Adds Mode (Refill / Fertigate / Custom) and a custom display name to the Smart Plug (R3).
-- Run in Supabase dashboard → SQL Editor → New query.
-- Safe to run multiple times (IF NOT EXISTS guards).

BEGIN;

ALTER TABLE device_management
  ADD COLUMN IF NOT EXISTS tasmota_plug_mode text NOT NULL DEFAULT 'custom';

ALTER TABLE device_management
  ADD COLUMN IF NOT EXISTS tasmota_plug_name text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'tasmota_plug_mode_check'
  ) THEN
    ALTER TABLE device_management
      ADD CONSTRAINT tasmota_plug_mode_check
      CHECK (tasmota_plug_mode IN ('refill', 'fertigate', 'custom'));
  END IF;
END $$;

COMMIT;

-- Verify:
-- select device, tasmota_plug_enabled, tasmota_plug_mode, tasmota_plug_name from device_management;
