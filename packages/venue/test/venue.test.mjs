import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { loadVenue, validateVenue, policyHelpers } from '../index.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(__dirname, '../../../fixtures/synthetic/venue-profile-example.yaml');

// The synthetic fixture lives in pitest; skip gracefully if not found.
import { existsSync } from 'node:fs';
const hasPitestFixture = existsSync(FIXTURE);

describe('@pieco/venue', () => {
  describe('validateVenue', () => {
    test('valid minimal manifest passes', async () => {
      const errors = await validateVenue({
        schemaVersion: 2,
        venue: 'Test Venue',
      });
      assert.deepEqual(errors, []);
    });

    test('invalid manifest reports errors', async () => {
      const errors = await validateVenue(null);
      assert.ok(errors.length > 0, 'null manifest should produce errors');
    });

    test('service with unknown host is flagged', async () => {
      const errors = await validateVenue({
        schemaVersion: 2,
        venue: 'Test',
        devices: [{ id: 'pi1', ip: '10.0.0.1' }],
        services: [{ id: 'svc1', host: 'nonexistent', port: 3000 }],
      });
      assert.ok(errors.some((e) => e.includes('nonexistent')), `expected host error, got: ${errors}`);
    });

    test('duplicate port per host is flagged', async () => {
      const errors = await validateVenue({
        schemaVersion: 2,
        venue: 'Test',
        devices: [{ id: 'pi1', ip: '10.0.0.1' }],
        services: [
          { id: 'svc1', host: 'pi1', port: 3000 },
          { id: 'svc2', host: 'pi1', port: 3000 },
        ],
      });
      assert.ok(errors.some((e) => e.includes('port conflict')), `expected port conflict, got: ${errors}`);
    });

    test('chain hop referencing unknown service is flagged', async () => {
      const errors = await validateVenue({
        schemaVersion: 2,
        venue: 'Test',
        devices: [{ id: 'pi1', ip: '10.0.0.1' }],
        services: [{ id: 'svc1', host: 'pi1', port: 3000 }],
        chains: [{ id: 'c1', hops: [{ kind: 'service', id: 'missing' }, { kind: 'service', id: 'svc1' }] }],
      });
      assert.ok(errors.some((e) => e.includes('missing')), `expected chain error, got: ${errors}`);
    });
  });

  describe('policyHelpers', () => {
    const helpers = policyHelpers({ schemaVersion: 2, venue: 'Test' });

    test('isQuietWindow returns a boolean', () => {
      const result = helpers.isQuietWindow(new Date());
      assert.equal(typeof result, 'boolean');
    });

    test('checkTier t0 is always allowed', () => {
      const { allowed, reason } = helpers.checkTier('t0', new Date());
      assert.equal(allowed, true);
      assert.ok(reason.includes('T0'));
    });

    test('serviceUrl returns null for unknown service', () => {
      const url = helpers.serviceUrl('no-such-service', {});
      assert.equal(url, null);
    });

    test('serviceUrl uses PISIM_TARGET env var', () => {
      const url = helpers.serviceUrl('pigateway', { PISIM_TARGET_PIGATEWAY: 'http://10.0.0.1:3100' });
      assert.equal(url, 'http://10.0.0.1:3100');
    });
  });
});
