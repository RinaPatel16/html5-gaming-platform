// Put this component on one GameObject in your first scene. It renames the object to "JoyloopPlatform",
// which is the name the WebGL template sends messages to.
using System;
using System.Runtime.InteropServices;
using UnityEngine;

public class JoyloopPlatform : MonoBehaviour
{
#if UNITY_WEBGL && !UNITY_EDITOR
    [DllImport("__Internal")] private static extern void JoyloopInit();
    [DllImport("__Internal")] private static extern void JoyloopStart();
    [DllImport("__Internal")] private static extern void JoyloopScore(int score);
    [DllImport("__Internal")] private static extern void JoyloopGameOver(int score, int durationMs);
    [DllImport("__Internal")] private static extern void JoyloopPaused();
    [DllImport("__Internal")] private static extern void JoyloopResumed();
#else
    // In the Editor there is no platform: start a practice run with a fixed seed.
    private static void JoyloopInit() { }
    private static void JoyloopStart() { }
    private static void JoyloopScore(int score) { }
    private static void JoyloopGameOver(int score, int durationMs) { }
    private static void JoyloopPaused() { }
    private static void JoyloopResumed() { }
#endif

    public static JoyloopPlatform Instance { get; private set; }
    /// <summary>A run starts (also on restart): use the seed for everything random, so the run can be checked.</summary>
    public event Action<uint, string> RunRequested;
    public event Action Paused;
    public event Action Resumed;

    private void Awake()
    {
        Instance = this;
        gameObject.name = "JoyloopPlatform";
        DontDestroyOnLoad(gameObject);
    }

    private void Start()
    {
#if UNITY_WEBGL && !UNITY_EDITOR
        JoyloopInit(); // the template now sends the session (OnPlatformInit)
#else
        OnPlatformInit("12345:practice");
#endif
    }

    // Called from JavaScript with SendMessage("JoyloopPlatform", ...). Argument: "seed:mode".
    public void OnPlatformInit(string arg) { var p = arg.Split(':'); RunRequested?.Invoke(uint.Parse(p[0]), p[1]); }
    public void OnPlatformRestart(string arg) { OnPlatformInit(arg); }
    public void OnPlatformPause(string _) { Time.timeScale = 0; AudioListener.pause = true; Paused?.Invoke(); JoyloopPaused(); }
    public void OnPlatformResume(string _) { Time.timeScale = 1; AudioListener.pause = false; Resumed?.Invoke(); JoyloopResumed(); }

    // Call these from your game.
    public void RunStarted() { JoyloopStart(); }
    public void ReportScore(int score) { JoyloopScore(score); }
    public void GameOver(int score, int durationMs) { JoyloopGameOver(score, durationMs); }
}
