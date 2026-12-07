using System.Diagnostics;
using System.Windows.Forms;
using Microsoft.Win32;

namespace ChunZhiPet;

/// <summary>托盘图标 + 右键菜单（托盘和桌宠右键共用同一套菜单）</summary>
public sealed class TrayController : IDisposable
{
    private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string RunName = "ChunZhiPetRebuild";

    private readonly PetWindow _pet;
    private readonly AppSettings _settings;
    private NotifyIcon? _icon;
    private ContextMenuStrip? _menu;

    public TrayController(PetWindow pet, AppSettings settings)
    {
        _pet = pet;
        _settings = settings;
    }

    public void Attach()
    {
        _menu = BuildMenu();

        _icon = new NotifyIcon
        {
            Text = "白小豚桌宠 1.0 版",
            Icon = LoadTrayIcon(),
            ContextMenuStrip = _menu,
            Visible = true
        };
        _icon.DoubleClick += (_, _) =>
        {
            if (_settings.Hidden) _pet.ShowPet();
            else _pet.HidePet();
        };
    }

    private static System.Drawing.Icon LoadTrayIcon()
    {
        try
        {
            var icoPath = System.IO.Path.Combine(App.AppRoot, "web", "icon.ico");
            if (System.IO.File.Exists(icoPath))
                return new System.Drawing.Icon(icoPath);
        }
        catch { }
        return System.Drawing.SystemIcons.Application;
    }

    public void ShowMenuAtCursor()
    {
        _menu ??= BuildMenu();
        _menu.Show(Cursor.Position);
    }

    private ContextMenuStrip BuildMenu()
    {
        var menu = new ContextMenuStrip { ShowImageMargin = false };

        var showItem = new ToolStripMenuItem("显示桌宠", null, (_, _) => _pet.ShowPet());
        var hideItem = new ToolStripMenuItem("隐藏桌宠", null, (_, _) => _pet.HidePet());
        menu.Items.Add(showItem);
        menu.Items.Add(hideItem);
        menu.Items.Add(new ToolStripSeparator());

        var topItem = new ToolStripMenuItem("窗口置顶") { Checked = _settings.TopMost, CheckOnClick = true };
        topItem.Click += (_, _) => _pet.SetTopMost(topItem.Checked);
        menu.Items.Add(topItem);

        var throughItem = new ToolStripMenuItem("点击穿透（鼠标穿过桌宠）") { Checked = _settings.ClickThrough, CheckOnClick = true };
        throughItem.Click += (_, _) => _pet.SetClickThrough(throughItem.Checked);
        menu.Items.Add(throughItem);

        var inputItem = new ToolStripMenuItem("键鼠联动（实时敲键盘 / 动鼠标）")
        {
            Checked = _settings.EnableInputLink,
            CheckOnClick = true
        };
        inputItem.Click += (_, _) => _pet.SetInputLink(inputItem.Checked);
        menu.Items.Add(inputItem);

        var voiceItem = new ToolStripMenuItem("悬停语音（鼠标移上去说一句 + 字幕）")
        {
            Checked = _settings.LoopVoice,
            CheckOnClick = true
        };
        voiceItem.Click += (_, _) => _pet.SetVoiceLoop(voiceItem.Checked);
        menu.Items.Add(voiceItem);

        var fishItem = new ToolStripMenuItem("摸鱼模式（手动切换，播一句语音）")
        {
            Checked = _settings.Fishing,
            CheckOnClick = true
        };
        fishItem.Click += (_, _) => _pet.SetFishing(fishItem.Checked);
        menu.Items.Add(fishItem);

        var scaleMenu = new ToolStripMenuItem("缩放");
        foreach (var pct in new[] { 0.5, 0.75, 1.0, 1.25, 1.5, 2.0 })
        {
            var item = new ToolStripMenuItem($"{pct * 100:0}%") { Checked = Math.Abs(_settings.Scale - pct) < 0.01 };
            item.Click += (_, _) => { _pet.SetScale(pct); RebuildMenu(); };
            scaleMenu.DropDownItems.Add(item);
        }
        menu.Items.Add(scaleMenu);

        var skinMenu = BuildSkinMenu();
        menu.Items.Add(skinMenu);

        var stickerMenu = BuildStickerMenu();
        if (stickerMenu.DropDownItems.Count > 0) menu.Items.Add(stickerMenu);

        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add(new ToolStripMenuItem("回到右下角", null, (_, _) => _pet.ResetPosition()));

        var autoStart = new ToolStripMenuItem("开机自启") { Checked = IsAutoStartEnabled(), CheckOnClick = true };
        autoStart.Click += (_, _) => SetAutoStart(autoStart.Checked);
        menu.Items.Add(autoStart);

        menu.Items.Add(new ToolStripMenuItem("打开皮肤目录", null, (_, _) =>
        {
            try { Process.Start(new ProcessStartInfo("explorer.exe", $"\"{App.SkinsRoot}\"") { UseShellExecute = true }); }
            catch { }
        }));

        menu.Items.Add(new ToolStripMenuItem("重新加载皮肤", null, (_, _) => _pet.ReloadSkins()));

        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add(new ToolStripMenuItem("退出", null, (_, _) => System.Windows.Application.Current.Shutdown()));

        menu.Opening += (_, _) =>
        {
            showItem.Enabled = _settings.Hidden;
            hideItem.Enabled = !_settings.Hidden;
            topItem.Checked = _settings.TopMost;
            throughItem.Checked = _settings.ClickThrough;
            inputItem.Checked = _settings.EnableInputLink;
            voiceItem.Checked = _settings.LoopVoice;
            fishItem.Checked = _settings.Fishing;
            autoStart.Checked = IsAutoStartEnabled();
        };

        return menu;
    }

