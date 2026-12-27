# The Library of Alexandria for Mac

This macOS 13+ desktop preview opens the hosted library in a native WebKit window. It uses the same account and bookshelf as the website. An internet connection is required. The app keeps its own WebKit session, separate from Safari. External HTTPS source links open in the default browser.

The release supports Apple silicon and Intel Macs. It has an ad hoc code signature for testing and has no Developer ID signature or Apple notarization. If macOS blocks the preview, use [the web app](https://libraryofalexandria.si/library). Public distribution should use Developer ID signing and notarization.

## Build and verify

From this directory, run `bash build.sh` on macOS with Apple's Command Line Tools. If the SDK differs from the installed compiler, set `SDKROOT` to a compatible macOS SDK. The script validates navigation rules, compiles both architectures, checks the signature and creates `public/downloads/The-Library-of-Alexandria-Mac.zip` at the repository root. Use a fresh checkout for each release. No server secrets, local model or account data are included.
