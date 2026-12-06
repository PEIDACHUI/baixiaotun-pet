using System.IO;
using System.Text.Json;

namespace ChunZhiPet;

/// <summary>皮肤清单：skins/&lt;id&gt;/manifest.json</summary>
public sealed class SkinInfo
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public string Dir { get; set; } = "";
    public List<OutfitInfo> Outfits { get; set; } = new();

    public sealed class OutfitInfo
    {
        public string Id { get; set; } = "";
        public string Name { get; set; } = "";
    }

    private static readonly JsonSerializerOptions Opts = new()
    {
        PropertyNameCaseInsensitive = true
    };

    /// <summary>扫描 skins 目录，读不到清单的目录直接跳过。</summary>
    public static List<SkinInfo> Scan(string skinsRoot)
    {
        var list = new List<SkinInfo>();
        if (!Directory.Exists(skinsRoot)) return list;

        foreach (var dir in Directory.GetDirectories(skinsRoot))
        {
            var manifestPath = Path.Combine(dir, "manifest.json");
            if (!File.Exists(manifestPath)) continue;
            try
            {
                using var doc = JsonDocument.Parse(File.ReadAllText(manifestPath));
                var root = doc.RootElement;
                var skin = new SkinInfo
                {
                    Id = root.TryGetProperty("id", out var id) ? id.GetString() ?? Path.GetFileName(dir) : Path.GetFileName(dir),
                    Name = root.TryGetProperty("name", out var name) ? name.GetString() ?? Path.GetFileName(dir) : Path.GetFileName(dir),
                    Dir = dir
                };
                if (root.TryGetProperty("outfits", out var outfits) && outfits.ValueKind == JsonValueKind.Array)
                {
                    foreach (var o in outfits.EnumerateArray())
                    {
                        skin.Outfits.Add(new OutfitInfo
                        {
                            Id = o.TryGetProperty("id", out var oid) ? oid.GetString() ?? "" : "",
                            Name = o.TryGetProperty("name", out var onm) ? onm.GetString() ?? "" : ""
                        });
                    }
                }
                list.Add(skin);
            }
            catch { /* 单个皮肤坏掉不影响其它皮肤 */ }
        }

        return list;
    }
}