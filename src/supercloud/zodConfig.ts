// In the SuperCloud workplace the CSP forbids eval. zod probes `new Function` on its first parse to compile faster;
// the probe is caught, but the strict CSP still reports a violation and an error in the console. `jitless` skips it.
// main.tsx imports this first, before any schema is parsed.
import { z } from 'zod';
import { isPlatformBuild } from './platform';

if (isPlatformBuild) z.config({ jitless: true });
