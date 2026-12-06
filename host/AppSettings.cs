using System.IO;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace ChunZhiPet;

/// <summary>桌宠持久化设置，落在 %LOCALAPPDATA%\ChunZhiPet-Rebuild\settings.json</summary>
public sealed class AppSettings
{
    public double? Left { get; set; }
    public double? Top { get; set; }
    public double Scale { get; set; } = 1.0;
    public string SkinId { get; set; } = "tjb";
    public string OutfitId { get; set; } = "home";
    public bool TopMost { get; set; } = true;
    public bool ClickThrough { get; set; } = false;
    public bool Hidden { get; set; } = false;

    /// <summary>键鼠联动：全局钩子把真实键盘/鼠标事件映射到桌宠的等距键盘</summary>
    public bool EnableInputLink { get; set; } = true;

    /// <summary>循环语音：皮肤里配置的多段音频按顺序循环播放，同时显示对应文字</summary>
    public bool LoopVoice { get; set; } = true;

    /// <summary>摸鱼模式：手动切换，进入时单独播一句摸鱼语音，循环语音先歇着</summary>
    public bool Fishing { get; set; } = false;

    [JsonIgnore]
    public static string FilePath
    {
        get
        {
            var dir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "ChunZhiPet-Rebuild");
            Directory.CreateDirectory(dir);
            return Path.Combine(dir, "settings.json");
        }
    }

    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        WriteIndented = true,
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    public static AppSettings Load()
    {
        try
        {
            if (File.Exists(FilePath))
            {
                var json = File.ReadAllText(FilePath);
                var s = JsonSerializer.Deserialize<AppSettings>(json, JsonOpts);
                if (s != null) return s;
            }
        }
        catch { /* 配置损坏时回落默认值 */ }
        return new AppSettings();
    }

    public void Save()
    {
        try
        {
            File.WriteAllText(FilePath, JsonSerializer.Serialize(this, JsonOpts));
        }
        catch { /* 忽略写入失败，不阻塞使用 */ }
    }
}