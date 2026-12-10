---
'@webbpulse/auth': minor
---

Add a Chrome extension target to the desktop handoff. `extensionHandoffIds` on `createAuthClient` allowlists extension ids, and `mintExtensionHandoff`, `handOffToExtension`, `exchangeExtensionHandoff` and `completeExtensionHandoff` run the PKCE-bound handoff against `chrome-extension://<id>/` and `https://<id>.chromiumapp.org/` redirect URIs, delivering the code in the fragment. `HandoffTarget`, `isHandoffTargetAllowed` and `handoffCallbackUrl` cover app-scheme and extension targets alike.
