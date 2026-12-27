# Windows desktop launcher

See [README.txt](README.txt) for end-user instructions. The portable x64 launcher opens the HTTPS library using the installed Microsoft Edge runtime. It accepts no URL or command-line input and makes no installation or registry changes.

## Build

Use macOS with the system `sips` tool, Python 3.10 or later and [Zig 0.14.1](https://ziglang.org/download/). Verify the official Zig archive and make `zig` available on your PATH. Run from the repository root.

```sh
python3 -B desktop/windows/build.py
```

By default this creates `public/downloads/The-Library-of-Alexandria-Windows.zip`. Supply an unused output path as the first argument when the release ZIP already exists. The script refuses to overwrite an existing file. Keep temporary build archives outside the source tree.

The build converts the existing badge into seven Windows icon sizes, creates a resource directory with the icon, app manifest and version data, and compiles the launcher. It checks the PE architecture, Windows GUI subsystem, fixed launch URL, required shell APIs and ZIP integrity. The package is unsigned.

## Windows smoke test

On a Windows 10 or 11 x64 test machine with Edge, verify that launching the extracted application opens a dedicated window. Check sign-in, bookshelf access and sign-out. If Edge cannot start, confirm that declining the browser fallback exits without opening a page.
