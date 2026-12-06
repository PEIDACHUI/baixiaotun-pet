using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows;

namespace ChunZhiPet;

/// <summary>
/// 全局键鼠钩子：把系统级的按键、鼠标移动、点击、滚轮转发给桌宠，
/// 用来驱动前端那套等距 3D 键盘/鼠标的联动（键盘环 + 鼠标映射）。
/// 只读不拦：回调里永远 CallNextHookEx，不会影响其他程序。
/// </summary>
public sealed class GlobalInputHook : IDisposable
{
    private const int WH_KEYBOARD_LL = 13;
    private const int WH_MOUSE_LL = 14;

    private const int WM_KEYDOWN = 0x0100;
    private const int WM_KEYUP = 0x0101;
    private const int WM_SYSKEYDOWN = 0x0104;
    private const int WM_SYSKEYUP = 0x0105;

    private const int WM_MOUSEMOVE = 0x0200;
    private const int WM_LBUTTONDOWN = 0x0201;
    private const int WM_LBUTTONUP = 0x0202;
    private const int WM_RBUTTONDOWN = 0x0204;
    private const int WM_RBUTTONUP = 0x0205;
    private const int WM_MBUTTONDOWN = 0x0207;
    private const int WM_MBUTTONUP = 0x0208;
    private const int WM_MOUSEWHEEL = 0x020A;

