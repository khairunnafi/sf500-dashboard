-- Migration: plug-http-host
-- Adds tasmota_plug_host to device_management. When set (numeric LAN IP, or an
-- mDNS hostname for single-AP sites), the ESP32 controller drives the R3 Tasmota
-- plug over its local /cm HTTP API instead of MQTT — for sites where the plug
-- cannot reach the broker. Empty/NULL => MQTT transport, unchanged behaviour.
-- See docs/plug-http-control.md.
-- Run in Supabase dashboard -> SQL Editor -> New query.
-- Safe to run multiple times (IF NOT EXISTS guard).

BEGIN;

ALTER TABLE device_management
  ADD COLUMN IF NOT EXISTS tasmota_plug_host text;

COMMIT;

-- Verify:
-- select device, tasmota_plug_enabled, tasmota_plug_topic, tasmota_plug_host from device_management;
