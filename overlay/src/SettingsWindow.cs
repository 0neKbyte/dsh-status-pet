using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using System.Windows.Media.Effects;
using System.Windows.Threading;

namespace StatusPet;

/// <summary>
/// 右键菜单 / 托盘打开的内嵌悬浮设置面板。
/// 缩放方式：不使用 LayoutTransform（会把文字位图化发糊），而是在松手后按新比例重建一份原生尺寸的面板
/// （字号、宽高、内边距都取整到像素/半磅），所以任何尺寸下文字都是原生清晰渲染。
/// </summary>
public class SettingsPanel : UserControl
{
    private readonly PetWindow pet;
    private Config draft;
    private bool loading = true;
    private bool disposed;
    private double uiScale = 1;
    private double pendingScale = -1;
    private bool pendingRebuild;
    private readonly DispatcherTimer textDebounce;
    private readonly DispatcherTimer panelScaleTimer;
    private readonly Dictionary<string, TextBox> textBoxes = new();
    private readonly string[] eventKinds = { "approval", "question", "done", "error", "progress" };
    private static readonly Dictionary<string, string> DefaultTexts = new()
    {
        ["approval"] = "审批来啦！「{title}」正在等你批准：{tool}。{reason}回来 DSH 看一趟吧～",
        ["question"] = "「{title}」有个问题想问你：{question}",
        ["done"] = "「{title}」搞定啦，用时 {duration}，可以回来验收了～",
        ["error"] = "呜…「{title}」出错了：{error}。回来看看吧",
        ["progress"] = "「{title}」{doing}，已用 {elapsed}。{eta}",
    };

    private TabControl tabs;
    private TextBlock sizeValue, intervalValue, volumeValue, rotationHint, aiUsageText;
    private ComboBox modeBox, fixedBox, etaBox;
    private CheckBox snapBox, aiBox, soundEnabledBox;
    private Slider sizeSlider, intervalSlider, volumeSlider;
    private string choicesSignature = "";
    private string lastUsage = "", lastHint = "";

    private const string FontName = "Microsoft YaHei UI";
    private static readonly Brush Ink = Hex("#1E293B");
    private static readonly Brush Muted = Hex("#5B6B82");
    private static readonly Brush PageBg = Hex("#F3F7FF");
    private static readonly Brush White = Hex("#FFFFFF");
    private static readonly Brush DarkBlue = Hex("#1D4ED8");

    private class ComboItem
    {
        public string Value;
        public string Text;
        public override string ToString() => Text;
    }

