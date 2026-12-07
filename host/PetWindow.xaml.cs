using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Interop;
using Microsoft.Web.WebView2.Core;
using Application = System.Windows.Application;
using MessageBox = System.Windows.MessageBox;

namespace ChunZhiPet;

public partial class PetWindow : Window
{
    // 舞台比例和原版一致：560×460，角色站在等距键盘上方
    private const double BaseWidth = 560;
    private const double BaseHeight = 440;

    private const int GWL_EXSTYLE = -20;
    private const int WS_EX_TRANSPARENT = 0x00000020;

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW", SetLastError = true)]
    private static extern IntPtr GetWindowLongPtr(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW", SetLastError = true)]
    private static extern IntPtr SetWindowLongPtr(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT
    {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [DllImport("user32.dll")]
    private static extern bool GetCursorPos(out POINT point);

    [DllImport("user32.dll")]
    private static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);

    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int vKey);

    private const int VK_RBUTTON = 0x02;

    private readonly AppSettings _settings;
    private bool _dragging;
    private double _dragStartScreenX;
    private double _dragStartScreenY;
    private double _dragStartWinLeft;
    private double _dragStartWinTop;
    private bool _webReady;
    private bool _rightButtonHeld;
    private bool _cursorInside;
    private double _lastCursorNx = -1;
    private double _lastCursorNy = -1;
    private readonly GlobalInputHook _inputHook = new();

    public PetWindow(AppSettings settings)
    {
        _settings = settings;
        InitializeComponent();
        _inputHook.Input += OnGlobalInput;

        ApplyWindowState();
        Loaded += OnLoaded;
        LocationChanged += (_, _) => SavePosition();
        Closing += (_, _) => _inputHook.Dispose();
    }

    // ---------------- 初始化 ----------------

    private void ApplyWindowState()
    {
        var scale = Math.Clamp(_settings.Scale <= 0 ? 1.0 : _settings.Scale, 0.5, 2.0);
        Width = BaseWidth * scale;
        Height = BaseHeight * scale;
        Topmost = _settings.TopMost;

        var area = SystemParameters.WorkArea;
        Left = _settings.Left ?? (area.Right - Width - 40);
        Top = _settings.Top ?? (area.Bottom - Height - 20);
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        try
        {
            Web.DefaultBackgroundColor = System.Drawing.Color.Transparent;

            var userData = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "ChunZhiPet-Rebuild", "WebView2");
            Directory.CreateDirectory(userData);

            var env = await CoreWebView2Environment.CreateAsync(
                null, userData,
                new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required"));
            await Web.EnsureCoreWebView2Async(env);

            // 必须在 controller 就绪后再设一次，才会真正生效
            Web.DefaultBackgroundColor = System.Drawing.Color.Transparent;

            var core = Web.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreDevToolsEnabled = true;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;

            core.SetVirtualHostNameToFolderMapping(
                "app.local", App.AppRoot, CoreWebView2HostResourceAccessKind.Allow);
            core.WebMessageReceived += OnWebMessage;
            core.NavigationCompleted += (_, args) =>
                Log($"navigation completed: success={args.IsSuccess} status={args.WebErrorStatus} src={core.Source}");
            core.ProcessFailed += (_, args) =>
                Log($"webview process failed: {args.ProcessFailedKind}");

            _webReady = true;
            Web.Source = new Uri("https://app.local/web/index.html");
            Log($"navigate to {Web.Source}");

            ApplyClickThrough(_settings.ClickThrough);
            StartRightClickWatcher();
            StartCursorWatcher();
            if (_settings.EnableInputLink) StartInputHook();
        }
        catch (Exception ex)
        {
            Log("init failed: " + ex);
            MessageBox.Show($"WebView2 初始化失败：{ex.Message}\n\n请确认已安装 Microsoft Edge WebView2 运行时。",
                "白小豚桌宠 1.0 版", MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    // ---------------- 与前端通信 ----------------

    private void OnWebMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var root = doc.RootElement;
            if (!root.TryGetProperty("type", out var typeEl)) return;

            switch (typeEl.GetString())
            {
                case "ready":
                    SendInit();
                    break;
                case "dragStart":
                    _dragging = true;
                    _dragStartScreenX = root.GetProperty("x").GetDouble();
                    _dragStartScreenY = root.GetProperty("y").GetDouble();
                    _dragStartWinLeft = Left;
                    _dragStartWinTop = Top;
                    break;
                case "dragMove":
                    if (!_dragging) break;
                    var dpi = System.Windows.Media.VisualTreeHelper.GetDpi(this);
                    var dx = (root.GetProperty("x").GetDouble() - _dragStartScreenX) / dpi.DpiScaleX;
                    var dy = (root.GetProperty("y").GetDouble() - _dragStartScreenY) / dpi.DpiScaleY;
                    Left = _dragStartWinLeft + dx;
                    Top = _dragStartWinTop + dy;
                    break;
                case "dragEnd":
                    _dragging = false;
                    SavePosition();
                    break;
                case "menu":
                    Log("web asked for context menu");
                    ShowPetMenu();
                    break;
                case "outfit":
                    _settings.SkinId = root.GetProperty("skin").GetString() ?? _settings.SkinId;
                    _settings.OutfitId = root.GetProperty("outfit").GetString() ?? "";
                    _settings.Save();
                    break;
                case "quit":
                    Application.Current.Shutdown();
                    break;
                default:
                    Log($"unhandled web message: {typeEl.GetString()}");
                    break;
            }
        }
        catch { /* 前端消息异常不致命，直接忽略 */ }
    }

    private void SendInit()
    {
        var skins = SkinInfo.Scan(App.SkinsRoot);
        var payload = new
        {
            type = "init",
            skinId = _settings.SkinId,
            outfitId = _settings.OutfitId,
            scale = _settings.Scale,
            clickThrough = _settings.ClickThrough,
            inputLink = _settings.EnableInputLink,
            voiceLoop = _settings.LoopVoice,
            fishing = _settings.Fishing,
            skins = skins.Select(s => new
            {
                id = s.Id,
                name = s.Name,
                outfits = s.Outfits.Select(o => new { id = o.Id, name = o.Name })
            })
        };
        PostToWeb(payload);
    }

    public void PostToWeb(object payload)
    {
        if (!_webReady || Web.CoreWebView2 == null) return;
        Web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(payload));
    }

    // ---------------- 键鼠联动 ----------------

    private void StartInputHook()
    {
        _inputHook.Start();
        PostToWeb(new { type = "inputLink", on = _inputHook.Started });
    }

    private void OnGlobalInput(GlobalInputHook.InputEvent e)
    {
        PostToWeb(new { type = "input", evt = e.Type, code = e.Code, nx = e.Nx, ny = e.Ny });
    }

    public void SetInputLink(bool on)
    {
        _settings.EnableInputLink = on;
        _settings.Save();
        if (on) StartInputHook();
        else
        {
            _inputHook.Stop();
            PostToWeb(new { type = "inputLink", on = false });
        }
    }

    /// <summary>循环语音：三段音频按顺序循环，同时显示字幕</summary>
    public void SetVoiceLoop(bool on)
    {
        _settings.LoopVoice = on;
        _settings.Save();
        PostToWeb(new { type = "voiceLoop", on });
    }

    /// <summary>摸鱼模式：手动切换，进入时播一句摸鱼语音</summary>
    public void SetFishing(bool on)
    {
        _settings.Fishing = on;
        _settings.Save();
        PostToWeb(new { type = "fishing", on });
    }

    // ---------------- 对外操作（托盘菜单调用） ----------------

    public void SetScale(double scale)
    {
        _settings.Scale = Math.Clamp(scale, 0.5, 2.0);
        _settings.Save();

        Width = BaseWidth * _settings.Scale;
        Height = BaseHeight * _settings.Scale;

        PostToWeb(new { type = "scale", value = _settings.Scale });
    }

    public void ApplySkin(string skinId, string outfitId)
    {
        _settings.SkinId = skinId;
        _settings.OutfitId = outfitId;
        _settings.Save();
        PostToWeb(new { type = "outfit", skin = skinId, outfit = outfitId });
    }

    /// <summary>弹一张表情包贴纸（托盘菜单「表情包」调用，id 为空则随机）</summary>
    public void ShowSticker(string id = "")
    {
        PostToWeb(new { type = "sticker", id });
    }

    public void SetTopMost(bool on)
    {
        _settings.TopMost = on;
        _settings.Save();
        Topmost = on;
    }

    public void SetClickThrough(bool on)
    {
        _settings.ClickThrough = on;
        _settings.Save();
        ApplyClickThrough(on);
        PostToWeb(new { type = "passthrough", on });
    }

    public void HidePet()
    {
        _settings.Hidden = true;
        _settings.Save();
        PostToWeb(new { type = "visible", on = false });
        Hide();
    }

    public void ShowPet()
    {
        _settings.Hidden = false;
        _settings.Save();
        Show();
        Activate();
        Topmost = _settings.TopMost;
        PostToWeb(new { type = "visible", on = true });
    }

    public void ResetPosition()
    {
        var area = SystemParameters.WorkArea;
        Left = area.Right - Width - 40;
        Top = area.Bottom - Height - 20;
        SavePosition();
    }

    public void ReloadSkins()
    {
        PostToWeb(new { type = "reload" });
        SendInit();
    }

    private void ApplyClickThrough(bool on)
    {
        var hwnd = new WindowInteropHelper(this).Handle;
        if (hwnd == IntPtr.Zero) return;

        var ex = GetWindowLongPtr(hwnd, GWL_EXSTYLE).ToInt64();
        var target = on ? (ex | WS_EX_TRANSPARENT) : (ex & ~WS_EX_TRANSPARENT);
        SetWindowLongPtr(hwnd, GWL_EXSTYLE, new IntPtr(target));
        Log($"click-through={on} exStyle=0x{target:X}");
    }

    internal static void Log(string message)
    {
        try
        {
            var dir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "ChunZhiPet-Rebuild");
            Directory.CreateDirectory(dir);
            File.AppendAllText(Path.Combine(dir, "log.txt"),
                $"{DateTime.Now:yyyy-MM-dd HH:mm:ss}  {message}{Environment.NewLine}");
        }
        catch { }
    }

