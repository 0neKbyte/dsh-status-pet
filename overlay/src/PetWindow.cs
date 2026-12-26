using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Effects;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Threading;
using Microsoft.Win32;
using Forms = System.Windows.Forms;
using Drawing = System.Drawing;
using IOPath = System.IO.Path;

namespace StatusPet;

/// <summary>透明、置顶、可拖动吸附的像素/立绘桌宠窗口：上面是气泡，中间是鲸鱼娘，下面常驻状态胶囊。</summary>
public class PetWindow : Window
{
    private readonly ApiClient api;
    private readonly SoundService sounds = new();
    private Config cfg;
    private Snapshot snap;
    private bool adoptedConfig;
    private bool loaded;
    private bool pollClosed;
    private DispatcherTimer timer;
    private ContentControl panelHost;
    private SettingsPanel settingsPanel;
    private SummaryPanel summaryPanel;
    private QuickMenuPanel menuPanel;
    private Button bubbleClose;
    private Notif lastSummaryBubble;
    private Forms.NotifyIcon tray;
    private Forms.ToolStripMenuItem trayToggle;

    // layout
    private Border bubbleBorder;
    private TextBlock bubbleText;
    private StackPanel tiledPanel;
    private Grid mascotGrid;
    private Image petImage;
    private TranslateTransform petBob;
    private Border badgeBorder;
    private TextBlock badgeText;
    private ScaleTransform badgeScale;
    private Border pillBorder;
    private Ellipse pillDot;
    private TextBlock topText;
    private TextBlock bottomText;

    // state
    private double? anchorX, anchorY;
    private bool inDrag;
    // 呈现看门狗：WPF 的透明分层窗口（AllowsTransparency）在开机/解锁/显卡重置后偶尔会“逻辑可见但首帧没提交到屏幕”。
    // 此时进程、UIA、/state 全都正常，只是屏幕上看不见；一次真实尺寸变化即可让窗口重建表面重新显示。
    private int startupNudgesLeft;
    private DateTime nextStartupNudgeUtc = DateTime.MaxValue;
    private DateTime nextSteadyNudgeUtc = DateTime.MaxValue;
    private bool nudgeRestoreQueued;
    private bool presentationEventsHooked;
    private double uiScale = 1.0;
    private BitmapImage baseImage, restImage, workImage, waitImage, doneImage, errorImage;
    private bool isResting;
    private DateTime lastOkUtc = DateTime.UtcNow;
    private bool everOnline;
    private long lastCommandSeq;
    private string visualState = "idle";
    private long lastNotifSeq = -1;
    private Notif currentNotif;
    private DateTime bubbleUntil;
    private readonly Queue<Notif> urgentQueue = new();
    private readonly Queue<Notif> progressQueue = new();

    private const string UiFont = "Microsoft YaHei UI";
    private static readonly Brush Ink = Hex("#1E293B");
    private static readonly Brush Muted = Hex("#64748B");
    private static readonly Brush White = Hex("#FFFFFF");

