using System.Collections.Generic;

namespace StatusPet;

// ---------- 与 Host 的 config.json 一一对应 ----------
public class EventFlags
{
    public bool Approval { get; set; } = true;
    public bool Question { get; set; } = true;
    public bool Done { get; set; } = true;
    public bool Error { get; set; } = true;
    public bool Progress { get; set; } = true;
}

public class EventSeconds
{
    public int Approval { get; set; } = 18;
    public int Question { get; set; } = 18;
    public int Done { get; set; } = 14;
    public int Error { get; set; } = 14;
    public int Progress { get; set; } = 10;
}

public class TrackingConfig
{
    public string Mode { get; set; } = "rotate";
    public string FixedId { get; set; } = "";
}

public class ReportConfig
{
    public int IntervalMin { get; set; } = 3;
}

public class EtaConfig
{
    public string Mode { get; set; } = "local";
}

public class AiSummaryConfig
{
    public bool Enabled { get; set; } = false;
    public string Provider { get; set; } = "";
    public string Model { get; set; } = "";
}

public class SoundConfig
{
    public bool Enabled { get; set; } = true;
    public int Volume { get; set; } = 65;
    public EventFlags Events { get; set; } = new();
}

public class BubbleConfig
{
    public EventFlags Events { get; set; } = new();
    public EventSeconds Seconds { get; set; } = new();
}

public class TextsConfig
{
    public string Approval { get; set; } = "审批来啦！「{title}」正在等你批准：{tool}。{reason}回来 DSH 看一趟吧～";
    public string Question { get; set; } = "「{title}」有个问题想问你：{question}";
    public string Done { get; set; } = "「{title}」搞定啦，用时 {duration}，可以回来验收了～";
    public string Error { get; set; } = "呜…「{title}」出错了：{error}。回来看看吧";
    public string Progress { get; set; } = "「{title}」{doing}，已用 {elapsed}。{eta}";
}

public class UiConfig
{
    public int Size { get; set; } = 132;
    public double? X { get; set; }
    public double? Y { get; set; }
    public bool Hidden { get; set; } = false;
    public bool Snap { get; set; } = true;
    public int RestAfterSec { get; set; } = 20;
}

public class Config
{
    public int Version { get; set; } = 1;
    public bool Enabled { get; set; } = true;
    public TrackingConfig Tracking { get; set; } = new();
    public ReportConfig Report { get; set; } = new();
    public EtaConfig Eta { get; set; } = new();
    public AiSummaryConfig AiSummary { get; set; } = new();
    public SoundConfig Sound { get; set; } = new();
    public BubbleConfig Bubble { get; set; } = new();
    public TextsConfig Texts { get; set; } = new();
    public UiConfig Ui { get; set; } = new();
}

// ---------- Host 的 /state 快照 ----------
public class PendingApproval
{
    public string ToolName { get; set; } = "";
    public string ToolLabel { get; set; } = "";
    public string Reason { get; set; } = "";
    public long Since { get; set; }
}

public class PendingQuestion
{
    public string Text { get; set; } = "";
    public long Since { get; set; }
}

public class SessionView
{
    public string Id { get; set; } = "";
    public string Title { get; set; } = "";
    public string State { get; set; } = "idle";
    public string Activity { get; set; } = "";
    public string TimeText { get; set; } = "";
    public string EtaText { get; set; } = "";
    public bool Active { get; set; }
    public bool Running { get; set; }
    public PendingApproval PendingApproval { get; set; }
    public PendingQuestion PendingQuestion { get; set; }
    public long UpdatedAt { get; set; }
}

public class Notif
{
    public long Seq { get; set; }
    public string Kind { get; set; } = "";
    public string SessionId { get; set; } = "";
    public string Title { get; set; } = "";
    public string Text { get; set; } = "";
    public string Sound { get; set; }
    public bool Bubble { get; set; }
    public bool Persistent { get; set; }
    public long CreatedAt { get; set; }
}

public class Choice
{
    public string Id { get; set; } = "";
    public string Title { get; set; } = "";
    public string State { get; set; } = "idle";
    public bool Active { get; set; }
}

public class AiUsage
{
    public long Calls { get; set; }
    public long InputTokens { get; set; }
    public long OutputTokens { get; set; }
}

public class Snapshot
{
    public bool Ok { get; set; }
    public string Version { get; set; } = "";
    public long ServerTime { get; set; }
    public long MaxNotifSeq { get; set; }
    public string Mode { get; set; } = "rotate";
    public string SpotlightId { get; set; }
    public Config Config { get; set; }
    public List<SessionView> Sessions { get; set; } = new();
    public List<Notif> Notifications { get; set; } = new();
    public List<Choice> Choices { get; set; } = new();
    public AiUsage AiUsage { get; set; } = new();
    public LastSummaryInfo LastSummary { get; set; }
    public OverlayCommand Command { get; set; }
}

public class OverlayCommand
{
    public long Seq { get; set; }
    public string Type { get; set; } = "";
}

public class LastSummaryInfo
{
    public long Seq { get; set; }
    public string SessionId { get; set; } = "";
    public string Title { get; set; } = "";
    public string Text { get; set; } = "";
    public long CreatedAt { get; set; }
}
