'use strict';
// Browser bundle entry for the SmartSpectra renderer SDK.
// The renderer runs context-isolated (required by the SDK preload bridge),
// so it cannot require() Node modules. This entry is bundled ahead of time
// into src/sdk.bundle.js (committed) and exposes the pieces the game needs:
//   npx esbuild src/sdk-entry.js --bundle --format=iife --platform=browser --outfile=src/sdk.bundle.js
import { SmartSpectraSDK, breathingMetrics, cardioMetrics } from '@smartspectra/node-sdk/renderer';
import { decodeMetrics } from '@smartspectra/node-sdk/messages';

window.TidebreathSdk = { SmartSpectraSDK, breathingMetrics, cardioMetrics, decodeMetrics };
