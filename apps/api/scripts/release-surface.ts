/**
 * Prints what production mode exposes (docs/production-mode.md): every module
 * and feature by maturity level. The same text is kept as a test snapshot
 * (`packages/contracts/tests`), so a promotion or demotion shows up in review.
 *
 *   npm run release:surface
 */
import { describeReleaseSurface, hiddenByDefault } from '@memberadmin/contracts';

console.log(describeReleaseSurface());
console.log(`\nhidden by default in production: ${hiddenByDefault().join(', ')}`);