    /// <summary>
    /// 透明合成窗口里页面的 pointerleave 不一定派发，悬停语音需要可靠的“鼠标进来了/出去了”，
    /// 这里 80ms 轮询一次全局光标，换算成窗口内的归一化坐标推给前端，前端再做像素命中。
    /// </summary>
    private void StartCursorWatcher()
    {
        var timer = new System.Windows.Threading.DispatcherTimer
        {
            Interval = TimeSpan.FromMilliseconds(80)
        };
        timer.Tick += (_, _) =>
        {
            if (!_webReady || _settings.Hidden || _settings.ClickThrough) return;
            if (!GetCursorPos(out var point)) return;

            var hwnd = new WindowInteropHelper(this).Handle;
            if (hwnd == IntPtr.Zero || !GetWindowRect(hwnd, out var rect)) return;

            var w = Math.Max(1, rect.Right - rect.Left);
            var h = Math.Max(1, rect.Bottom - rect.Top);
            var inside = point.X >= rect.Left && point.X < rect.Right &&
                         point.Y >= rect.Top && point.Y < rect.Bottom;
            var nx = (point.X - rect.Left) / (double)w;
            var ny = (point.Y - rect.Top) / (double)h;

            if (inside == _cursorInside &&
                Math.Abs(nx - _lastCursorNx) < 0.002 &&
                Math.Abs(ny - _lastCursorNy) < 0.002)
            {
                return;
            }

            _cursorInside = inside;
            _lastCursorNx = nx;
            _lastCursorNy = ny;
            PostToWeb(new { type = "cursor", on = inside, nx, ny });
        };
        timer.Start();
    }