    public SettingsPanel(PetWindow pet)
    {
        this.pet = pet;
        draft = Clone(pet.GetConfig());
        uiScale = pet.CurrentPanelScale;
        FontFamily = new FontFamily(FontName);
        Foreground = Ink;
        UseLayoutRounding = true;
        SnapsToDevicePixels = true;
        textDebounce = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(420) };
        textDebounce.Tick += (_, _) => { textDebounce.Stop(); if (!loading && !disposed) Apply(); };
        panelScaleTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(280) };
        panelScaleTimer.Tick += (_, _) => { panelScaleTimer.Stop(); if (!loading && !draggingSize && !disposed) pet.ScaleSettingsPanelNow(); };
        Content = BuildContent();
        loading = false;
        var initial = pet.GetSnapshot();
        PopulateChoices(initial);
        RefreshUsage(initial);
        UpdateRotationHint(initial);
    }

    // ---------- scale-aware metrics ----------
    private double Px(double v) => Math.Max(1, Math.Round(v * uiScale));
    private double F(double v, double min = 9.0) => Math.Max(min, Math.Round(v * uiScale * 2) / 2);
    private Thickness Pad(double h, double v) => new(Px(h), Px(v), Px(h), Px(v));

    private static SolidColorBrush Hex(string hex)
    {
        var b = (SolidColorBrush)new BrushConverter().ConvertFromString(hex);
        b.Freeze();
        return b;
    }

    private static Config Clone(Config c) => JsonSerializer.Deserialize<Config>(JsonSerializer.Serialize(c, ApiClient.JsonOpts), ApiClient.JsonOpts) ?? new Config();
    private void Apply() => pet.ApplyConfigFromSettings(Clone(draft));

    private static DropShadowEffect FlatShadow() => new() { ShadowDepth = 2, Direction = 270, Color = Color.FromRgb(30, 58, 138), Opacity = 0.10, BlurRadius = 0.01 };

    private Border Card(string title, string headingHex, string borderHex, UIElement body)
    {
        var stack = new StackPanel { Orientation = Orientation.Vertical };
        stack.Children.Add(new TextBlock { Text = title, Foreground = Hex(headingHex), FontSize = F(14, 10.5), FontWeight = FontWeights.Bold, Margin = new Thickness(0, 0, 0, Px(9)) });
        stack.Children.Add(body);
        return new Border
        {
            Background = White, CornerRadius = new CornerRadius(Px(14)), BorderBrush = Hex(borderHex), BorderThickness = new Thickness(Math.Max(1, Math.Round(1.5 * uiScale, 1))),
            Padding = new Thickness(Px(15), Px(13), Px(15), Px(14)), Margin = new Thickness(Px(2), Px(2), Px(2), Px(12)), Child = stack, Effect = FlatShadow(),
        };
    }

    private TextBlock Hint(string text) => new() { Text = text, Foreground = Muted, FontSize = F(12, 9.5), TextWrapping = TextWrapping.Wrap, LineHeight = Math.Round(F(12, 9.5) * 1.62, 1), Margin = new Thickness(0, Px(6), 0, 0) };

    private Button RoundedButton(string text, string bgHex, string fgHex, RoutedEventHandler click, double paddingX = 14)
    {
        var b = new Button
        {
            Content = text, Foreground = Hex(fgHex), Background = Hex(bgHex), BorderThickness = new Thickness(0),
            Padding = new Thickness(Px(paddingX), Px(6), Px(paddingX), Px(7)), FontSize = F(12.5, 10), FontWeight = FontWeights.SemiBold,
            FontFamily = new FontFamily(FontName), Cursor = System.Windows.Input.Cursors.Hand, FocusVisualStyle = null,
        };
        var tpl = new ControlTemplate(typeof(Button));
        var border = new FrameworkElementFactory(typeof(Border));
        border.SetValue(Border.CornerRadiusProperty, new CornerRadius(Px(9)));
        border.SetValue(Border.BackgroundProperty, new TemplateBindingExtension(BackgroundProperty));
        border.SetValue(Border.PaddingProperty, new TemplateBindingExtension(PaddingProperty));
        border.SetValue(Border.SnapsToDevicePixelsProperty, true);
        var cp = new FrameworkElementFactory(typeof(ContentPresenter));
        cp.SetValue(HorizontalAlignmentProperty, HorizontalAlignment.Center);
        cp.SetValue(VerticalAlignmentProperty, VerticalAlignment.Center);
        border.AppendChild(cp);
        tpl.VisualTree = border;
        b.Template = tpl;
        b.Click += click;
        return b;
    }

    private CheckBox Check(string text, bool isChecked, RoutedEventHandler onClick)
    {
        var c = new CheckBox { Content = text, IsChecked = isChecked, Foreground = Ink, FontSize = F(13, 10.5), VerticalContentAlignment = VerticalAlignment.Center, FontFamily = new FontFamily(FontName) };
        if (onClick != null) c.Click += onClick;
        return c;
    }

    private Slider MakeSlider(double min, double max, double value, double tick) => new()
    {
        Minimum = min, Maximum = max, Value = value, TickFrequency = tick, IsSnapToTickEnabled = true, Width = Px(258),
        VerticalAlignment = VerticalAlignment.Center, IsMoveToPointEnabled = true,
    };

    private ComboBox MakeCombo() => new()
    {
        FontSize = F(13, 10.5), Foreground = Ink, Padding = new Thickness(Px(8), Px(5), Px(8), Px(5)), Height = Px(34),
        VerticalContentAlignment = VerticalAlignment.Center, FontFamily = new FontFamily(FontName), HorizontalAlignment = HorizontalAlignment.Stretch,
    };

    private DockPanel SliderRow(Slider slider, TextBlock valueText)
    {
        var dock = new DockPanel();
        DockPanel.SetDock(valueText, Dock.Right);
        valueText.VerticalAlignment = VerticalAlignment.Center;
        valueText.Margin = new Thickness(Px(12), 0, 0, 0);
        valueText.Foreground = DarkBlue; valueText.FontWeight = FontWeights.SemiBold; valueText.FontSize = F(13, 10.5);
        dock.Children.Add(valueText);
        dock.Children.Add(slider);
        return dock;
    }

    private ScrollViewer MakeScroll(UIElement content)
    {
        var sv = new ScrollViewer
        {
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto, HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled,
            Padding = new Thickness(Px(8), Px(10), Px(10), Px(8)), Background = PageBg, Content = content,
        };
        return sv;
    }

    private UIElement BuildContent()
    {
        textBoxes.Clear();
        var frame = new Border
        {
            Width = Px(466), Height = Px(590), Background = PageBg, CornerRadius = new CornerRadius(Px(18)),
            BorderBrush = Hex("#C7D7FE"), BorderThickness = new Thickness(Math.Max(1, Math.Round(1.5 * uiScale, 1))), Effect = FlatShadow(),
            SnapsToDevicePixels = true, UseLayoutRounding = true,
        };
        // 原生像素/半磅字号 + Display 文本布局，不经过任何缩放变换 → 小字不发虚。
        TextOptions.SetTextFormattingMode(frame, TextFormattingMode.Display);
        var root = new Grid();
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

        tabs = new TabControl
        {
            Background = Brushes.Transparent, BorderThickness = new Thickness(0), BorderBrush = Brushes.Transparent,
            Margin = new Thickness(Px(10), Px(8), Px(10), 0), FontFamily = new FontFamily(FontName),
        };
        tabs.Items.Add(Tab("外观", BuildAppearance()));
        tabs.Items.Add(Tab("跟踪与汇报", BuildTracking()));
        tabs.Items.Add(Tab("时间与 AI", BuildIntelligence()));
        tabs.Items.Add(Tab("提醒与音效", BuildSound()));
        tabs.Items.Add(Tab("自定义台词", BuildTexts()));
        root.Children.Add(tabs);

        var footer = new DockPanel { Margin = new Thickness(Px(18), Px(6), Px(18), Px(12)) };
        var footerHint = new TextBlock { Text = "改动即时生效并自动保存 · 点空白处收起", Foreground = Muted, FontSize = F(11.5, 9), VerticalAlignment = VerticalAlignment.Center };
        var done = RoundedButton("收起", "#4263EB", "#FFFFFF", (_, _) => pet.ClosePanel(), 22);
        DockPanel.SetDock(done, Dock.Right);
        footer.Children.Add(done);
        footer.Children.Add(footerHint);
        Grid.SetRow(footer, 1);
        root.Children.Add(footer);
        frame.Child = root;
        return frame;
    }

    private TabItem Tab(string header, UIElement content) => new()
    {
        Header = header, FontSize = F(12.5, 10), Padding = new Thickness(Px(7), Px(5), Px(7), Px(6)), Content = MakeScroll(content),
    };

    private static StackPanel Page() => new() { Orientation = Orientation.Vertical };

    // ======================= tab 1: appearance =======================
    private bool draggingSize;

    private UIElement BuildAppearance()
    {
        var page = Page();
        var sizeBody = new StackPanel();
        sizeSlider = MakeSlider(72, 240, draft.Ui.Size, 4);
        sizeValue = new TextBlock { Text = $"{draft.Ui.Size} px" };
        sizeSlider.ValueChanged += (_, e) =>
        {
            if (loading) return;
            draft.Ui.Size = (int)Math.Round(e.NewValue);
            sizeValue.Text = $"{draft.Ui.Size} px";
            // 拖动中只实时缩放鲸鱼娘/文字/气泡；设置面板等松开鼠标后按新尺寸原生重建（不发糊）。
            pet.ApplyConfigFromSettings(Clone(draft), false);
            if (!draggingSize) { panelScaleTimer.Stop(); panelScaleTimer.Start(); }
        };
        sizeSlider.AddHandler(Thumb.DragStartedEvent, new DragStartedEventHandler((_, _) =>
        {
            if (loading) return;
            draggingSize = true;
            panelScaleTimer.Stop();
        }));
        sizeSlider.AddHandler(Thumb.DragCompletedEvent, new DragCompletedEventHandler((_, _) =>
        {
            if (loading) return;
            draggingSize = false;
            panelScaleTimer.Stop();
            pet.ApplyConfigFromSettings(Clone(draft), true);
        }));
        sizeBody.Children.Add(SliderRow(sizeSlider, sizeValue));
        sizeBody.Children.Add(Hint("72–240 像素，按 4px 步进。拖动时鲸鱼娘和文字实时变化；松开鼠标后设置面板按新尺寸重新排版，字号保持原生清晰。"));
        page.Children.Add(Card("桌宠大小", "#1D4ED8", "#9DB9FF", sizeBody));

        var lingerBody = new StackPanel();
        var restSlider = MakeSlider(5, 120, draft.Ui.RestAfterSec, 5);
        var restValue = new TextBlock { Text = $"{draft.Ui.RestAfterSec} 秒" };
        restSlider.ValueChanged += (_, e) =>
        {
            if (loading) return;
            draft.Ui.RestAfterSec = (int)Math.Round(e.NewValue);
            restValue.Text = $"{draft.Ui.RestAfterSec} 秒";
            Apply();
        };
        lingerBody.Children.Add(SliderRow(restSlider, restValue));
        lingerBody.Children.Add(Hint("任务完成 / 出错 / 停止后，彩色徽章和下方文字先保留这段时间，然后自动收起，只留鲸鱼娘本人。开始新任务或收到新提醒会立刻重新出现；审批和提问不会自动收起。"));
        page.Children.Add(Card("完成后收起提示", "#92400E", "#FCD34D", lingerBody));

        var snapBody = new StackPanel();
        snapBox = Check("拖动松手后自动吸附屏幕边缘", draft.Ui.Snap, (_, _) =>
        {
            if (loading) return;
            draft.Ui.Snap = snapBox.IsChecked == true;
            Apply();
        });
        snapBody.Children.Add(snapBox);
        snapBody.Children.Add(Hint("靠近工作区任意一边 26px 内自动贴边；关掉后可以停在屏幕任意位置。位置会自动记住。"));
        page.Children.Add(Card("吸附", "#0F766E", "#7DD3C7", snapBody));

        var posBody = new StackPanel();
        var reset = RoundedButton("回到右下角", "#E8F0FF", "#3156D3", (_, _) => pet.ResetPosition());
        reset.HorizontalAlignment = HorizontalAlignment.Left;
        posBody.Children.Add(reset);
        posBody.Children.Add(Hint("左键按住桌宠、气泡或状态胶囊都可以拖动；左键单击她可以选一条对话让我总结；右键打开快捷菜单。"));
        page.Children.Add(Card("位置", "#4338CA", "#B4B0F5", posBody));
        return page;
    }

    // ======================= tab 2: tracking & report =======================
    private UIElement BuildTracking()
    {
        var page = Page();
        var modeBody = new StackPanel();
        modeBox = MakeCombo();
        modeBox.Items.Add(new ComboItem { Value = "rotate", Text = "轮换 — 错开时间逐个汇报（默认）" });
        modeBox.Items.Add(new ComboItem { Value = "fixed", Text = "固定 — 只盯一条会话" });
        modeBox.Items.Add(new ComboItem { Value = "tiled", Text = "平铺 — 同时展示所有会话状态" });
        modeBox.SelectedItem = modeBox.Items.Cast<ComboItem>().FirstOrDefault(i => i.Value == draft.Tracking.Mode) ?? modeBox.Items[0];
        modeBox.SelectionChanged += (_, _) =>
        {
            if (loading || modeBox.SelectedItem is not ComboItem it) return;
            draft.Tracking.Mode = it.Value;
            fixedBox.IsEnabled = it.Value == "fixed";
            Apply();
            UpdateRotationHint(pet.GetSnapshot());
        };
        modeBody.Children.Add(modeBox);
        modeBody.Children.Add(new TextBlock { Text = "固定盯哪一条会话", Foreground = Ink, FontSize = F(12.5, 10), Margin = new Thickness(0, Px(12), 0, Px(5)) });
        fixedBox = MakeCombo();
        fixedBox.SelectionChanged += (_, _) =>
        {
            if (loading || fixedBox.SelectedItem is not ComboItem it) return;
            if (string.IsNullOrEmpty(it.Value) || it.Value == draft.Tracking.FixedId) return;
            draft.Tracking.FixedId = it.Value;
            Apply();
        };
        modeBody.Children.Add(fixedBox);
        modeBody.Children.Add(Hint("固定模式只显示、只汇报你选中的那一条（空闲时也会留着它的位置）。轮换和平铺模式会自动忽略这个选项。"));
        page.Children.Add(Card("盯着哪些对话", "#115E59", "#6FD6D0", modeBody));

        var reportBody = new StackPanel();
        intervalSlider = MakeSlider(1, 30, draft.Report.IntervalMin, 1);
        intervalValue = new TextBlock { Text = $"每会话每 {draft.Report.IntervalMin} 分钟" };
        intervalSlider.ValueChanged += (_, e) =>
        {
            if (loading) return;
            draft.Report.IntervalMin = (int)Math.Round(e.NewValue);
            intervalValue.Text = $"每会话每 {draft.Report.IntervalMin} 分钟";
            Apply();
            UpdateRotationHint(pet.GetSnapshot());
        };
        reportBody.Children.Add(SliderRow(intervalSlider, intervalValue));
        rotationHint = new TextBlock { Foreground = Muted, FontSize = F(12, 9.5), TextWrapping = TextWrapping.Wrap, LineHeight = Math.Round(F(12, 9.5) * 1.62, 1), Margin = new Thickness(0, Px(8), 0, 0) };
        reportBody.Children.Add(rotationHint);
        reportBody.Children.Add(Hint("轮换举例：间隔 3 分钟、同时有 3 个进行中的会话 → 第 1 分钟 1 号、第 2 分钟 2 号、第 3 分钟 3 号、第 4 分钟又回到 1 号。每个会话仍保持每 3 分钟汇报一次，只是互相错开，不会同一秒刷屏。"));
        reportBody.Children.Add(Hint("汇报是本地零 token 的：直接由 DSH 事件拼出“正在改文件 / 正在执行命令 + 已用时”。卡在等你审批或回答时不会刷进度。"));
        page.Children.Add(Card("定时进度汇报（本地 · 0 token）", "#0E7490", "#67D5E5", reportBody));
        return page;
    }

    // ======================= tab 3: ETA & AI =======================
    private UIElement BuildIntelligence()
    {
        var page = Page();
        var etaBody = new StackPanel();
        etaBox = MakeCombo();
        etaBox.Items.Add(new ComboItem { Value = "off", Text = "关闭 — 只显示已用时，不猜剩余时间" });
        etaBox.Items.Add(new ComboItem { Value = "local", Text = "本地历史估算 — 零 token（默认）" });
        etaBox.Items.Add(new ComboItem { Value = "llm", Text = "LLM 估算 — 会额外消耗 token" });
        etaBox.SelectedItem = etaBox.Items.Cast<ComboItem>().FirstOrDefault(i => i.Value == draft.Eta.Mode) ?? etaBox.Items[1];
        etaBox.SelectionChanged += (_, _) =>
        {
            if (loading || etaBox.SelectedItem is not ComboItem it) return;
            draft.Eta.Mode = it.Value;
            Apply();
        };
        etaBody.Children.Add(etaBox);
        etaBody.Children.Add(Hint("本地估算：桌宠在本地记录你每轮任务、每个工具实际花了多久，用你自己的历史给一个大概范围（例如“预计还要 1–2 分钟”）。同一项目满 3 轮才启用，数据不足时只显示已用时——它是估算，不是承诺。"));
        etaBody.Children.Add(Hint("LLM 估算：在每次定时汇报时让一个小模型看一眼最近的动作摘要，估还剩多久、大概完成多少。它也会消耗额外 token，而且数字同样不一定准。"));
        page.Children.Add(Card("“还要多久”怎么报", "#5B21B6", "#C4B5FD", etaBody));

        var aiBody = new StackPanel();
        aiBox = Check("启用 AI 进度摘要（默认关闭）", draft.AiSummary.Enabled, (_, _) =>
        {
            if (loading) return;
            draft.AiSummary.Enabled = aiBox.IsChecked == true;
            Apply();
        });
        aiBody.Children.Add(aiBox);
        aiBody.Children.Add(Hint("关闭时：所有定时播报都是本地零 token 文案。\n开启时：每次定时汇报额外调用一次小模型，把这轮最近的动作摘要压成一句人话，例如“正在给登录接口补重试逻辑”。它独立于主对话，不会打断它干活，也不会插进聊天记录，但确实会增加 token 消耗。"));
        aiBody.Children.Add(Hint("如果同时把上面的 ETA 选成“LLM 估算”，两者共用同一次小调用。AI 调用失败或超时会自动退回本地文案，不会影响主任务。"));
        aiUsageText = new TextBlock { Foreground = DarkBlue, FontSize = F(12.5, 10), FontWeight = FontWeights.SemiBold, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, Px(10), 0, 0) };
        aiBody.Children.Add(aiUsageText);
        page.Children.Add(Card("AI 进度摘要（可选 · 花 token）", "#6D28D9", "#B9A4F8", aiBody));
        return page;
    }

    // ======================= tab 4: reminders & sound =======================
    private UIElement BuildSound()
    {
        var page = Page();
        var masterBody = new StackPanel();
        soundEnabledBox = Check("启用桌宠提示音", draft.Sound.Enabled, (_, _) =>
        {
            if (loading) return;
            draft.Sound.Enabled = soundEnabledBox.IsChecked == true;
            Apply();
        });
        masterBody.Children.Add(soundEnabledBox);
        volumeSlider = MakeSlider(0, 100, draft.Sound.Volume, 5);
        volumeValue = new TextBlock { Text = $"{draft.Sound.Volume}%" };
        volumeSlider.ValueChanged += (_, e) =>
        {
            if (loading) return;
            draft.Sound.Volume = (int)Math.Round(e.NewValue);
            volumeValue.Text = $"{draft.Sound.Volume}%";
            Apply();
        };
        var volRow = SliderRow(volumeSlider, volumeValue);
        volRow.Margin = new Thickness(0, Px(12), 0, 0);
        masterBody.Children.Add(volRow);
        masterBody.Children.Add(Hint("音量只作用于桌宠自己的提示音，不会调低你正在看的视频或音乐。提示音全部是原创合成的短音效。"));
        page.Children.Add(Card("声音总开关与音量", "#9A3412", "#FDBA74", masterBody));

        var evBody = new StackPanel();
        evBody.Children.Add(Hint("默认“安静陪跑”：思考、执行工具时只安静地变状态；需要审批、提问、完成、出错才明显出声。可以按事件分别打开 / 关闭气泡和音效。"));
        var header = new DockPanel { Margin = new Thickness(0, Px(12), 0, Px(4)) };
        header.Children.Add(new TextBlock { Text = "", Width = Px(178) });
        header.Children.Add(new TextBlock { Text = "气泡", Width = Px(62), Foreground = Muted, FontSize = F(11.5, 9) });
        header.Children.Add(new TextBlock { Text = "声音", Width = Px(62), Foreground = Muted, FontSize = F(11.5, 9) });
        evBody.Children.Add(header);
        var labels = new Dictionary<string, string> { ["approval"] = "需要你审批", ["question"] = "向你提问", ["done"] = "任务完成", ["error"] = "出错了", ["progress"] = "定时进度汇报" };
        foreach (var kind in eventKinds)
        {
            string k = kind;
            var row = new DockPanel { Margin = new Thickness(0, Px(3), 0, Px(3)), LastChildFill = false };
            var lab = new TextBlock { Text = labels[k], Width = Px(178), Foreground = Ink, FontSize = F(13, 10.5), VerticalAlignment = VerticalAlignment.Center, TextTrimming = TextTrimming.CharacterEllipsis };
            var cbBubble = new CheckBox { IsChecked = GetBubble(draft, k), Width = Px(62), VerticalAlignment = VerticalAlignment.Center };
            cbBubble.Click += (_, _) => { if (loading) return; SetBubble(draft, k, cbBubble.IsChecked == true); Apply(); };
            var cbSound = new CheckBox { IsChecked = GetSound(draft, k), Width = Px(62), VerticalAlignment = VerticalAlignment.Center };
            cbSound.Click += (_, _) => { if (loading) return; SetSound(draft, k, cbSound.IsChecked == true); Apply(); };
            var test = RoundedButton("试听", "#E8F0FF", "#3156D3", (_, _) => pet.PlayTestSound(k), 12);
            row.Children.Add(lab); row.Children.Add(cbBubble); row.Children.Add(cbSound); row.Children.Add(test);
            evBody.Children.Add(row);
        }
        page.Children.Add(Card("什么时候弹气泡、什么时候出声", "#9D174D", "#F9A8C4", evBody));
        return page;
    }

    private static bool GetBubble(Config c, string k) => k switch { "approval" => c.Bubble.Events.Approval, "question" => c.Bubble.Events.Question, "done" => c.Bubble.Events.Done, "error" => c.Bubble.Events.Error, _ => c.Bubble.Events.Progress };
    private static bool GetSound(Config c, string k) => k switch { "approval" => c.Sound.Events.Approval, "question" => c.Sound.Events.Question, "done" => c.Sound.Events.Done, "error" => c.Sound.Events.Error, _ => c.Sound.Events.Progress };
    private static void SetBubble(Config c, string k, bool v) { switch (k) { case "approval": c.Bubble.Events.Approval = v; break; case "question": c.Bubble.Events.Question = v; break; case "done": c.Bubble.Events.Done = v; break; case "error": c.Bubble.Events.Error = v; break; default: c.Bubble.Events.Progress = v; break; } }
    private static void SetSound(Config c, string k, bool v) { switch (k) { case "approval": c.Sound.Events.Approval = v; break; case "question": c.Sound.Events.Question = v; break; case "done": c.Sound.Events.Done = v; break; case "error": c.Sound.Events.Error = v; break; default: c.Sound.Events.Progress = v; break; } }

    // ======================= tab 5: custom texts =======================
    private string GetText(string k) => k switch { "approval" => draft.Texts.Approval, "question" => draft.Texts.Question, "done" => draft.Texts.Done, "error" => draft.Texts.Error, _ => draft.Texts.Progress };
    private void SetDraftText(string k, string v) { switch (k) { case "approval": draft.Texts.Approval = v; break; case "question": draft.Texts.Question = v; break; case "done": draft.Texts.Done = v; break; case "error": draft.Texts.Error = v; break; default: draft.Texts.Progress = v; break; } }

    private UIElement BuildTexts()
    {
        var page = Page();
        var defs = new (string Kind, string Title, string When, string Vars)[]
        {
            ("approval", "等你审批", "有工具需要你点批准、且不会立刻自动通过时。", "{title} 对话标题   {tool} 工具中文名   {toolRaw} 原始工具名   {reason} 原因（没有时为空）"),
            ("question", "向你提问", "模型用提问工具问你问题时。", "{title} 对话标题   {question} 问题内容"),
            ("done", "任务完成", "一轮任务正常完成时。", "{title} 对话标题   {duration} 本轮用时，如 3 分 12 秒"),
            ("error", "出错", "一轮任务异常结束时。", "{title} 对话标题   {error} 错误摘要"),
            ("progress", "定时进度汇报", "到点汇报时；开启 AI 摘要后 {doing} 会变成 AI 的那句话。", "{title} 对话标题   {doing} 正在做什么   {elapsed} 已用时   {eta} 剩余估算   {detail} 工具细节   {tool} 工具中文名"),
        };
        foreach (var d in defs)
        {
            string k = d.Kind;
            var body = new StackPanel();
            body.Children.Add(Hint(d.When));
            var tb = new TextBox
            {
                Text = GetText(k), AcceptsReturn = true, TextWrapping = TextWrapping.Wrap, MinHeight = Px(58), MaxHeight = Px(100),
                VerticalScrollBarVisibility = ScrollBarVisibility.Auto, FontSize = F(13, 10.5), Foreground = Ink, Background = Hex("#F8FAFF"),
                BorderBrush = Hex("#BBD1FF"), BorderThickness = new Thickness(1.2), Padding = new Thickness(Px(8), Px(6), Px(8), Px(6)),
                FontFamily = new FontFamily(FontName), Margin = new Thickness(0, Px(8), 0, 0),
            };
            tb.TextChanged += (_, _) =>
            {
                if (loading) return;
                SetDraftText(k, tb.Text);
                textDebounce.Stop();
                textDebounce.Start();
            };
            textBoxes[k] = tb;
            body.Children.Add(tb);
            body.Children.Add(new TextBlock { Text = "可用变量：" + d.Vars, Foreground = Muted, FontSize = F(11.5, 9), TextWrapping = TextWrapping.Wrap, LineHeight = Math.Round(F(11.5, 9) * 1.6, 1), Margin = new Thickness(0, Px(6), 0, 0) });
            string accent = k switch { "approval" => "#C2410C", "question" => "#6D28D9", "done" => "#047857", "error" => "#B91C1C", _ => "#0F766E" };
            string border = k switch { "approval" => "#FDBA74", "question" => "#C4B5FD", "done" => "#6EE7B7", "error" => "#FCA5A5", _ => "#67D5E5" };
            page.Children.Add(Card(d.Title, accent, border, body));
        }
        var reset = RoundedButton("恢复全部默认台词", "#E8F0FF", "#3156D3", (_, _) =>
        {
            loading = true;
            foreach (var k in eventKinds)
            {
                SetDraftText(k, DefaultTexts[k]);
                if (textBoxes.TryGetValue(k, out var tb)) tb.Text = DefaultTexts[k];
            }
            loading = false;
            Apply();
        });
        reset.HorizontalAlignment = HorizontalAlignment.Left;
        reset.Margin = new Thickness(Px(2), 0, 0, Px(14));
        page.Children.Add(reset);
        return page;
    }

    // ======================= live refresh =======================
    public void OnSnapshot(Snapshot s)
    {
        if (disposed || loading) return;
        try { PopulateChoices(s); RefreshUsage(s); UpdateRotationHint(s); } catch { }
    }

    private void PopulateChoices(Snapshot s)
    {
        var choices = s?.Choices ?? new List<Choice>();
        string sig = string.Join("|", choices.Select(c => c.Id + ":" + c.Title + ":" + c.Active + ":" + c.State)) + "#" + draft.Tracking.FixedId;
        if (sig == choicesSignature) return;
        choicesSignature = sig;
        bool prev = loading;
        loading = true;
        fixedBox.Items.Clear();
        ComboItem selected = null;
        foreach (var c in choices.OrderByDescending(c => c.Active).ThenBy(c => c.Title))
        {
            var it = new ComboItem { Value = c.Id, Text = (c.Active ? "● " : "○ ") + c.Title + "  ·  " + c.Id.Substring(0, Math.Min(6, c.Id.Length)) };
            fixedBox.Items.Add(it);
            if (c.Id == draft.Tracking.FixedId) selected = it;
        }
        if (selected == null && !string.IsNullOrEmpty(draft.Tracking.FixedId))
        {
            selected = new ComboItem { Value = draft.Tracking.FixedId, Text = "（已结束或尚未加载）" + draft.Tracking.FixedId.Substring(0, Math.Min(6, draft.Tracking.FixedId.Length)) };
            fixedBox.Items.Add(selected);
        }
        if (selected == null && fixedBox.Items.Count > 0)
        {
            selected = (ComboItem)fixedBox.Items[0];
            draft.Tracking.FixedId = selected.Value;
            if (draft.Tracking.Mode == "fixed") Apply();
        }
        fixedBox.SelectedItem = selected;
        fixedBox.IsEnabled = draft.Tracking.Mode == "fixed";
        loading = prev;
    }

    private void RefreshUsage(Snapshot s)
    {
        if (aiUsageText == null) return;
        if (s == null) { aiUsageText.Text = "还没连上 DSH 状态源…"; return; }
        var u = s.AiUsage ?? new AiUsage();
        string text = u.Calls == 0
            ? "尚未产生额外 token 消耗（桌宠自身调用 0 次）。"
            : string.Format(CultureInfo.InvariantCulture, "桌宠自身已额外调用 {0} 次 · 输入 {1:N0} tokens · 输出 {2:N0} tokens（本机累计，来自 DSH usage 事件）。", u.Calls, u.InputTokens, u.OutputTokens);
        if (text != lastUsage) { aiUsageText.Text = text; lastUsage = text; }
    }

    private void UpdateRotationHint(Snapshot s)
    {
        if (rotationHint == null) return;
        string text;
        int n = draft.Report.IntervalMin;
        if (draft.Tracking.Mode == "rotate")
        {
            int active = s?.Sessions.Count(x => x.Active) ?? 0;
            if (active > 0)
            {
                double periodSec = n * 60.0 / active;
                string p = periodSec >= 60 ? string.Format(CultureInfo.InvariantCulture, "{0:0.#} 分钟", periodSec / 60.0) : string.Format(CultureInfo.InvariantCulture, "{0:0} 秒", periodSec);
                text = $"现在有 {active} 个正在进行的会话：轮换时大约每 {p} 亮一个，每个会话仍每 {n} 分钟汇报一次。";
            }
            else text = $"现在没有正在进行的会话。开始任务后，每个会话每 {n} 分钟汇报一次；多个会话会错开出现。";
        }
        else if (draft.Tracking.Mode == "fixed") text = $"固定模式：只汇报选中的那一条，每 {n} 分钟一次；它卡在等你审批 / 回答时不刷进度。";
        else text = "平铺模式：所有会话的状态卡片常驻显示，不再额外弹定时进度气泡（审批 / 完成等提醒照常出现）。";
        if (text != lastHint) { rotationHint.Text = text; lastHint = text; }
    }

    /// <summary>由 PetWindow 在松手后调用：按新比例原生重建整份面板（不是改 Transform）。</summary>
    public void SetPanelScale(double scale)
    {
        if (disposed || scale <= 0 || double.IsNaN(scale)) return;
        if (Math.Abs(scale - uiScale) < 0.0005) return;
        pendingScale = scale;
        if (pendingRebuild) return;
        pendingRebuild = true;
        Dispatcher.BeginInvoke(new Action(RebuildNow), DispatcherPriority.Background);
    }

    private void RebuildNow()
    {
        pendingRebuild = false;
        if (disposed || pendingScale <= 0 || Math.Abs(pendingScale - uiScale) < 0.0005) return;
        int idx = tabs != null ? tabs.SelectedIndex : 0;
        bool prev = loading;
        loading = true;
        uiScale = pendingScale;
        choicesSignature = "";
        lastHint = "";
        lastUsage = "";
        Content = BuildContent();
        if (idx >= 0 && tabs != null && idx < tabs.Items.Count) tabs.SelectedIndex = idx;
        loading = prev;
        var s = pet.GetSnapshot();
        try { PopulateChoices(s); RefreshUsage(s); UpdateRotationHint(s); } catch { }
    }

    public void DisposePanel()
    {
        disposed = true;
        textDebounce?.Stop();
        panelScaleTimer?.Stop();
    }
}
