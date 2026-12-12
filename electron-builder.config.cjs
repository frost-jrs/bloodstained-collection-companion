/** Desktop distribution contains application code and public catalogue data only. */
module.exports = {
  appId: 'io.github.frostjrs.bloodstainedcompanion',
  productName: 'Bloodstained Collection Companion',
  executableName: 'BloodstainedCollectionCompanion',
  asar: true,
  compression: 'normal',
  npmRebuild: false,
  extraResources: [{ from: 'desktop/licenses', to: 'licenses/launcher', filter: ['*.txt', '*.md'] }],
  directories: {
    output: 'build/desktop-output',
    buildResources: 'desktop/assets',
  },
  files: [
    'package.json',
    'desktop/**/*.mjs',
    'desktop/assets/icon.png',
    'src/*.mjs',
    'web/**',
    'scripts/extract-game-catalog.mjs',
    'config.example.json',
    'data/catalog.json',
    'data/SOURCES.md',
    'data/upstream/*.LICENSE.txt',
    'LICENSE',
    'THIRD_PARTY_NOTICES.md',
  ],
  win: {
    target: [{ target: 'portable', arch: ['x64'] }],
    artifactName: 'BloodstainedCollectionCompanion-win-x64.${ext}',
    icon: 'desktop/assets/icon.ico',
    // Keep icon/version resource editing, but do not search for signing credentials.
    signExecutable: false,
  },
  portable: {
    requestExecutionLevel: 'user',
    // Each launch gets its own extraction directory, including across upgrades.
    unpackDirName: true,
  },
  publish: null,
};
