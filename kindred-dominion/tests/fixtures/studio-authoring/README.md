# Disposable artwork publication fixture

This is the exact temporary geometric illustration exported by the compiled Studio browser acceptance journey and imported using `scripts/import-content.mjs`. Its 300 × 400 PNG source master, optimized WebP, checksummed manifest and asset-only content definition are retained together.

This directory is a separate repository fixture root. It is **not** the application’s `public` directory or published card catalog. The fixture is testing artwork, contains zero gameplay cards and is never automatically activated, sold or included in the production asset registry. No commercial illustration was generated.

The authoritative manifest is [public/assets/manifest.json](public/assets/manifest.json). Source and runtime byte hashes were verified by the existing package validator. Browser tests additionally reject corruption before re-import. The official founding assets and identities remain unchanged.