    private ToolStripMenuItem BuildSkinMenu()
    {
        var skinMenu = new ToolStripMenuItem("角色与换装");
        var skins = SkinInfo.Scan(App.SkinsRoot);

        if (skins.Count == 0)
        {
            skinMenu.DropDownItems.Add(new ToolStripMenuItem("（skins 目录为空）") { Enabled = false });
            return skinMenu;
        }

        foreach (var skin in skins)
        {
            // 不再按皮肤分一层子菜单：所有形象直接平铺在「角色与换装」下
            // 多套皮肤之间用分隔线隔开，皮肤名作为不可点的小标题
            if (skin.Outfits.Count == 0)
            {
                var only = new ToolStripMenuItem(skin.Name)
                {
                    Checked = _settings.SkinId == skin.Id
                };
                var capturedSkin0 = skin.Id;
                only.Click += (_, _) => { _pet.ApplySkin(capturedSkin0, ""); RebuildMenu(); };
                skinMenu.DropDownItems.Add(only);
                continue;
            }

            if (skinMenu.DropDownItems.Count > 0)
            {
                skinMenu.DropDownItems.Add(new ToolStripSeparator());
                if (skins.Count > 1)
                {
                    skinMenu.DropDownItems.Add(new ToolStripMenuItem(skin.Name) { Enabled = false });
                }
            }

            foreach (var outfit in skin.Outfits)
            {
                var label = string.IsNullOrWhiteSpace(outfit.Name) ? outfit.Id : outfit.Name;
                var item = new ToolStripMenuItem(label)
                {
                    Checked = _settings.SkinId == skin.Id && _settings.OutfitId == outfit.Id
                };
                var capturedSkin = skin.Id;
                var capturedOutfit = outfit.Id;
                item.Click += (_, _) => { _pet.ApplySkin(capturedSkin, capturedOutfit); RebuildMenu(); };
                skinMenu.DropDownItems.Add(item);
            }
        }

        return skinMenu;
    }

    /// <summary>表情包菜单：列出当前皮肤 manifest 里的 stickers，点一下弹一张</summary>
    private ToolStripMenuItem BuildStickerMenu()
    {
        var stickerMenu = new ToolStripMenuItem("表情包");

        var skin = SkinInfo.Scan(App.SkinsRoot).FirstOrDefault(s => s.Id == _settings.SkinId)
                   ?? SkinInfo.Scan(App.SkinsRoot).FirstOrDefault(s => s.Stickers.Count > 0);

        var stickers = skin?.Stickers ?? new List<SkinInfo.StickerInfo>();
        if (stickers.Count == 0) return stickerMenu;

        var randomItem = new ToolStripMenuItem("随机来一张", null, (_, _) => _pet.ShowSticker(""));
        stickerMenu.DropDownItems.Add(randomItem);
        stickerMenu.DropDownItems.Add(new ToolStripSeparator());

        foreach (var sticker in stickers)
        {
            var label = string.IsNullOrWhiteSpace(sticker.Label) ? sticker.Id : sticker.Label;
            var captured = sticker.Id;
            stickerMenu.DropDownItems.Add(new ToolStripMenuItem(label, null, (_, _) => _pet.ShowSticker(captured)));
        }

        return stickerMenu;
    }

    private void RebuildMenu()
    {
        var old = _menu;
        _menu = BuildMenu();
        if (_icon != null) _icon.ContextMenuStrip = _menu;
        old?.Dispose();
    }

    // ---------------- 开机自启 ----------------

    private static bool IsAutoStartEnabled()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunKey, false);
            return key?.GetValue(RunName) != null;
        }
        catch { return false; }
    }

    private static void SetAutoStart(bool on)
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunKey, true);
            if (key == null) return;
            if (on)
            {
                var exe = Environment.ProcessPath ?? "";
                key.SetValue(RunName, $"\"{exe}\"");
            }
            else
            {
                key.DeleteValue(RunName, false);
            }
        }
        catch { }
    }

    public void Dispose()
    {
        if (_icon != null)
        {
            _icon.Visible = false;
            _icon.Dispose();
        }
        _menu?.Dispose();
    }
}