using System;
using System.Collections.Generic;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using System.Windows.Media.Effects;
using System.Windows.Shapes;

namespace StatusPet;

/// <summary>点一下鲸鱼娘后，在她上方出现的小选择面板：挑一条对话，让她按需总结。</summary>
public class SummaryPanel : UserControl
{
    private readonly PetWindow pet;
    private readonly StackPanel rows = new() { Orientation = Orientation.Vertical };
    private Button replayButton;
    private string signature = "";
    private const string FontName = "Microsoft YaHei UI";
    private static readonly Brush Ink = Hex("#1E293B");
    private static readonly Brush Muted = Hex("#5B6B82");
    private static readonly Brush PageBg = Hex("#F3F7FF");
    private static readonly Brush White = Hex("#FFFFFF");

    public SummaryPanel(PetWindow pet)
    {
        this.pet = pet;
        FontFamily = new FontFamily(FontName);
        Foreground = Ink;
        UseLayoutRounding = true;
        SnapsToDevicePixels = true;
        Content = Build();
        Refresh(pet.GetSnapshot());
    }

    private static SolidColorBrush Hex(string hex)
    {
        var b = (SolidColorBrush)new BrushConverter().ConvertFromString(hex);
        b.Freeze();
        return b;
    }

    private static DropShadowEffect FlatShadow() => new() { ShadowDepth = 2, Direction = 270, Color = Color.FromRgb(30, 58, 138), Opacity = 0.12, BlurRadius = 0.01 };

    private static Button RoundedButton(string text, string bgHex, string fgHex, RoutedEventHandler click, double paddingX = 12)
    {
        var b = new Button
        {
            Content = text, Foreground = Hex(fgHex), Background = Hex(bgHex), BorderThickness = new Thickness(0),
            Padding = new Thickness(paddingX, 5, paddingX, 6), FontSize = 12, FontWeight = FontWeights.SemiBold,
            FontFamily = new FontFamily(FontName), Cursor = System.Windows.Input.Cursors.Hand, FocusVisualStyle = null,
        };
        var tpl = new ControlTemplate(typeof(Button));
        var border = new FrameworkElementFactory(typeof(Border));
        border.SetValue(Border.CornerRadiusProperty, new CornerRadius(8));
        border.SetValue(Border.BackgroundProperty, new TemplateBindingExtension(BackgroundProperty));
        border.SetValue(Border.PaddingProperty, new TemplateBindingExtension(PaddingProperty));
        var cp = new FrameworkElementFactory(typeof(ContentPresenter));
        cp.SetValue(HorizontalAlignmentProperty, HorizontalAlignment.Center);
        cp.SetValue(VerticalAlignmentProperty, VerticalAlignment.Center);
        border.AppendChild(cp);
        tpl.VisualTree = border;
        b.Template = tpl;
        b.Click += click;
        return b;
    }

    private ScrollViewer listScroll;

