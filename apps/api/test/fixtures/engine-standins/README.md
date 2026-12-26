# Engine stand-in builds (DEV-014)

These are **not** Unity or Construct exports. They stand in for them in tests: they have the same kind of files and
load the same way (Unity: a loader script, a framework script run from a blob: URL, a .data file and real WebAssembly
started with instantiateStreaming; Construct: a module script that starts after the page has loaded and imports the
project's main script). The kit files from games/starters are used exactly as shipped. A build made in the Unity Editor
or exported from Construct has not been tested yet.
