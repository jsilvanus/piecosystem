# @pieco/venue

Venue profile loader, validator, and policy helpers for the Pi ecosystem.

## Usage

```js
import { loadVenue, validateVenue, policyHelpers } from '@pieco/venue';

// Load
const { manifest, hash } = await loadVenue('/path/to/venue-profile.yaml');

// Validate (returns [] on success)
const errors = await validateVenue(manifest);
if (errors.length) console.error('Invalid manifest:', errors);

// Policy helpers
const policy = policyHelpers(manifest);
console.log(policy.isQuietWindow()); // is it a service window right now?
console.log(policy.serviceUrl('pigateway')); // http://10.0.0.1:3100
console.log(policy.checkTier('t1')); // { allowed: true, reason: '...' }
```

## Schema version 2 additions

All new sections are **optional** — schema-1 files continue to validate.

| Section | Purpose |
|---------|---------|
| `services[]` | Canonical port/health/openapi for every Pi/PC/VPS app |
| `chains[]` | Named signal chains (video, captions, …) for chain-test generation |
| `policy` | Hard rules: quiet windows, TTS rules, YouTube quota |
| `youtube` | Test-channel settings and protected broadcast patterns |
| `simulation` | Which devices pisim can substitute; available recordings |
| `events[]` | Known SSE event types (for coverage tracking) |
