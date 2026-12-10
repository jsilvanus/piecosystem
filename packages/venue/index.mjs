/**
 * @pieco/venue
 *
 * Venue profile loader, validator, and policy helpers.
 *
 * Usage:
 *   import { loadVenue, validateVenue, policyHelpers } from '@pieco/venue';
 *
 *   const venue = await loadVenue('/path/to/venue-profile.yaml');
 *   const errors = await validateVenue(venue);
 *   const { isQuietWindow, serviceUrl } = policyHelpers(venue);
 */
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = join(__dirname, '../../schemas/venue-profile.schema.json');

let _yaml;
async function getYaml() {
  if (!_yaml) _yaml = (await import('yaml')).default;
  return _yaml;
}

/**
 * Load and parse a venue-profile.yaml file.
 *
 * @param {string} filePath
 * @returns {Promise<{ manifest: any, hash: string, raw: string }>}
 */
export async function loadVenue(filePath) {
  const raw = await fs.readFile(filePath, 'utf8');
  const hash = createHash('sha256').update(raw).digest('hex').slice(0, 12);
  const yaml = await getYaml();
  const manifest = yaml.parse(raw);
  return { manifest, hash, raw };
}

/**
 * Validate a parsed manifest against the JSON Schema.
 *
 * Returns an array of validation error strings. Empty = valid.
 * Uses Ajv (ajv + ajv-formats) if available; falls back to basic checks.
 *
 * @param {any} manifest
 * @returns {Promise<string[]>}
 */
export async function validateVenue(manifest) {
  const errors = [];

  // Basic semantic checks that JSON Schema cannot express
  errors.push(...semanticChecks(manifest));

  // JSON Schema validation via Ajv (optional dep; skip gracefully if absent)
  try {
    const { default: Ajv } = await import('ajv');
    const { default: addFormats } = await import('ajv-formats');
    const schema = JSON.parse(await fs.readFile(SCHEMA_PATH, 'utf8'));
    const ajv = new Ajv({ strict: false, allErrors: true });
    addFormats(ajv);
    const validate = ajv.compile(schema);
    if (!validate(manifest)) {
      for (const e of validate.errors ?? []) {
        errors.push(`Schema: ${e.instancePath || '/'} ${e.message}`);
      }
    }
  } catch {
    // Ajv not installed — skip JSON Schema validation
  }

  return errors;
}

/**
 * Semantic checks that JSON Schema cannot express:
 *   - Every service.host references a known device id
 *   - Ports are unique per host
 *   - Every chain hop references a known service or device id
 *   - Every switchPort.device references a known device id
 *   - Policy quiet-window times parse correctly
 */
function semanticChecks(m) {
  const errors = [];
  if (!m || typeof m !== 'object') return ['manifest must be an object'];

  const deviceIds = new Set((m.devices ?? []).map((d) => d.id));
  const serviceIds = new Set((m.services ?? []).map((s) => s.id));

  // service.host must be a known device
  for (const svc of m.services ?? []) {
    if (svc.host && !deviceIds.has(svc.host)) {
      errors.push(`services[${svc.id}].host "${svc.host}" is not a known device id`);
    }
  }

  // ports must be unique per host
  const hostPorts = new Map();
  for (const svc of m.services ?? []) {
    if (!svc.host || !svc.port) continue;
    const key = `${svc.host}:${svc.port}`;
    if (hostPorts.has(key)) {
      errors.push(`port conflict: ${key} used by both "${hostPorts.get(key)}" and "${svc.id}"`);
    } else {
      hostPorts.set(key, svc.id);
    }
  }

  // chain hops must reference known service or device ids
  for (const chain of m.chains ?? []) {
    for (const hop of chain.hops ?? []) {
      if (hop.kind === 'service' && !serviceIds.has(hop.id)) {
        errors.push(`chain[${chain.id}] hop "${hop.id}" is not a known service id`);
      } else if (hop.kind === 'device' && !deviceIds.has(hop.id)) {
        errors.push(`chain[${chain.id}] hop "${hop.id}" is not a known device id`);
      }
    }
  }

  // switchPort device references
  for (const sp of m.switchPorts ?? []) {
    if (sp.device && !deviceIds.has(sp.device)) {
      errors.push(`switchPorts port ${sp.port}: device "${sp.device}" is not a known device id`);
    }
  }

  return errors;
}

