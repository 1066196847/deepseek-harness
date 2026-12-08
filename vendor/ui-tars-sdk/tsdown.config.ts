import { defineConfig } from 'tsdown'

/**
 * ui-tars-sdk ships three entries (index, core, constants) selected via
 * package.json `exports` subpaths. The entries are JS emitted by tsc under
 * lib/types and are bundled as three single-entry passes so each published
 * entry is self-contained (matching upstream's published layout) instead of
 * split into hash-named shared chunks.
 */
const shared = {
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: false,
} as const

export default defineConfig([
  { ...shared, entry: ['lib/types/index.js'] },
  { ...shared, entry: ['lib/types/core.js'] },
  { ...shared, entry: ['lib/types/constants.js'] },
])
