using System;
using System.IO;
using System.Net.Http;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace StatusPet;

/// <summary>只和本机 127.0.0.1 上由 Host 插件开的状态源说话；端口与一次性 token 在 runtime.json。</summary>
public class ApiClient
{
    public static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    private static readonly JsonSerializerOptions CompactOpts = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
    };

    private readonly HttpClient http = new() { Timeout = TimeSpan.FromMilliseconds(1600) };
    private readonly string dir;
    private string baseUrl;
    private string token;
    private string helloKey;
    private int failures;
    private readonly object saveLock = new();
    private string pendingConfigJson;
    private bool saveWorkerRunning;

    public ApiClient(string dir)
    {
        this.dir = dir;
    }

    public string RuntimeFile => Path.Combine(dir, "runtime.json");
    public string ConfigFile => Path.Combine(dir, "config.json");
    public bool Online => failures < 10;

    public Config LoadLocalConfig()
    {
        try
        {
            if (File.Exists(ConfigFile))
                return JsonSerializer.Deserialize<Config>(File.ReadAllText(ConfigFile, Encoding.UTF8), CompactOpts) ?? new Config();
        }
        catch { }
        return new Config();
    }

    public void SaveConfig(Config cfg)
    {
        // 桌宠进程只负责把配置交给 Host（它擅长原子写盘）；自己不再直接改 ~/.dsh 下的文件。
        // 用“只保留最新一份”的后台队列串行发送，滑杆快速拖动时也不会旧值覆盖新值。
        string json;
        try { json = JsonSerializer.Serialize(cfg, JsonOpts); } catch { return; }
        lock (saveLock)
        {
            pendingConfigJson = json;
            if (saveWorkerRunning) return;
            saveWorkerRunning = true;
        }
        _ = Task.Run(FlushConfigLoopAsync);
    }

    private async Task FlushConfigLoopAsync()
    {
        while (true)
        {
            string json;
            lock (saveLock)
            {
                json = pendingConfigJson;
                pendingConfigJson = null;
                if (json == null) { saveWorkerRunning = false; return; }
            }
            bool ok = false;
            try
            {
                if (!string.IsNullOrEmpty(baseUrl) && !string.IsNullOrEmpty(token))
                {
                    var portal = baseUrl.Replace("/state?token=", "/config?token=");
                    var resp = await http.PostAsync(portal, new StringContent(json, Encoding.UTF8, "application/json")).ConfigureAwait(false);
                    ok = resp.IsSuccessStatusCode;
                }
            }
            catch { ok = false; }
            if (!ok)
            {
                await Task.Delay(140).ConfigureAwait(false);
                lock (saveLock) { if (pendingConfigJson == null) pendingConfigJson = json; }
            }
            await Task.Delay(8).ConfigureAwait(false);
        }
    }

    private bool ReadRuntime(out string url, out string tok)
    {
        url = baseUrl; tok = token;
        try
        {
            var text = File.ReadAllText(RuntimeFile, Encoding.UTF8);
            using var doc = JsonDocument.Parse(text);
            var root = doc.RootElement;
            var port = root.GetProperty("port").GetInt32();
            var t = root.GetProperty("token").GetString();
            if (port <= 0 || string.IsNullOrEmpty(t)) return false;
            url = "http://127.0.0.1:" + port + "/state?token=" + t;
            tok = t;
            baseUrl = url; token = t;
            return true;
        }
        catch
        {
            return !string.IsNullOrEmpty(url) && !string.IsNullOrEmpty(tok);
        }
    }

    public async Task<Snapshot> FetchAsync()
    {
        try
        {
            if (!ReadRuntime(out var url, out var tok)) { failures++; return null; }
            var resp = await http.GetAsync(url).ConfigureAwait(false);
            resp.EnsureSuccessStatusCode();
            var text = await resp.Content.ReadAsStringAsync().ConfigureAwait(false);
            var snap = JsonSerializer.Deserialize<Snapshot>(text, CompactOpts);
            if (snap == null || !snap.Ok) { failures++; return null; }
            failures = 0;
            var key = url;
            if (helloKey != key)
            {
                var portal = url.Replace("/state?token=", "/hello?token=");
                var body = new StringContent("{\"pid\":" + Environment.ProcessId + "}", Encoding.UTF8, "application/json");
                await http.PostAsync(portal, body).ConfigureAwait(false);
                helloKey = key;
            }
            return snap;
        }
        catch
        {
            failures++;
            return null;
        }
    }

    public async Task QuitAsync()
    {
        try
        {
            if (string.IsNullOrEmpty(baseUrl) || string.IsNullOrEmpty(token)) return;
            var portal = baseUrl.Replace("/state?token=", "/exit?token=");
            await http.PostAsync(portal, new StringContent("{}", Encoding.UTF8, "application/json")).ConfigureAwait(false);
        }
        catch { }
    }

    /// <summary>请 Host 对指定会话按需生成一条 AI 总结；结果通过 /state 的 notifications 回来。</summary>
    public async Task<bool> RequestSummaryAsync(string sessionId)
    {
        try
        {
            if (string.IsNullOrEmpty(baseUrl) || string.IsNullOrEmpty(token) || string.IsNullOrEmpty(sessionId)) return false;
            var portal = baseUrl.Replace("/state?token=", "/summary?token=");
            var body = new StringContent("{\"sessionId\":\"" + sessionId.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"}", Encoding.UTF8, "application/json");
            var resp = await http.PostAsync(portal, body).ConfigureAwait(false);
            return resp.IsSuccessStatusCode;
        }
        catch { return false; }
    }
}
