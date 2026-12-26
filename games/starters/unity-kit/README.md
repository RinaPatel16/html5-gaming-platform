# Joyloop kit for Unity WebGL (Unity 2020.1 or later)

1. Copy the `Assets` folder into your project.
2. The SDK is already in `Assets/WebGLTemplates/Joyloop/sdk/h5-sdk-v1.js`. Replace it when a new version comes out.
3. Player Settings > WebGL > Resolution and Presentation: choose the **Joyloop** template.
4. Player Settings > WebGL > Publishing Settings: **Compression Format: Disabled**, and turn off **Decompression Fallback**
   (the platform serves files as they are, and does not allow .unityweb, .br or .gz files).
5. Add the `JoyloopPlatform` component to one GameObject in your first scene. Listen to `RunRequested` to start a run
   with the given seed, and call `RunStarted()`, `ReportScore(score)` and `GameOver(score, durationMs)`.
6. Build for WebGL, zip the build folder and upload it in the developer portal.

The kit has been tested with stand-in builds that have the same files and loading steps as a Unity export, not yet
with a build made in the Unity Editor.
