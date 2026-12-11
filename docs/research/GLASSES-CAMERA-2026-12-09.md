# The glasses camera from the Goblinworks app — what it takes (research, 2026-12-09)

**Kind:** descriptive (research), as of 2026-12-09.

The owner, by voice: *"now that we have images I guess we can also use the glasses camera to take a picture for claude?"*
(DECISIONS 22). Nothing built yet.

## What exists

- **Meta Wearables Device Access Toolkit for Android** (`facebook/meta-wearables-dat-android`, published on Maven Central as
  `com.meta.wearable:mwdat-*`, version 1.1.1 in its README on 2026-12-09). Meta's developer FAQ calls 1.0 a stable,
  supported release after a year of developer preview; the repository README still says "developer preview".
- **Supported:** Ray-Ban Meta Gen 1 and Gen 2 (the owner's are Gen 2) and Meta Ray-Ban Display.
- **Camera module** (`mwdat-camera`): video frames and **photo capture**. There is also an `mwdat-inputs` module (not
  studied yet; it may give the glasses' touch events directly, a possible alternative to owning the media button).
- **A mock device** for testing without glasses, with an MCP server that can drive it.

## What it needs — the owner's part

1. **A Wearables Developer Center account** (wearables.developer.meta.com), an organization and a project → an
   **application ID**, which goes into the app's manifest (`com.meta.wearable.mwdat.APPLICATION_ID`).
2. **Accepting Meta's Wearables Developer Terms and Acceptable Use Policy.** The kit's LICENSE is those terms, not an open
   source licence. Meta collects analytics on how the glasses talk to the app unless the manifest opts out
   (`ANALYTICS_OPT_OUT = true`, which also turns off its crash reporting).
3. **Developer Mode on the glasses**, switched on in the Meta AI app; the Meta AI app installed on the phone (it handles
   the camera permission).

## How it would fit (Claude's proposal, not decided)

- An **optional** part of the app, so the open-source core never requires Meta's terms: a build flavour "with Meta
  glasses camera" and a plain one.
- A way to take the picture: a button in the chat box ("glasses camera"), and by voice ("take a picture", "look at
  this"); the photo goes to the active session exactly like a picked photo does now (POST /upload).
- Analytics opted out by default.

## Sources

- https://github.com/facebook/meta-wearables-dat-android (README, LICENSE)
- https://developers.meta.com/wearables/faq/
- https://wearables.developer.meta.com/docs/reference/
- https://github.com/Aayush005/a11yglass (a community project streaming Ray-Ban Meta frames to a server with the kit)