    [StructLayout(LayoutKind.Sequential)]
    private struct NativeRect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hWnd, out NativeRect lpRect);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
    private const uint SWP_NOMOVE = 0x0002;
    private const uint SWP_NOZORDER = 0x0004;
    private const uint SWP_NOACTIVATE = 0x0010;

    public PetWindow(ApiClient api)
    {
        this.api = api;
        cfg = api.LoadLocalConfig();
        BuildUi();
    }

    private static SolidColorBrush Hex(string hex)
    {
        var b = (SolidColorBrush)new BrushConverter().ConvertFromString(hex);
        b.Freeze();
        return b;
    }

    private static BitmapImage LoadBitmap(string fileName)
    {
        try
        {
            var path = IOPath.Combine(AppContext.BaseDirectory, "assets", fileName);
            if (!System.IO.File.Exists(path)) return null;
            var bmp = new BitmapImage();
            bmp.BeginInit();
            bmp.CacheOption = BitmapCacheOption.OnLoad;
            bmp.UriSource = new Uri(path);
            bmp.EndInit();
            bmp.Freeze();
            return bmp;
        }
        catch { return null; }
    }

    private static DropShadowEffect FlatShadow()
    {
        return new DropShadowEffect { ShadowDepth = 2.5, Direction = 270, Color = Color.FromRgb(30, 58, 138), Opacity = 0.16, BlurRadius = 0.01 };
    }

    private void BuildUi()
    {
        WindowStyle = WindowStyle.None;
        AllowsTransparency = true;
        Background = Brushes.Transparent;
        Topmost = true;
        ShowInTaskbar = false;
        ResizeMode = ResizeMode.NoResize;
        SizeToContent = SizeToContent.WidthAndHeight;
        Title = "小鲸鱼进度桌宠";
        FontFamily = new FontFamily(UiFont);
        UseLayoutRounding = true;
        SnapsToDevicePixels = true;
        TextOptions.SetTextFormattingMode(this, TextFormattingMode.Display);
        TextOptions.SetTextRenderingMode(this, TextRenderingMode.Grayscale);

        var root = new Grid { Margin = new Thickness(12, 12, 12, 14) };
        var stack = new StackPanel { Orientation = Orientation.Vertical, HorizontalAlignment = HorizontalAlignment.Center };

        // ---------- 内嵌悬浮面板（设置 / 选择要总结的对话）----------
        panelHost = new ContentControl { Visibility = Visibility.Collapsed, HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0, 0, 0, 2) };

        // ---------- 气泡 ----------
        bubbleBorder = new Border
        {
            Background = White, CornerRadius = new CornerRadius(17), BorderThickness = new Thickness(2),
            Padding = new Thickness(14, 10, 14, 11), Margin = new Thickness(0, 0, 0, 7), MaxWidth = 316,
            HorizontalAlignment = HorizontalAlignment.Center, Visibility = Visibility.Collapsed, Effect = FlatShadow(),
            Cursor = Cursors.SizeAll, ToolTip = "左键拖动 · 右键设置",
        };
        bubbleText = new TextBlock
        {
            TextWrapping = TextWrapping.Wrap, FontSize = 13.5, Foreground = Ink, LineHeight = 21.5, LineStackingStrategy = LineStackingStrategy.BlockLineHeight,
            FontFamily = new FontFamily(UiFont), MaxWidth = 284,
        };
        // 右上角的小叉：任何气泡（手动总结 / 自动进度 / 审批提醒…）都能随手关掉。
        bubbleClose = new Button
        {
            Content = "×", Width = 22, Height = 22, Padding = new Thickness(0), BorderThickness = new Thickness(0),
            Background = Hex("#EEF3FF"), Foreground = Hex("#51617A"), FontSize = 15, FontWeight = FontWeights.Bold,
            FontFamily = new FontFamily(UiFont), Cursor = Cursors.Hand, Focusable = false, FocusVisualStyle = null,
            HorizontalAlignment = HorizontalAlignment.Right, VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(6, -3, 0, 0),
            ToolTip = "关掉这条气泡", IsTabStop = false,
        };
        var closeTpl = new ControlTemplate(typeof(Button));
        var closeBorder = new FrameworkElementFactory(typeof(Border));
        closeBorder.SetValue(Border.CornerRadiusProperty, new CornerRadius(11));
        closeBorder.SetValue(Border.BackgroundProperty, new TemplateBindingExtension(BackgroundProperty));
        var closeCp = new FrameworkElementFactory(typeof(ContentPresenter));
        closeCp.SetValue(HorizontalAlignmentProperty, HorizontalAlignment.Center);
        closeCp.SetValue(VerticalAlignmentProperty, VerticalAlignment.Top);
        closeBorder.AppendChild(closeCp);
        closeTpl.VisualTree = closeBorder;
        bubbleClose.Template = closeTpl;
        bubbleClose.Click += (_, e) => { DismissCurrentBubble(); e.Handled = true; };

        var bubbleGrid = new Grid();
        bubbleGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        bubbleGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        Grid.SetColumn(bubbleText, 0);
        Grid.SetColumn(bubbleClose, 1);
        bubbleGrid.Children.Add(bubbleText);
        bubbleGrid.Children.Add(bubbleClose);
        bubbleBorder.Child = bubbleGrid;
        bubbleBorder.MouseLeftButtonDown += (s, e) => { if (bubbleClose != null && bubbleClose.IsMouseOver) return; OnDragStart(s, e); };

        // ---------- 平铺模式卡片 ----------
        tiledPanel = new StackPanel { Orientation = Orientation.Vertical, HorizontalAlignment = HorizontalAlignment.Center, Visibility = Visibility.Collapsed, Margin = new Thickness(0, 0, 0, 2) };

        // ---------- 鲸鱼娘 + 状态徽章 ----------
        petBob = new TranslateTransform();
        petImage = new Image
        {
            Stretch = Stretch.Uniform, RenderTransform = petBob, RenderTransformOrigin = new Point(0.5, 1),
            ToolTip = "左键拖动 · 右键设置", Cursor = Cursors.SizeAll,
        };
        RenderOptions.SetBitmapScalingMode(petImage, BitmapScalingMode.HighQuality);
        baseImage = LoadBitmap("whale-girl.png");
        // 表情差分立绘：缺失任何一张时自动回退母版，不会因素材没齐而开不了桌宠。
        restImage = LoadBitmap("whale-girl-rest.png") ?? baseImage;
        workImage = LoadBitmap("whale-girl-work.png") ?? baseImage;
        waitImage = LoadBitmap("whale-girl-wait.png") ?? baseImage;
        doneImage = LoadBitmap("whale-girl-done.png") ?? baseImage;
        errorImage = LoadBitmap("whale-girl-error.png") ?? baseImage;
        petImage.Source = baseImage;
        petImage.MouseLeftButtonDown += OnDragStart;

        badgeScale = new ScaleTransform(1, 1);
        badgeText = new TextBlock { Foreground = White, FontWeight = FontWeights.Bold, FontSize = 15, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center, TextAlignment = TextAlignment.Center };
        badgeBorder = new Border
        {
            Background = Hex("#94A3B8"), CornerRadius = new CornerRadius(18), BorderBrush = White, BorderThickness = new Thickness(2),
            // 新原创立绘的鲸尾在右下角，状态徽章改到左下角，避免挡住鲸尾和胸前小鲸鱼。
            HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Bottom, Margin = new Thickness(2, 0, 0, 4),
            RenderTransformOrigin = new Point(0.5, 0.5), RenderTransform = badgeScale, Effect = FlatShadow(), IsHitTestVisible = false,
            Child = badgeText,
        };
        mascotGrid = new Grid { HorizontalAlignment = HorizontalAlignment.Center, Cursor = Cursors.SizeAll, Background = null, ToolTip = "左键拖动 · 右键设置" };
        mascotGrid.Children.Add(petImage);
        mascotGrid.Children.Add(badgeBorder);
        mascotGrid.MouseLeftButtonDown += OnDragStart;

        // ---------- 常驻状态胶囊 ----------
        pillDot = new Ellipse { Width = 9, Height = 9, Fill = Hex("#94A3B8"), VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 1, 7, 0) };
        topText = new TextBlock { FontSize = 12.5, Foreground = Ink, TextTrimming = TextTrimming.CharacterEllipsis, TextWrapping = TextWrapping.NoWrap, MaxWidth = 272, FontFamily = new FontFamily(UiFont) };
        bottomText = new TextBlock { FontSize = 11.5, Foreground = Muted, TextTrimming = TextTrimming.CharacterEllipsis, TextWrapping = TextWrapping.NoWrap, MaxWidth = 272, Margin = new Thickness(0, 2, 0, 0), FontFamily = new FontFamily(UiFont) };
        var pillTexts = new StackPanel { Orientation = Orientation.Vertical };
        pillTexts.Children.Add(topText);
        pillTexts.Children.Add(bottomText);
        var pillRow = new DockPanel();
        DockPanel.SetDock(pillDot, Dock.Left);
        pillRow.Children.Add(pillDot);
        pillRow.Children.Add(pillTexts);
        pillBorder = new Border
        {
            Background = White, CornerRadius = new CornerRadius(16), BorderBrush = Hex("#C7D7FE"), BorderThickness = new Thickness(1.6),
            Padding = new Thickness(12, 7, 14, 8), Margin = new Thickness(0, 4, 0, 0), HorizontalAlignment = HorizontalAlignment.Center,
            Child = pillRow, Effect = FlatShadow(), Cursor = Cursors.SizeAll, ToolTip = "左键拖动 · 右键设置", MaxWidth = 316,
        };
        pillBorder.MouseLeftButtonDown += OnDragStart;

        stack.Children.Add(panelHost);
        stack.Children.Add(bubbleBorder);
        stack.Children.Add(tiledPanel);
        stack.Children.Add(mascotGrid);
        stack.Children.Add(pillBorder);
        root.Children.Add(stack);
        Content = root;

        PreviewMouseRightButtonUp += (_, e) =>
        {
            if (settingsPanel != null && settingsPanel.IsMouseOver) return; // 设置面板里的文本框右键保留原生编辑菜单
            if (settingsPanel != null) ClosePanel();
            OpenQuickMenu();
            e.Handled = true;
        };
        Loaded += OnWindowLoaded;
        Deactivated += (_, _) => ClosePanel();
        SizeChanged += (_, _) => { if (!inDrag) ScheduleReposition(); };
        Closed += (_, _) => Cleanup();
    }

    // ======================= lifecycle =======================

    public void Initialize()
    {
        lastOkUtc = DateTime.UtcNow;
        BuildTray();
        ApplyUiScale();
        ShowRest(); // 启动时还没有任务：先只显示鲸鱼娘本人，不挂空徽章/空文字框
        timer = new DispatcherTimer(DispatcherPriority.Render) { Interval = TimeSpan.FromMilliseconds(50) };
        timer.Tick += OnTimerTick;
        timer.Start();
        _ = PollLoop();
        if (!cfg.Ui.Hidden) Show();
        UpdateTrayText();
        HookPresentationEvents();
        SchedulePresentationNudges();
    }

    private void OnWindowLoaded(object sender, RoutedEventArgs e)
    {
        if (loaded) return;
        loaded = true;
        var wa = SystemParameters.WorkArea;
        if (cfg.Ui.X is double x && cfg.Ui.Y is double y && double.IsFinite(x) && double.IsFinite(y)) { anchorX = x; anchorY = y; }
        else { anchorX = wa.Right - 110; anchorY = wa.Bottom - 18; }
        Reposition();
        UpdateView();
        SchedulePresentationNudges();
    }

    private void Cleanup()
    {
        pollClosed = true;
        UnhookPresentationEvents();
        try { ClosePanel(); } catch { }
        try { timer?.Stop(); } catch { }
        try { if (tray != null) { tray.Visible = false; tray.Dispose(); tray = null; } } catch { }
    }

    // ======================= tray =======================

    private void BuildTray()
    {
        try
        {
            tray = new Forms.NotifyIcon();
            try { tray.Icon = Drawing.Icon.ExtractAssociatedIcon(Environment.ProcessPath ?? "") ?? Drawing.SystemIcons.Application; }
            catch { tray.Icon = Drawing.SystemIcons.Application; }
            tray.Text = "小鲸鱼进度桌宠";
            var menu = new Forms.ContextMenuStrip();
            trayToggle = new Forms.ToolStripMenuItem("隐藏桌宠", null, (_, _) => Dispatcher.BeginInvoke(new Action(ToggleVisibility)));
            var miSettings = new Forms.ToolStripMenuItem("设置…", null, (_, _) => Dispatcher.BeginInvoke(new Action(OpenSettings)));
            var miExit = new Forms.ToolStripMenuItem("退出桌宠（本次 DSH 运行期间不再自动出现）", null, (_, _) => Dispatcher.BeginInvoke(new Action(() => _ = ExitPetAsync())));
            menu.Items.Add(trayToggle);
            menu.Items.Add(miSettings);
            menu.Items.Add(new Forms.ToolStripSeparator());
            menu.Items.Add(miExit);
            tray.ContextMenuStrip = menu;
            tray.DoubleClick += (_, _) => Dispatcher.BeginInvoke(new Action(ToggleVisibility));
            tray.Visible = true;
        }
        catch { }
    }

    private void UpdateTrayText()
    {
        try { if (trayToggle != null) trayToggle.Text = IsVisible ? "隐藏桌宠" : "显示桌宠"; } catch { }
    }

    private void ToggleVisibility()
    {
        if (IsVisible) HidePet(); else ShowPet();
    }

    public void HidePet(bool persist = true)
    {
        Hide();
        cfg.Ui.Hidden = true;
        if (persist) api.SaveConfig(cfg);
        UpdateTrayText();
    }

    public void ShowPet()
    {
        cfg.Ui.Hidden = false;
        api.SaveConfig(cfg);
        Show();
        Topmost = true;
        UpdateTrayText();
        ScheduleReposition();
        SchedulePresentationNudges();
    }

    private async Task ExitPetAsync()
    {
        pollClosed = true;
        try { timer?.Stop(); } catch { }
        try { await api.QuitAsync(); } catch { }
        try { if (tray != null) { tray.Visible = false; tray.Dispose(); tray = null; } } catch { }
        Application.Current.Shutdown();
    }

    /// <summary>右键桌宠先出快捷菜单；菜单和托盘里的「设置」走这里，在她的正上方就地展开设置面板。</summary>
    public void OpenQuickMenu()
    {
        if (menuPanel != null) { ClosePanel(); return; }
        if (!IsVisible) return;
        ClosePanel();
        menuPanel = new QuickMenuPanel(this);
        panelHost.Content = menuPanel;
        panelHost.Visibility = Visibility.Visible;
        ScheduleReposition();
        Activate();
        Focus();
    }

    public void OpenSettingsFromMenu()
    {
        ClosePanel();
        OpenSettings();
    }

    public void OpenSummaryFromMenu()
    {
        ClosePanel();
        ToggleSummaryPanel();
    }

    public void HideFromMenu()
    {
        ClosePanel();
        HidePet();
    }

    public void ExitFromMenu()
    {
        ClosePanel();
        _ = ExitPetAsync();
    }

    private void HandleOverlayCommand(string type)
    {
        if (type == "show")
        {
            if (!IsVisible) ShowPet(); else Topmost = true;
        }
        else if (type == "open-settings")
        {
            if (!IsVisible) ShowPet();
            if (settingsPanel == null)
            {
                ClosePanel();
                OpenSettings();
            }
        }
    }

    /// <summary>打开内嵌设置面板（托盘 / 快捷菜单 / DSH 侧栏按钮）。</summary>
    public void OpenSettings()
    {
        if (settingsPanel != null) { ClosePanel(); return; }
        if (!IsVisible)
        {
            cfg.Ui.Hidden = false;
            api.SaveConfig(cfg);
            Show();
            Topmost = true;
            UpdateTrayText();
        }
        settingsPanel = new SettingsPanel(this);
        summaryPanel = null;
        menuPanel = null;
        panelHost.Content = settingsPanel;
        panelHost.Visibility = Visibility.Visible;
        ScheduleReposition();
        Activate();
        Focus();
    }

    private void ToggleSummaryPanel()
    {
        if (summaryPanel != null) { ClosePanel(); return; }
        if (!IsVisible) return;
        ClosePanel();
        summaryPanel = new SummaryPanel(this);
        settingsPanel = null;
        panelHost.Content = summaryPanel;
        panelHost.Visibility = Visibility.Visible;
        ScheduleReposition();
        Activate();
        Focus();
    }

    public void ClosePanel()
    {
        if (panelHost == null) return;
        try { settingsPanel?.DisposePanel(); } catch { }
        settingsPanel = null;
        summaryPanel = null;
        menuPanel = null;
        panelHost.Content = null;
        panelHost.Visibility = Visibility.Collapsed;
        ScheduleReposition();
    }

    /// <summary>在“总结哪条对话”面板里选中一条后调用：先提示正在翻记录，Host 的摘要结果随后以通知到达。</summary>
    public async void RequestConversationSummary(string id, string title)
    {
        ClosePanel();
        PushLocalBubble("summary_wait", $"正在翻「{title}」最近的记录，马上告诉你…", null);
        bool ok = false;
        try { ok = await api.RequestSummaryAsync(id); } catch { }
        if (!ok) PushLocalBubble("summary", "没能把总结请求送到 DSH 宿主（可能正在重载）。过一会儿再点我试试～", null);
    }

    private void PushLocalBubble(string kind, string text, string sound)
    {
        if (sound != null && cfg.Sound.Enabled && cfg.Sound.EventsFor(sound)) sounds.Play(sound, cfg.Sound.Volume);
        urgentQueue.Enqueue(new Notif { Seq = 0, Kind = kind, Text = text, Bubble = true, Persistent = false, Sound = null });
        if (currentNotif == null) TryShowNext();
        else if (!currentNotif.Persistent) { EndCurrent(); TryShowNext(); }
    }

    // ======================= geometry =======================

    /// <summary>设置面板也跟随桌宠尺寸缩放，但读起来仍要舒服：限制在 0.80–1.15 倍。</summary>
    public static double PanelScaleFor(int size) => Math.Clamp(size / 132.0, 0.80, 1.15);
    public double CurrentPanelScale => PanelScaleFor(cfg.Ui.Size);

    public void ApplyUiScale(bool scalePanel = true)
    {
        int size = Math.Clamp(cfg.Ui.Size, 72, 240);
        double s = size / 132.0;
        uiScale = s;
        petImage.Width = size; petImage.Height = size;
        mascotGrid.Width = size + 10 * s; mascotGrid.Height = size + 6 * s;
        petImage.Margin = new Thickness(0, 0, 0, Math.Max(2, 4 * s));
        double badge = Math.Clamp(Math.Round(36 * s), 22, 44);
        badgeBorder.Width = badge; badgeBorder.Height = badge; badgeBorder.CornerRadius = new CornerRadius(badge / 2);
        badgeText.FontSize = Math.Round(badge * 0.45);
        badgeBorder.Margin = new Thickness(Math.Max(1, size * 0.03), 0, 0, Math.Max(1, size * 0.04));
        badgeBorder.BorderThickness = new Thickness(Math.Max(1.2, 2 * s));
        // 下面常驻的状态胶囊跟着整个缩放：字号、行距、圆点、内边距、圆角、最大宽度都按比例走。
        pillDot.Width = Math.Max(6, 9 * s); pillDot.Height = pillDot.Width;
        pillDot.Margin = new Thickness(0, 1, Math.Max(4, 7 * s), 0);
        pillBorder.Padding = new Thickness(Math.Max(7, 12 * s), Math.Max(4, 7 * s), Math.Max(8, 14 * s), Math.Max(5, 8 * s));
        pillBorder.Margin = new Thickness(0, Math.Max(2, 4 * s), 0, 0);
        pillBorder.CornerRadius = new CornerRadius(Math.Max(10, 16 * s));
        pillBorder.BorderThickness = new Thickness(Math.Max(1.1, 1.6 * s));
        pillBorder.MaxWidth = Math.Min(470, Math.Max(196, 316 * s));
        double topFs = Math.Clamp(12.5 * s, 9.0, 23.0);
        double bottomFs = Math.Clamp(11.5 * s, 8.5, 21.0);
        topText.FontSize = topFs; bottomText.FontSize = bottomFs;
        bottomText.Margin = new Thickness(0, Math.Max(1, 2 * s), 0, 0);
        topText.MaxWidth = Math.Max(128, 272 * s); bottomText.MaxWidth = topText.MaxWidth;
        // 气泡文字也一起缩放，这样缩小桌宠时整块占位都会变小。
        double bpH = Math.Max(8, 14 * s), bpV = Math.Max(6, 10 * s);
        bubbleBorder.Padding = new Thickness(bpH, bpV, bpH, Math.Max(6, 11 * s));
        bubbleBorder.CornerRadius = new CornerRadius(Math.Max(10, 17 * s));
        bubbleBorder.BorderThickness = new Thickness(Math.Max(1.2, 2 * s));
        bubbleBorder.Margin = new Thickness(0, 0, 0, Math.Max(4, 7 * s));
        bubbleBorder.MaxWidth = Math.Min(520, Math.Max(200, 316 * s));
        bubbleText.FontSize = Math.Clamp(13.5 * s, 9.5, 22.0);
        bubbleText.LineHeight = Math.Max(15, bubbleText.FontSize * 1.6);
        double closeSize = Math.Clamp(22 * s, 16, 28);
        bubbleClose.Width = closeSize; bubbleClose.Height = closeSize;
        bubbleClose.FontSize = Math.Clamp(15 * s, 12, 19);
        bubbleClose.Margin = new Thickness(Math.Max(3, 6 * s), Math.Max(-4, -3 * s), 0, 0);
        bubbleText.MaxWidth = Math.Max(140, bubbleBorder.MaxWidth - bpH * 2 - 4 - closeSize - 6);
        tiledPanel.Margin = new Thickness(0, 0, 0, Math.Max(1, 2 * s));
        if (scalePanel) settingsPanel?.SetPanelScale(PanelScaleFor(size));
    }

    /// <summary>鼠标松开滑杆后再调用：把设置面板整体（含滑块、文字、控件）缩放到新尺寸对应的比例。</summary>
    public void ScaleSettingsPanelNow()
    {
        settingsPanel?.SetPanelScale(PanelScaleFor(cfg.Ui.Size));
        ScheduleReposition();
    }

    private void ScheduleReposition()
    {
        if (!loaded) return;
        Dispatcher.BeginInvoke(DispatcherPriority.Loaded, new Action(Reposition));
    }

    private void Reposition()
    {
        if (!loaded || !IsVisible) return;
        if (anchorX is not double ax || anchorY is not double ay) return;
        double w = ActualWidth, h = ActualHeight;
        if (double.IsNaN(w) || double.IsNaN(h) || w <= 0 || h <= 0) return;
        var wa = SystemParameters.WorkArea;
        double left = ax - w / 2.0;
        double top = ay - h;
        left = Math.Max(wa.Left, Math.Min(wa.Right - w, left));
        top = Math.Max(wa.Top, Math.Min(wa.Bottom - h, top));
        Left = left;
        Top = top;
    }

    private void OnDragStart(object sender, MouseButtonEventArgs e)
    {
        if (e.LeftButton != MouseButtonState.Pressed) return;
        var startPos = Forms.Cursor.Position;
        bool isPet = ReferenceEquals(sender, mascotGrid) || ReferenceEquals(sender, petImage);
        inDrag = true;
        try { DragMove(); } catch { }
        inDrag = false;
        var endPos = Forms.Cursor.Position;
        int dx = endPos.X - startPos.X, dy = endPos.Y - startPos.Y;
        if (dx * dx + dy * dy <= 25)
        {
            // 没有真正移动：这是一下“点击”，不是拖动。点鲸鱼娘弹出“总结哪条对话”的小选择面板。
            if (isPet) ToggleSummaryPanel();
        }
        else AfterDrag();
        e.Handled = true;
    }

    private void AfterDrag()
    {
        double left = Left, top = Top, w = ActualWidth, h = ActualHeight;
        const double pad = 12, threshold = 26;
        var wa = SystemParameters.WorkArea;
        if (cfg.Ui.Snap)
        {
            double vl = left + pad, vr = left + w - pad, vt = top + pad, vb = top + h - pad;
            if (Math.Abs(vl - wa.Left) <= threshold) left += wa.Left - vl;
            else if (Math.Abs(vr - wa.Right) <= threshold) left += wa.Right - vr;
            if (Math.Abs(vt - wa.Top) <= threshold) top += wa.Top - vt;
            else if (Math.Abs(vb - wa.Bottom) <= threshold) top += wa.Bottom - vb;
            Left = left; Top = top;
        }
        anchorX = left + w / 2.0;
        anchorY = top + h;
        cfg.Ui.X = Math.Round(anchorX.Value);
        cfg.Ui.Y = Math.Round(anchorY.Value);
        api.SaveConfig(cfg);
    }

    public void ResetPosition()
    {
        var wa = SystemParameters.WorkArea;
        anchorX = wa.Right - 110;
        anchorY = wa.Bottom - 18;
        cfg.Ui.X = Math.Round(anchorX.Value);
        cfg.Ui.Y = Math.Round(anchorY.Value);
        api.SaveConfig(cfg);
        Reposition();
    }

    // ======================= host bridge =======================

    public Config GetConfig() => cfg;
    public Snapshot GetSnapshot() => snap;

    public void ApplyConfigFromSettings(Config next, bool scalePanel = true)
    {
        cfg = next;
        api.SaveConfig(cfg);
        ApplyUiScale(scalePanel);
        UpdateView();
        ScheduleReposition();
    }

    public bool HasLastSummary => lastSummaryBubble != null && !string.IsNullOrWhiteSpace(lastSummaryBubble.Text);
    public string LastSummaryTitle => lastSummaryBubble?.Title ?? "";

    /// <summary>重新显示上一条成功的总结气泡：零 token，纯本地回放。</summary>
    public void ReplayLastSummary()
    {
        ClosePanel();
        if (!HasLastSummary)
        {
            PushLocalBubble("summary_wait", "还没有可以重播的总结。点我选一条对话，先总结一次吧～", null);
            return;
        }
        PushLocalBubble("summary", lastSummaryBubble.Text, "progress");
    }

    private void DismissCurrentBubble()
    {
        if (currentNotif == null) return;
        EndCurrent();
        TryShowNext();
        UpdateView();
    }

    public void PlayTestSound(string kind)
    {
        sounds.Play(kind, cfg.Sound.Volume);
    }

    private async Task PollLoop()
    {
        while (!pollClosed)
        {
            Snapshot s = null;
            try { s = await api.FetchAsync(); } catch { }
            if (pollClosed) break;
            // Host 正常热重载只断一两秒；若 DSH 退出 / 插件被停用，断开十几秒后桌宠自行退场，不留下孤儿窗口。
            double sinceOk = (DateTime.UtcNow - lastOkUtc).TotalSeconds;
            if ((everOnline && sinceOk > 15) || (!everOnline && sinceOk > 30))
            {
                pollClosed = true;
                try { timer?.Stop(); } catch { }
                Application.Current.Shutdown();
                break;
            }
            try
            {
                if (s != null) OnSnapshot(s);
                else UpdateView();
            }
            catch { }
            try { await Task.Delay(s != null ? 300 : 650); } catch { }
        }
    }

    private void OnSnapshot(Snapshot s)
    {
        everOnline = true;
        lastOkUtc = DateTime.UtcNow;
        bool first = snap == null;
        snap = s;
        if (s.Command != null && s.Command.Seq > lastCommandSeq)
        {
            lastCommandSeq = s.Command.Seq;
            try { HandleOverlayCommand(s.Command.Type); } catch { }
        }
        if (s.LastSummary != null && !string.IsNullOrWhiteSpace(s.LastSummary.Text))
        {
            if (lastSummaryBubble == null || lastSummaryBubble.Seq != s.LastSummary.Seq)
            {
                lastSummaryBubble = new Notif
                {
                    Seq = s.LastSummary.Seq, Kind = "summary", SessionId = s.LastSummary.SessionId,
                    Title = s.LastSummary.Title, Text = s.LastSummary.Text, Bubble = true, Persistent = false,
                };
            }
        }
        if (!adoptedConfig && s.Config != null)
        {
            cfg = s.Config;
            adoptedConfig = true;
            ApplyUiScale();
            ScheduleReposition();
        }
        if (lastNotifSeq < 0) lastNotifSeq = s.MaxNotifSeq;
        var fresh = s.Notifications.Where(n => n.Seq > lastNotifSeq).OrderBy(n => n.Seq).ToList();
        if (s.MaxNotifSeq > lastNotifSeq) lastNotifSeq = s.MaxNotifSeq;
        foreach (var n in fresh)
        {
            if (n.Sound != null && cfg.Sound.Enabled && cfg.Sound.EventsFor(n.Kind))
                sounds.Play(n.Sound, cfg.Sound.Volume);
            if (n.Bubble && !string.IsNullOrWhiteSpace(n.Text))
            {
                if (n.Persistent) urgentQueue.Enqueue(n); else if (n.Kind == "progress") progressQueue.Enqueue(n); else urgentQueue.Enqueue(n);
                if (progressQueue.Count > 6) progressQueue.Dequeue();
            }
        }
        if (fresh.Count > 0)
        {
            if (currentNotif == null) TryShowNext();
            else if (!currentNotif.Persistent && urgentQueue.Count > 0) { EndCurrent(); TryShowNext(); }
        }
        if (fresh.Count > 0 || first || IsVisible) UpdateView();
        settingsPanel?.OnSnapshot(s);
        summaryPanel?.OnSnapshot(s);
        menuPanel?.Refresh();
    }

    // ======================= bubble queue =======================

    private bool IsStillPending(Notif n)
    {
        if (snap == null) return true;
        var s = snap.Sessions.FirstOrDefault(x => x.Id == n.SessionId);
        if (s == null) return false;
        if (n.Kind == "approval") return s.PendingApproval != null || s.State == "waiting_approval";
        if (n.Kind == "question") return s.PendingQuestion != null || s.State == "waiting_question";
        return false;
    }

    private void TryShowNext()
    {
        while (currentNotif == null && (urgentQueue.Count > 0 || progressQueue.Count > 0))
        {
            var n = urgentQueue.Count > 0 ? urgentQueue.Dequeue() : progressQueue.Dequeue();
            if (!n.Bubble || string.IsNullOrWhiteSpace(n.Text)) continue;
            if (n.Persistent && !IsStillPending(n)) continue;
            ShowBubble(n);
            break;
        }
        ScheduleReposition();
    }

    private void ShowBubble(Notif n)
    {
        currentNotif = n;
        bubbleText.Text = n.Text;
        bubbleBorder.BorderBrush = KindAccent(n.Kind);
        bubbleBorder.Visibility = Visibility.Visible;
        bubbleUntil = DateTime.UtcNow.AddSeconds(n.Persistent ? 3600 : Math.Clamp(BubbleSeconds(n.Kind), 3, 60));
        ScheduleReposition();
    }

    private void EndCurrent()
    {
        currentNotif = null;
        bubbleBorder.Visibility = Visibility.Collapsed;
        ScheduleReposition();
    }

    private void OnTimerTick(object sender, EventArgs e)
    {
        if (!IsVisible) return;
        MaybeNudgePresentation();
        double t = Environment.TickCount64 / 1000.0;
        ApplyMotion(t);
        if (currentNotif != null)
        {
            bool expired = currentNotif.Persistent ? !IsStillPending(currentNotif) : DateTime.UtcNow >= bubbleUntil;
            if (expired)
            {
                EndCurrent();
                TryShowNext();
                UpdateView();
            }
        }
    }

    // ======================= presentation watchdog =======================

    private void HookPresentationEvents()
    {
        if (presentationEventsHooked) return;
        try
        {
            SystemEvents.SessionSwitch += OnSystemSessionSwitch;
            SystemEvents.DisplaySettingsChanged += OnSystemDisplaySettingsChanged;
            SystemEvents.PowerModeChanged += OnSystemPowerModeChanged;
            presentationEventsHooked = true;
        }
        catch { }
    }

    private void UnhookPresentationEvents()
    {
        if (!presentationEventsHooked) return;
        presentationEventsHooked = false;
        try { SystemEvents.SessionSwitch -= OnSystemSessionSwitch; } catch { }
        try { SystemEvents.DisplaySettingsChanged -= OnSystemDisplaySettingsChanged; } catch { }
        try { SystemEvents.PowerModeChanged -= OnSystemPowerModeChanged; } catch { }
    }

    private void OnSystemSessionSwitch(object sender, SessionSwitchEventArgs e)
    {
        if (e.Reason == SessionSwitchReason.SessionUnlock
            || e.Reason == SessionSwitchReason.SessionLogon
            || e.Reason == SessionSwitchReason.ConsoleConnect
            || e.Reason == SessionSwitchReason.RemoteConnect)
            InvokeOnUi(SchedulePresentationNudges);
    }

    private void OnSystemDisplaySettingsChanged(object sender, EventArgs e) => InvokeOnUi(SchedulePresentationNudges);

    private void OnSystemPowerModeChanged(object sender, PowerModeChangedEventArgs e)
    {
        if (e.Mode == PowerModes.Resume) InvokeOnUi(SchedulePresentationNudges);
    }

    private void InvokeOnUi(Action action)
    {
        if (pollClosed) return;
        try
        {
            if (Dispatcher.CheckAccess()) action();
            else Dispatcher.BeginInvoke(action);
        }
        catch { }
    }

    /// <summary>尽快安排 3 次启动期强制重绘，并重置周期校验时间。</summary>
    private void SchedulePresentationNudges()
    {
        startupNudgesLeft = 3;
        nextStartupNudgeUtc = DateTime.UtcNow.AddMilliseconds(450);
        nextSteadyNudgeUtc = DateTime.UtcNow.AddSeconds(30);
    }

    private void MaybeNudgePresentation()
    {
        var now = DateTime.UtcNow;
        if (startupNudgesLeft > 0 && now >= nextStartupNudgeUtc)
        {
            // 启动期不因“窗口处于激活态”而跳过：空白的分层窗口同样可能持有焦点。只在用户正拖动时让路。
            if (inDrag) { nextStartupNudgeUtc = now.AddMilliseconds(300); return; }
            startupNudgesLeft--;
            nextStartupNudgeUtc = now.AddMilliseconds(startupNudgesLeft == 2 ? 900 : startupNudgesLeft == 1 ? 2500 : 0);
            NudgePresentation();
            if (startupNudgesLeft == 0) nextStartupNudgeUtc = DateTime.MaxValue;
            return;
        }
        if (now >= nextSteadyNudgeUtc)
        {
            nextSteadyNudgeUtc = now.AddSeconds(30);
            if (!inDrag && !IsActive) NudgePresentation();
        }
    }

    /// <summary>把分层窗口宽度 +1px 再还原：触发一次真实的 WM_SIZE，让 WPF 重建表面并重新提交已绘制的画面。</summary>
    private void NudgePresentation()
    {
        if (nudgeRestoreQueued || !IsVisible || !loaded) return;
        try
        {
            var hwnd = new WindowInteropHelper(this).Handle;
            if (hwnd == IntPtr.Zero) return;
            if (!GetWindowRect(hwnd, out var r)) return;
            int w = r.Right - r.Left, h = r.Bottom - r.Top;
            if (w <= 0 || h <= 0) return;
            if (!SetWindowPos(hwnd, IntPtr.Zero, 0, 0, w + 1, h, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE)) return;
            nudgeRestoreQueued = true;
            Dispatcher.BeginInvoke(new Action(() =>
            {
                nudgeRestoreQueued = false;
                try
                {
                    if (IsVisible) SetWindowPos(hwnd, IntPtr.Zero, 0, 0, w, h, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
                    ScheduleReposition();
                }
                catch { }
            }), DispatcherPriority.ApplicationIdle);
        }
        catch { }
    }

    private void ApplyMotion(double t)
    {
        double bob = visualState switch
        {
            "thinking" => Math.Sin(t * 2.3) * 3.0,
            "working" => Math.Sin(t * 2.8) * 2.2,
            "done" => -Math.Abs(Math.Sin(t * 3.0)) * 3.0,
            "waiting_approval" or "waiting_question" => 0,
            "idle" => Math.Sin(t * 1.3) * 1.1,
            "rest" => Math.Sin(t * 1.15) * 1.6,
            _ => 0,
        };
        petBob.Y = bob;
        double pulse = 1.0;
        if (visualState == "waiting_approval" || visualState == "waiting_question") pulse = 1.0 + 0.09 * Math.Max(0, Math.Sin(t * 5.4));
        badgeScale.ScaleX = pulse; badgeScale.ScaleY = pulse;
    }

    // ======================= rendering =======================

    private static string StateColor(string state) => state switch
    {
        "thinking" => "#6366F1",
        "working" => "#0EA5E9",
        "waiting_approval" => "#F97316",
        "waiting_question" => "#8B5CF6",
        "done" => "#10B981",
        "error" => "#EF4444",
        "stopped" => "#64748B",
        _ => "#94A3B8",
    };

    private static string StateGlyph(string state) => state switch
    {
        "thinking" => "想",
        "working" => "干",
        "waiting_approval" => "审",
        "waiting_question" => "?",
        "done" => "✓",
        "error" => "!",
        "stopped" => "停",
        _ => "歇",
    };

    private static Brush KindAccent(string kind) => kind switch
    {
        "approval" => Hex("#F97316"),
        "question" => Hex("#8B5CF6"),
        "done" => Hex("#10B981"),
        "error" => Hex("#EF4444"),
        "summary" => Hex("#4263EB"),
        "summary_wait" => Hex("#64748B"),
        _ => Hex("#0D9488"),
    };

    private double BubbleSeconds(string kind) => kind switch
    {
        "progress" => cfg.Bubble.Seconds.Progress,
        "done" => cfg.Bubble.Seconds.Done,
        "error" => cfg.Bubble.Seconds.Error,
        "approval" => cfg.Bubble.Seconds.Approval,
        "question" => cfg.Bubble.Seconds.Question,
        "summary" => 32,
        "summary_wait" => 30,
        _ => cfg.Bubble.Seconds.Question,
    };

    private void SetBadge(string state)
    {
        visualState = state;
        if (!isResting)
        {
            var sprite = SpriteForState(state ?? "idle") ?? baseImage;
            if (sprite != null && !ReferenceEquals(petImage.Source, sprite)) petImage.Source = sprite;
        }
        badgeBorder.Background = Hex(StateColor(state));
        badgeText.Text = StateGlyph(state);
    }

    private void SetPill(string state, string top, string bottom)
    {
        pillDot.Fill = Hex(StateColor(state));
        topText.Inlines.Clear();
        var idx = top.IndexOf(" · ", StringComparison.Ordinal);
        if (idx > 0)
        {
            topText.Inlines.Add(new Run(top.Substring(0, idx)) { FontWeight = FontWeights.SemiBold });
            topText.Inlines.Add(new Run(top.Substring(idx)));
        }
        else topText.Inlines.Add(new Run(top) { FontWeight = FontWeights.SemiBold });
        bottomText.Text = bottom;
        bottomText.Visibility = string.IsNullOrEmpty(bottom) ? Visibility.Collapsed : Visibility.Visible;
    }

    private static bool IsTerminalState(string state) => state == "done" || state == "error" || state == "stopped";

    /// <summary>“什么都没有”的静息态：只留鲸鱼娘本人（如放了 whale-girl-rest.png 就用专属立绘），藏起徽章、文字胶囊和平铺卡片。</summary>
    private void ShowRest()
    {
        if (!isResting)
        {
            isResting = true;
            petImage.Source = restImage ?? baseImage;
        }
        visualState = "rest";
        badgeBorder.Visibility = Visibility.Collapsed;
        pillBorder.Visibility = Visibility.Collapsed;
        tiledPanel.Visibility = Visibility.Collapsed;
        if (tiledPanel.Children.Count > 0) tiledPanel.Children.Clear();
        ScheduleReposition();
    }

    private void LeaveRest()
    {
        if (!isResting) return;
        isResting = false;
        badgeBorder.Visibility = Visibility.Visible;
        ScheduleReposition();
    }

    private BitmapImage SpriteForState(string state) => state switch
    {
        "rest" => restImage,
        "thinking" or "working" => workImage,
        "waiting_approval" or "waiting_question" => waitImage,
        "done" => doneImage,
        "error" => errorImage,
        _ => baseImage, // stopped / idle / offline 用母版
    };

    private void UpdateView()
    {
        if (snap == null)
        {
            if (!api.Online)
            {
                LeaveRest();
                SetBadge("idle");
                SetPill("idle", "小鲸鱼在等 DSH…", "正在连接状态源");
                pillBorder.Visibility = Visibility.Visible;
                ScheduleReposition();
            }
            else ShowRest();
            return;
        }
        if (!api.Online)
        {
            LeaveRest();
            SetBadge("idle");
            SetPill("idle", "小鲸鱼在找 DSH…", "连接暂时断开，正在重连");
            pillBorder.Visibility = Visibility.Visible;
            ScheduleReposition();
            return;
        }
        long restMs = Math.Max(5, cfg.Ui.RestAfterSec) * 1000L;
        long nowServer = snap.ServerTime;
        string mode = snap.Mode ?? "rotate";
        if (mode == "tiled")
        {
            // 平铺：只显示进行中的会话，以及刚结束、仍在“完成后停留”时间内的会话；时间到就撤掉卡片。
            var active = snap.Sessions.Where(x => (x.Active && !IsTerminalState(x.State)) || (IsTerminalState(x.State) && nowServer - x.UpdatedAt < restMs)).ToList();
            if (active.Count > 0)
            {
                LeaveRest();
                RenderTiles(active);
                tiledPanel.Visibility = Visibility.Visible;
                pillBorder.Visibility = Visibility.Collapsed;
                string primary = active.FirstOrDefault(x => x.State == "waiting_approval")?.State
                    ?? active.FirstOrDefault(x => x.State == "waiting_question")?.State
                    ?? active.FirstOrDefault(x => x.Active)?.State
                    ?? active.FirstOrDefault(x => x.State == "error")?.State
                    ?? active.FirstOrDefault(x => x.State == "done")?.State
                    ?? "idle";
                SetBadge(primary);
            }
            else
            {
                ShowRest();
            }
            ScheduleReposition();
            return;
        }
        SessionView sv = snap.SpotlightId != null ? snap.Sessions.FirstOrDefault(x => x.Id == snap.SpotlightId) : null;
        // 轮换模式下，如果聚光灯还停在已经收场的会话，而别的会话又已经在干活，就自动把画面交给正在干的会话。
        if (mode == "rotate" && (sv == null || sv.State == "idle" || (IsTerminalState(sv.State ?? "") && nowServer - sv.UpdatedAt >= restMs)))
        {
            var alt = snap.Sessions
                .Where(x => x.Active || x.State == "waiting_approval" || x.State == "waiting_question")
                .OrderByDescending(x => x.State == "waiting_approval")
                .ThenByDescending(x => x.State == "waiting_question")
                .ThenByDescending(x => x.UpdatedAt)
                .FirstOrDefault();
            if (alt != null) sv = alt;
        }
        if (sv == null || sv.State == "idle" || (IsTerminalState(sv.State ?? "") && nowServer - sv.UpdatedAt >= restMs))
        {
            ShowRest();
            return;
        }
        LeaveRest();
        tiledPanel.Visibility = Visibility.Collapsed;
        pillBorder.Visibility = Visibility.Visible;
        badgeBorder.Visibility = Visibility.Visible;
        SetBadge(sv.State ?? "idle");
        string top = $"「{sv.Title}」 · {sv.Activity}";
        string bottom = string.IsNullOrEmpty(sv.EtaText) ? sv.TimeText : $"{sv.TimeText} · {sv.EtaText}";
        if (string.IsNullOrEmpty(bottom)) bottom = "现在没有在跑任务";
        SetPill(sv.State ?? "idle", top, bottom);
        ScheduleReposition();
    }

    private void RenderTiles(List<SessionView> list)
    {
        tiledPanel.Children.Clear();
        double s = uiScale;
        double tileW = Math.Min(470, Math.Max(200, 300 * s));
        double fs1 = Math.Clamp(12.5 * s, 9.0, 19.0), fs2 = Math.Clamp(11.5 * s, 8.5, 17.5);
        int shown = 0;
        foreach (var sv in list.OrderByDescending(x => x.State == "waiting_approval").ThenByDescending(x => x.State == "waiting_question").ThenByDescending(x => x.Active).ThenByDescending(x => x.UpdatedAt))
        {
            if (shown >= 7) break;
            shown++;
            var dot = new Ellipse { Width = Math.Max(6, 9 * s), Height = Math.Max(6, 9 * s), Fill = Hex(StateColor(sv.State ?? "idle")), VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(0, Math.Max(3, 5 * s), Math.Max(4, 8 * s), 0) };
            var t1 = new TextBlock { FontSize = fs1, Foreground = Ink, TextTrimming = TextTrimming.CharacterEllipsis, TextWrapping = TextWrapping.NoWrap, FontFamily = new FontFamily(UiFont) };
            t1.Inlines.Add(new Run($"「{sv.Title}」") { FontWeight = FontWeights.SemiBold });
            t1.Inlines.Add(new Run(" · " + sv.Activity));
            var extra = string.IsNullOrEmpty(sv.EtaText) ? sv.TimeText : $"{sv.TimeText} · {sv.EtaText}";
            var t2 = new TextBlock { FontSize = fs2, Foreground = Muted, TextTrimming = TextTrimming.CharacterEllipsis, TextWrapping = TextWrapping.NoWrap, Margin = new Thickness(0, Math.Max(1, 2 * s), 0, 0), FontFamily = new FontFamily(UiFont), Text = string.IsNullOrEmpty(extra) ? "空闲中" : extra };
            var texts = new StackPanel { Orientation = Orientation.Vertical };
            texts.Children.Add(t1);
            texts.Children.Add(t2);
            var row = new DockPanel();
            DockPanel.SetDock(dot, Dock.Left);
            row.Children.Add(dot);
            row.Children.Add(texts);
            var accent = sv.State switch { "waiting_approval" => "#FDBA74", "waiting_question" => "#C4B5FD", "error" => "#FCA5A5", "done" => "#6EE7B7", "working" => "#7DD3FC", "thinking" => "#A5B4FC", _ => "#CBD5E1" };
            var card = new Border
            {
                Width = tileW, Background = White, CornerRadius = new CornerRadius(Math.Max(9, 13 * s)), BorderBrush = Hex(accent), BorderThickness = new Thickness(Math.Max(1.1, 1.5 * s)),
                Padding = new Thickness(Math.Max(7, 11 * s), Math.Max(5, 8 * s), Math.Max(8, 12 * s), Math.Max(6, 9 * s)), Margin = new Thickness(0, 0, 0, Math.Max(3, 6 * s)), Child = row, Effect = FlatShadow(),
                Cursor = Cursors.SizeAll, ToolTip = "左键拖动 · 右键设置",
            };
            card.MouseLeftButtonDown += OnDragStart;
            tiledPanel.Children.Add(card);
        }
    }
}

internal static class EventFlagsExtensions
{
    public static bool EventsFor(this SoundConfig s, string kind) => kind switch
    {
        "approval" => s.Events.Approval,
        "question" => s.Events.Question,
        "done" => s.Events.Done,
        "error" => s.Events.Error,
        "progress" => s.Events.Progress,
        _ => false,
    };
}