    private delegate IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int idHook, HookProc lpfn, IntPtr hMod, uint dwThreadId);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool UnhookWindowsHookEx(IntPtr hhk);

    [DllImport("user32.dll")]
    private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr GetModuleHandle(string lpModuleName);

    [StructLayout(LayoutKind.Sequential)]
    private struct KBDLLHOOKSTRUCT
    {
        public uint vkCode;
        public uint scanCode;
        public uint flags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MSLLHOOKSTRUCT
    {
        public int x;
        public int y;
        public uint mouseData;
        public uint flags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    /// <summary>一次输入事件，直接序列化成前端能吃的 JSON 字段</summary>
    public readonly record struct InputEvent(string Type, string? Code, double Nx, double Ny);

    public event Action<InputEvent>? Input;

    private IntPtr _keyboardHook;
    private IntPtr _mouseHook;
    private readonly HookProc _keyboardProc;
    private readonly HookProc _mouseProc;
    private readonly Stopwatch _clock = Stopwatch.StartNew();
    private long _lastMoveMs;
    private int _lastMoveX = int.MinValue;
    private int _lastMoveY = int.MinValue;

    public GlobalInputHook()
    {
        // 委托必须被字段长期持有，否则会被 GC 回收导致钩子回调进野指针
        _keyboardProc = OnKeyboard;
        _mouseProc = OnMouse;
    }

    public bool Started { get; private set; }

    public void Start()
    {
        if (Started) return;
        try
        {
            using var module = Process.GetCurrentProcess().MainModule;
            var handle = GetModuleHandle(module?.ModuleName ?? "ChunZhiPet.exe");
            _keyboardHook = SetWindowsHookEx(WH_KEYBOARD_LL, _keyboardProc, handle, 0);
            _mouseHook = SetWindowsHookEx(WH_MOUSE_LL, _mouseProc, handle, 0);
            Started = _keyboardHook != IntPtr.Zero || _mouseHook != IntPtr.Zero;
            PetWindow.Log($"input hook started: keyboard={_keyboardHook != IntPtr.Zero} mouse={_mouseHook != IntPtr.Zero}");
        }
        catch (Exception ex)
        {
            PetWindow.Log("input hook failed: " + ex.Message);
        }
    }

    public void Stop()
    {
        if (_keyboardHook != IntPtr.Zero)
        {
            UnhookWindowsHookEx(_keyboardHook);
            _keyboardHook = IntPtr.Zero;
        }
        if (_mouseHook != IntPtr.Zero)
        {
            UnhookWindowsHookEx(_mouseHook);
            _mouseHook = IntPtr.Zero;
        }
        Started = false;
    }

    private IntPtr OnKeyboard(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0)
        {
            try
            {
                var info = Marshal.PtrToStructure<KBDLLHOOKSTRUCT>(lParam);
                var message = wParam.ToInt32();
                var down = message is WM_KEYDOWN or WM_SYSKEYDOWN;
                var up = message is WM_KEYUP or WM_SYSKEYUP;
                if (down || up)
                {
                    var code = VirtualKeyToCode(info.vkCode);
                    if (code != null)
                    {
                        Input?.Invoke(new InputEvent(down ? "keydown" : "keyup", code, 0, 0));
                    }
                }
            }
            catch { }
        }
        return CallNextHookEx(_keyboardHook, nCode, wParam, lParam);
    }

    private IntPtr OnMouse(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0)
        {
            try
            {
                var info = Marshal.PtrToStructure<MSLLHOOKSTRUCT>(lParam);
                var message = wParam.ToInt32();
                switch (message)
                {
                    case WM_MOUSEMOVE:
                    {
                        var now = _clock.ElapsedMilliseconds;
                        if (now - _lastMoveMs < 15) break;
                        if (Math.Abs(info.x - _lastMoveX) < 2 && Math.Abs(info.y - _lastMoveY) < 2) break;
                        _lastMoveMs = now;
                        _lastMoveX = info.x;
                        _lastMoveY = info.y;
                        var (nx, ny) = Normalize(info.x, info.y);
                        Input?.Invoke(new InputEvent("mousemove", null, nx, ny));
                        break;
                    }
                    case WM_LBUTTONDOWN: Input?.Invoke(new InputEvent("mousedown", "MouseLeft", 0, 0)); break;
                    case WM_LBUTTONUP: Input?.Invoke(new InputEvent("mouseup", "MouseLeft", 0, 0)); break;
                    case WM_RBUTTONDOWN: Input?.Invoke(new InputEvent("mousedown", "MouseRight", 0, 0)); break;
                    case WM_RBUTTONUP: Input?.Invoke(new InputEvent("mouseup", "MouseRight", 0, 0)); break;
                    case WM_MBUTTONDOWN: Input?.Invoke(new InputEvent("mousedown", "MouseMiddle", 0, 0)); break;
                    case WM_MBUTTONUP: Input?.Invoke(new InputEvent("mouseup", "MouseMiddle", 0, 0)); break;
                    case WM_MOUSEWHEEL:
                    {
                        var delta = (short)((info.mouseData >> 16) & 0xFFFF);
                        Input?.Invoke(new InputEvent("wheel", delta > 0 ? "WheelUp" : "WheelDown", 0, 0));
                        break;
                    }
                }
            }
            catch { }
        }
        return CallNextHookEx(_mouseHook, nCode, wParam, lParam);
    }

    /// <summary>把屏幕坐标换算成 0~1 的归一化坐标（兼容多显示器）</summary>
    private static (double, double) Normalize(int x, int y)
    {
        var left = SystemParameters.VirtualScreenLeft;
        var top = SystemParameters.VirtualScreenTop;
        var width = Math.Max(1, SystemParameters.VirtualScreenWidth);
        var height = Math.Max(1, SystemParameters.VirtualScreenHeight);
        return ((x - left) / width, (y - top) / height);
    }

    /// <summary>Windows 虚拟键码 → W3C DOM code（前端按 code 匹配键位）</summary>
    private static string? VirtualKeyToCode(uint vk)
    {
        if (vk is >= 0x41 and <= 0x5A) return "Key" + (char)('A' + (vk - 0x41));
        if (vk is >= 0x30 and <= 0x39) return "Digit" + (vk - 0x30);
        if (vk is >= 0x60 and <= 0x69) return "Numpad" + (vk - 0x60);
        return vk switch
        {
            0x08 => "Backspace",
            0x09 => "Tab",
            0x0D => "Enter",
            0x10 => "ShiftLeft",
            0x11 => "ControlLeft",
            0x12 => "AltLeft",
            0x13 => "Pause",
            0x14 => "CapsLock",
            0x1B => "Escape",
            0x20 => "Space",
            0x21 => "PageUp",
            0x22 => "PageDown",
            0x23 => "End",
            0x24 => "Home",
            0x25 => "ArrowLeft",
            0x26 => "ArrowUp",
            0x27 => "ArrowRight",
            0x28 => "ArrowDown",
            0x2C => "PrintScreen",
            0x2D => "Insert",
            0x2E => "Delete",
            0x5B => "MetaLeft",
            0x5C => "MetaRight",
            0x5D => "ContextMenu",
            0x6A => "NumpadMultiply",
            0x6B => "NumpadAdd",
            0x6D => "NumpadSubtract",
            0x6E => "NumpadDecimal",
            0x6F => "NumpadDivide",
            0x90 => "NumLock",
            0x91 => "ScrollLock",
            0xA0 => "ShiftLeft",
            0xA1 => "ShiftRight",
            0xA2 => "ControlLeft",
            0xA3 => "ControlRight",
            0xA4 => "AltLeft",
            0xA5 => "AltRight",
            0xBA => "Semicolon",
            0xBB => "Equal",
            0xBC => "Comma",
            0xBD => "Minus",
            0xBE => "Period",
            0xBF => "Slash",
            0xC0 => "Backquote",
            0xDB => "BracketLeft",
            0xDC => "Backslash",
            0xDD => "BracketRight",
            0xDE => "Quote",
            _ => null
        };
    }

    public void Dispose() => Stop();
}