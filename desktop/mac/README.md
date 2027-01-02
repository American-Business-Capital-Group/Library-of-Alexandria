# The Library of Alexandria for Mac

This macOS 13+ desktop preview opens the hosted library in a native WebKit window. It uses the same account and bookshelf as the website. An internet connection is required. The app keeps its own WebKit session, separate from Safari. External HTTPS source links open in the default browser.

In version 1.0.4, **Open PDF** opens a separate preview with your current sign-in. Choose **Return to reader** or press Escape to return to the same book, reading position and unsaved notes. If the PDF can’t load, close the preview to continue working. Save your notes before signing out or quitting the app.

Use **Download PDF** to save a hosted edition. Choose a new filename in the save panel. BibTeX citations use a separate `.bib` filename. Both desktop ZIPs can now be saved from the Download page. To upgrade from an older Mac preview, open [the download page](https://libraryofalexandria.si/download) in your browser.

WebKit handles downloads inside the app. The download policy accepts library citation blobs, complete HTTP 200 PDFs at the requested edition URL and ZIP responses at the two official package URLs. It rejects redirects, partial responses and sign-in pages. The app fixes each ZIP filename to the selected platform. For unsafe PDF names it uses a short identifier from the edition hash.

The release supports Apple silicon and Intel Macs. It has an ad hoc code signature for testing and has no Developer ID signature or Apple notarization. If macOS blocks the preview, use [the web app](https://libraryofalexandria.si/library). Public distribution should use Developer ID signing and notarization.

## Build and verify

From this directory, run `bash build.sh` on macOS with Apple's Command Line Tools. If the SDK differs from the installed compiler, set `SDKROOT` to a compatible macOS SDK. The script validates navigation rules, compiles both architectures, checks the signature and creates `public/downloads/The-Library-of-Alexandria-Mac.zip` at the repository root. Use a fresh checkout for each release. No server secrets, local model or account data are included.
