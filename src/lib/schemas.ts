import { z } from 'zod';

// MQTT sensor payload — all fields optional; firmware sends different subsets per message.
// .passthrough() so unknown future fields don't cause parse failure.
export const mqttPayloadSchema = z
  .object({
    ec:   z.number().optional(),
    temp: z.number().optional(),
    // `wl` is always the primary tank's scalar, unchanged from before multi-tank
    // support, so an older cached dashboard bundle keeps parsing every message.
    // `wls` (firmware >= 1.4.0, only when a device has extra tanks) is an object
    // keyed by Modbus ID string, e.g. {"13": 450.0, "14": 610.0}.
    wl: z.number().optional(),
    wls: z.record(z.string(), z.number()).optional(),
    rain: z.number().optional(),
    wifi: z
      .object({
        ssid: z.string(),
        rssi: z.number(),
        ip:   z.string().optional(),
      })
      .optional(),
    auto: z
      .object({
        state:       z.string(),
        samples:     z.number(),
        avg:         z.number(),
        doses_today: z.number(),
        last_dose:   z.string().optional(),
      })
      .optional(),
    amb: z
      .object({
        temp:  z.number().optional(),
        humid: z.number().optional(),
        lux:   z.number().optional(),
      })
      .optional(),
    met: z
      .object({
        ws:    z.number().optional(),
        wd:    z.number().optional(),
        noise: z.number().optional(),
        pm25:  z.number().optional(),
        pm10:  z.number().optional(),
      })
      .optional(),
    sensors: z.object({ ec: z.boolean(), wl: z.boolean(), amb: z.boolean().optional(), rain: z.boolean().optional(), met: z.boolean().optional() }).optional(),
    fw: z.string().optional(),
    plug: z
      .object({
        transport: z.enum(['mqtt', 'http']),
        power:     z.number().optional(),
        online:    z.boolean().optional(),
      })
      .optional(),
    cellular: z
      .object({
        // optional (not just the block itself) so a malformed/partial cellular
        // block from a mixed-firmware-version fleet can't fail the whole
        // payload parse and silently drop real sensor data in the same message
        active: z.boolean().optional(),
        apn:    z.string().optional(),
        signal: z.number().optional(),
      })
      .optional(),
  })
  .passthrough();

export type MqttPayload = z.infer<typeof mqttPayloadSchema>;

// Schedule form — duration + day selection (hour/minute come from constrained dropdowns)
export const scheduleFormSchema = z
  .object({
    duration:   z.number().int().min(1, 'Minimum 1 second').max(900, 'Maximum 900 seconds (15 minutes)'),
    day:        z.enum(['Daily', 'Weekdays', 'Weekends', 'Custom']),
    customDays: z.array(z.string()).optional(),
  })
  .refine(
    (d) => d.day !== 'Custom' || (d.customDays?.length ?? 0) > 0,
    { message: 'Select at least one day for Custom schedule', path: ['customDays'] },
  );

// Admin panel: create a new device row.
// Caller normalizes the raw input first (trim, lowercase, dashes -> underscores),
// so this regex is the canonical stored format, not a live-typing restriction.
export const createDeviceSchema = z.object({
  name: z
    .string()
    .min(1, 'Device name is required')
    .max(60, 'Name must be 60 characters or fewer')
    .regex(/^[a-z0-9_]+$/, 'Use only letters, numbers, underscores, or dashes'),
  // Required: a device row created here without a MAC is never adopted by the firmware's
  // own self-registration (it finds the row already exists and skips setting mac forever).
  mac: z
    .string()
    .min(1, 'MAC address is required')
    .regex(/^([0-9A-Fa-f]{2}[:-]?){5}[0-9A-Fa-f]{2}$/, 'Enter a valid MAC address, e.g. 34:EA:E7:F0:70:1C'),
});
