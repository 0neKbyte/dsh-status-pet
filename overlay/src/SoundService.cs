using System;
using System.Collections.Generic;
using System.IO;
using System.Windows.Media;

namespace StatusPet;

/// <summary>用 WPF MediaPlayer 播放内置 WAV 提示音；主音量只作用于桌宠自己。</summary>
public class SoundService
{
    private readonly string dir = Path.Combine(AppContext.BaseDirectory, "assets", "sounds");
    private readonly Dictionary<string, MediaPlayer> players = new();

    public void Play(string kind, int volume)
    {
        if (string.IsNullOrWhiteSpace(kind) || volume <= 0) return;
        try
        {
            var path = Path.Combine(dir, kind + ".wav");
            if (!File.Exists(path)) return;
            if (!players.TryGetValue(kind, out var p))
            {
                p = new MediaPlayer();
                p.Open(new Uri(path, UriKind.Absolute));
                p.MediaEnded += (_, _) => { try { p.Stop(); } catch { } };
                players[kind] = p;
            }
            p.Stop();
            p.Volume = Math.Clamp(volume / 100.0, 0.0, 1.0);
            p.Position = TimeSpan.Zero;
            p.Play();
        }
        catch { /* 没声卡 / 解码失败不应影响桌宠显示 */ }
    }
}