    private void ShowPetMenu()
    {
        App.CurrentTray?.ShowMenuAtCursor();
    }

    /// <summary>
    /// WebView2 拿到焦点后右键事件不会回传给 WPF，页面的 contextmenu 也可能被吞，
    /// 这里用一个低开销的轮询兜底：右键按下且光标在窗口内就弹菜单。
    /// </summary>
    private void StartRightClickWatcher()
    {
        var timer = new System.Windows.Threading.DispatcherTimer
        {
            Interval = TimeSpan.FromMilliseconds(70)
        };
        timer.Tick += (_, _) =>
        {
            if (_settings.ClickThrough) return;

            var down = (GetAsyncKeyState(VK_RBUTTON) & 0x8000) != 0;
            if (!down)
            {
                _rightButtonHeld = false;
                return;
            }
            if (_rightButtonHeld) return;
            _rightButtonHeld = true;

            if (!GetCursorPos(out var point)) return;
            var hwnd = new WindowInteropHelper(this).Handle;
            if (hwnd == IntPtr.Zero || !GetWindowRect(hwnd, out var rect)) return;
            var inside = point.X >= rect.Left && point.X <= rect.Right &&
                         point.Y >= rect.Top && point.Y <= rect.Bottom;
            if (!inside) return;

            Log("right-click menu (watcher)");
            ShowPetMenu();
        };
        timer.Start();
    }

    public void SavePosition()
    {
        if (double.IsNaN(Left) || double.IsNaN(Top)) return;
        _settings.Left = Left;
        _settings.Top = Top;
        _settings.Save();
    }
}