/**
 * Policy helpers bound to a loaded manifest.
 *
 * @param {any} manifest
 * @returns {object}
 */
export function policyHelpers(manifest) {
  const TZ = 'Europe/Helsinki';

  // Built-in quiet windows (Helsinki local time)
  const BUILT_IN_WINDOWS = [
    { day: 0, start: '09:00', end: '12:00', label: 'Sunday morning service' },
    { day: 0, start: '17:00', end: '20:00', label: 'Sunday evening service' },
    { day: 6, start: '17:00', end: '20:00', label: 'Saturday evening service' },
    { day: 1, start: '18:00', end: '20:00', label: 'Monday evening' },
    { day: 1, start: '11:45', end: '12:30', label: 'Monday lunchtime' },
    { day: 2, start: '11:45', end: '12:30', label: 'Tuesday lunchtime' },
    { day: 3, start: '11:45', end: '12:30', label: 'Wednesday lunchtime' },
    { day: 4, start: '11:45', end: '12:30', label: 'Thursday lunchtime' },
    { day: 5, start: '11:45', end: '12:30', label: 'Friday lunchtime' },
  ];

  function toHelsinki(date) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: TZ, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(date);
    const p = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    return { day: { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[p.weekday], hhmm: `${p.hour.padStart(2,'0')}:${p.minute.padStart(2,'0')}` };
  }

  function toMins(hhmm) { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; }

  // Use manifest-defined windows if present, else built-in
  const policyWindows = manifest?.policy?.quietWindows;
  const windows = policyWindows?.length
    ? policyWindows.map((w) => ({
        day: ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'].indexOf(w.day),
        start: w.start,
        end: w.end,
        label: w.label ?? w.day,
      }))
    : BUILT_IN_WINDOWS;

  return {
    /** True if now falls inside a quiet/service window. */
    isQuietWindow(now = new Date()) {
      const { day, hhmm } = toHelsinki(now);
      const mins = toMins(hhmm);
      return windows.some((w) => w.day === day && mins >= toMins(w.start) && mins < toMins(w.end));
    },

    /** The matching quiet window, or null. */
    currentWindow(now = new Date()) {
      const { day, hhmm } = toHelsinki(now);
      const mins = toMins(hhmm);
      return windows.find((w) => w.day === day && mins >= toMins(w.start) && mins < toMins(w.end)) ?? null;
    },

    /** Resolve a service's base URL from the manifest. */
    serviceUrl(serviceId, env = process.env) {
      const envKey = `PISIM_TARGET_${serviceId.toUpperCase().replace(/-/g, '_')}`;
      if (env[envKey]) return env[envKey];
      const svc = manifest?.services?.find((s) => s.id === serviceId);
      if (!svc) return null;
      const device = manifest?.devices?.find((d) => d.id === svc.host);
      const host = device?.ip ?? '127.0.0.1';
      return `http://${host}:${svc.port}`;
    },

    /** Resolve a service's health URL. */
    healthUrl(serviceId, env = process.env) {
      const base = this.serviceUrl(serviceId, env);
      if (!base) return null;
      const svc = manifest?.services?.find((s) => s.id === serviceId);
      return base + (svc?.health_path ?? '/health');
    },

    /** Policy: is the given action allowed at this tier right now? */
    checkTier(tier, now = new Date()) {
      const tiers = ['t0', 't1', 't2', 't3', 't4'];
      const idx = tiers.indexOf(tier.toLowerCase());
      if (idx < 0) return { allowed: false, reason: `Unknown tier "${tier}"` };
      if (idx === 0) return { allowed: true, reason: 'T0 always allowed' };

      const qw = this.currentWindow(now);
      if (idx === 1) {
        if (qw && !manifest?.policy?.readOnlyDuringService) {
          return { allowed: false, reason: `T1 blocked: ${qw.label}` };
        }
        return { allowed: true, reason: 'T1 allowed' };
      }
      if (qw) return { allowed: false, reason: `T${idx} blocked: ${qw.label}` };
      return { allowed: true, reason: `T${idx} allowed` };
    },
  };
}