    private UIElement Build()
    {
        var panel = new StackPanel { Orientation = Orientation.Vertical };
        var header = new DockPanel();
        var tag = new Border { Background = Hex("#E0E7FF"), CornerRadius = new CornerRadius(8), Padding = new Thickness(7, 2, 7, 3), VerticalAlignment = VerticalAlignment.Center };
        tag.Child = new TextBlock { Text = "AI 按需", Foreground = Hex("#4338CA"), FontSize = 11, FontWeight = FontWeights.SemiBold };
        DockPanel.SetDock(tag, Dock.Right);
        header.Children.Add(tag);
        header.Children.Add(new TextBlock { Text = "想让小鲸鱼总结哪条对话？", Foreground = Ink, FontSize = 15, FontWeight = FontWeights.Bold });
        panel.Children.Add(header);
        panel.Children.Add(new TextBlock
        {
            Text = "点一条对话的「总结这条」，她会读最近的片段用几句话告诉你它在忙什么、做到哪。不总结就点空白处，或再点一下小鲸鱼。",
            Foreground = Muted, FontSize = 11.5, TextWrapping = TextWrapping.Wrap, LineHeight = 18.5, Margin = new Thickness(0, 7, 0, 0),
        });
        listScroll = new ScrollViewer
        {
            MaxHeight = 270, MinHeight = 60, VerticalScrollBarVisibility = ScrollBarVisibility.Auto, HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled,
            Margin = new Thickness(0, 10, 0, 0), Content = rows,
        };
        panel.Children.Add(listScroll);
        var footer = new StackPanel { Orientation = Orientation.Vertical, Margin = new Thickness(0, 10, 0, 0) };
        footer.Children.Add(new TextBlock { Text = "按次消耗少量 token · 结果会显示在气泡里", Foreground = Muted, FontSize = 11, TextWrapping = TextWrapping.Wrap });
        var btnRow = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right, Margin = new Thickness(0, 8, 0, 0) };
        replayButton = RoundedButton("重播上一条总结", "#E0E7FF", "#3730A3", (_, _) => pet.ReplayLastSummary(), 12);
        replayButton.Margin = new Thickness(0, 0, 8, 0);
        var no = RoundedButton("先不总结", "#E8F0FF", "#3156D3", (_, _) => pet.ClosePanel());
        btnRow.Children.Add(replayButton);
        btnRow.Children.Add(no);
        footer.Children.Add(btnRow);
        panel.Children.Add(footer);
        return new Border
        {
            Width = 430, Background = PageBg, CornerRadius = new CornerRadius(18), BorderBrush = Hex("#C7D7FE"), BorderThickness = new Thickness(1.5),
            Padding = new Thickness(14, 13, 14, 13), Effect = FlatShadow(), Child = panel, SnapsToDevicePixels = true,
        };
    }

    public void OnSnapshot(Snapshot s)
    {
        try { Refresh(s); } catch { }
    }

    private static string StateLabel(string state) => state switch
    {
        "thinking" => "正在思考",
        "working" => "正在执行工具",
        "waiting_approval" => "等你审批",
        "waiting_question" => "等你回答",
        "done" => "刚完成",
        "error" => "出错了",
        "stopped" => "已停止",
        _ => "空闲中",
    };

    private static string ColorFor(string state) => state switch
    {
        "thinking" => "#6366F1", "working" => "#0EA5E9", "waiting_approval" => "#F97316", "waiting_question" => "#8B5CF6",
        "done" => "#10B981", "error" => "#EF4444", "stopped" => "#64748B", _ => "#94A3B8",
    };

    private static string BorderFor(string state) => state switch
    {
        "thinking" => "#C7D2FE", "working" => "#BAE6FD", "waiting_approval" => "#FDBA74", "waiting_question" => "#DDD6FE",
        "done" => "#A7F3D0", "error" => "#FCA5A5", "stopped" => "#CBD5E1", _ => "#E2E8F0",
    };

    private void Refresh(Snapshot s)
    {
        try
        {
            if (replayButton != null)
            {
                bool has = pet.HasLastSummary;
                replayButton.IsEnabled = has;
                replayButton.Opacity = has ? 1.0 : 0.42;
                replayButton.ToolTip = has ? "重新显示上一条总结（本地回放，不再调用模型、不花 token）：" + pet.LastSummaryTitle : "还没有可以重播的总结";
            }
        }
        catch { }
        var choices = s?.Choices ?? new List<Choice>();
        var ordered = choices.OrderByDescending(c => c.Active).ThenBy(c => c.State == "waiting_approval" ? 0 : c.State == "waiting_question" ? 1 : c.Active ? 2 : 3).ThenBy(c => c.Title).ToList();
        string sig = string.Join("|", ordered.Select(c => c.Id + ":" + c.Title + ":" + c.State + ":" + c.Active));
        if (sig == signature) return;
        signature = sig;
        rows.Children.Clear();
        if (ordered.Count == 0)
        {
            rows.Children.Add(new TextBlock { Text = "现在还没有发现任何对话。先在 DSH 里发一条消息吧。", Foreground = Muted, FontSize = 12.5, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(2, 10, 2, 10) });
            return;
        }
        foreach (var c in ordered)
        {
            var choice = c;
            var dot = new Ellipse { Width = 9, Height = 9, Fill = Hex(ColorFor(choice.State)), VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(0, 5, 8, 0) };
            var btn = RoundedButton("总结这条", "#4263EB", "#FFFFFF", (_, _) => pet.RequestConversationSummary(choice.Id, choice.Title), 11);
            btn.VerticalAlignment = VerticalAlignment.Center;
            var title = new TextBlock { Text = choice.Title, Foreground = Ink, FontSize = 12.5, FontWeight = FontWeights.SemiBold, TextTrimming = TextTrimming.CharacterEllipsis, TextWrapping = TextWrapping.NoWrap, FontFamily = new FontFamily(FontName) };
            string status = StateLabel(choice.State);
            if (choice.State == "done" || choice.State == "error" || choice.State == "stopped") status = "最近" + status;
            var sub = new TextBlock { Text = status, Foreground = Hex(ColorFor(choice.State)), FontSize = 11, Margin = new Thickness(0, 2, 0, 0), FontFamily = new FontFamily(FontName) };
            var texts = new StackPanel { Orientation = Orientation.Vertical, Margin = new Thickness(0, 0, 8, 0) };
            texts.Children.Add(title);
            texts.Children.Add(sub);
            var dock = new DockPanel();
            DockPanel.SetDock(dot, Dock.Left);
            DockPanel.SetDock(btn, Dock.Right);
            dock.Children.Add(dot);
            dock.Children.Add(btn);
            dock.Children.Add(texts);
            var row = new Border
            {
                Background = White, CornerRadius = new CornerRadius(12), BorderBrush = Hex(BorderFor(choice.State)), BorderThickness = new Thickness(1.3),
                Padding = new Thickness(10, 7, 8, 8), Margin = new Thickness(0, 0, 0, 6), Child = dock,
                Effect = new DropShadowEffect { ShadowDepth = 1.5, Direction = 270, Color = Color.FromRgb(30, 58, 138), Opacity = 0.08, BlurRadius = 0.01 },
            };
            rows.Children.Add(row);
        }
    }
}
