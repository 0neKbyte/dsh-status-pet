using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using System.Windows.Media.Effects;

namespace StatusPet;

/// <summary>右键鲸鱼娘弹出的快捷菜单：打开设置 / 总结对话 / 重播上一条 / 隐藏到托盘 / 退出桌宠。</summary>
public class QuickMenuPanel : UserControl
{
    private readonly PetWindow pet;
    private Button replayButton;
    private const string FontName = "Microsoft YaHei UI";
    private static readonly Brush Ink = Hex("#1E293B");
    private static readonly Brush Muted = Hex("#5B6B82");
    private static readonly Brush PageBg = Hex("#F3F7FF");

    public QuickMenuPanel(PetWindow pet)
    {
        this.pet = pet;
        FontFamily = new FontFamily(FontName);
        Foreground = Ink;
        UseLayoutRounding = true;
        SnapsToDevicePixels = true;
        Content = Build();
        Refresh();
    }

    private static SolidColorBrush Hex(string hex)
    {
        var b = (SolidColorBrush)new BrushConverter().ConvertFromString(hex);
        b.Freeze();
        return b;
    }

    private static Button MenuButton(string text, string bgHex, string fgHex, RoutedEventHandler click, bool bold = false)
    {
        var b = new Button
        {
            Content = text, Foreground = Hex(fgHex), Background = Hex(bgHex), BorderThickness = new Thickness(0),
            Padding = new Thickness(12, 8, 12, 9), Margin = new Thickness(0, 0, 0, 5), Width = 186, Height = 34,
            FontSize = 12.5, FontWeight = bold ? FontWeights.Bold : FontWeights.SemiBold, FontFamily = new FontFamily(FontName),
            Cursor = System.Windows.Input.Cursors.Hand, Focusable = false, FocusVisualStyle = null, HorizontalContentAlignment = HorizontalAlignment.Left,
        };
        var tpl = new ControlTemplate(typeof(Button));
        var border = new FrameworkElementFactory(typeof(Border));
        border.SetValue(Border.CornerRadiusProperty, new CornerRadius(10));
        border.SetValue(Border.BackgroundProperty, new TemplateBindingExtension(BackgroundProperty));
        border.SetValue(Border.PaddingProperty, new TemplateBindingExtension(PaddingProperty));
        var cp = new FrameworkElementFactory(typeof(ContentPresenter));
        cp.SetValue(HorizontalAlignmentProperty, HorizontalAlignment.Left);
        cp.SetValue(VerticalAlignmentProperty, VerticalAlignment.Center);
        border.AppendChild(cp);
        tpl.VisualTree = border;
        b.Template = tpl;
        b.Click += click;
        return b;
    }

    private UIElement Build()
    {
        var panel = new StackPanel { Orientation = Orientation.Vertical };
        var head = new DockPanel { Margin = new Thickness(2, 0, 2, 8) };
        var dot = new System.Windows.Shapes.Ellipse { Width = 8, Height = 8, Fill = Hex("#4263EB"), VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 0, 6, 0) };
        DockPanel.SetDock(dot, Dock.Left);
        head.Children.Add(dot);
        head.Children.Add(new TextBlock { Text = "小鲸鱼进度桌宠", Foreground = Ink, FontSize = 12.5, FontWeight = FontWeights.Bold });
        panel.Children.Add(head);

        panel.Children.Add(MenuButton("打开设置…", "#4263EB", "#FFFFFF", (_, _) => pet.OpenSettingsFromMenu(), true));
        panel.Children.Add(MenuButton("总结一条对话…", "#E8F0FF", "#3156D3", (_, _) => pet.OpenSummaryFromMenu()));
        replayButton = MenuButton("重播上一条总结", "#E8F0FF", "#3156D3", (_, _) => pet.ReplayLastSummary());
        panel.Children.Add(replayButton);

        var sep = new Border { Height = 1, Background = Hex("#D7E3FA"), Margin = new Thickness(2, 3, 2, 8) };
        panel.Children.Add(sep);
        panel.Children.Add(MenuButton("隐藏到托盘", "#EEF3FF", "#334155", (_, _) => pet.HideFromMenu()));
        panel.Children.Add(MenuButton("退出桌宠", "#FEE2E2", "#B91C1C", (_, _) => pet.ExitFromMenu()));
        panel.Children.Add(new TextBlock
        {
            Text = "隐藏或退出后，都可以点 DSH 左侧栏底部带小鲸鱼图标的「启动桌宠 / 桌宠运行中」按钮重新启动或找回它。",
            Foreground = Muted, FontSize = 10.5, TextWrapping = TextWrapping.Wrap, LineHeight = 16.5, Margin = new Thickness(2, 3, 2, 0),
        });
        return new Border
        {
            Width = 208, Background = PageBg, CornerRadius = new CornerRadius(16), BorderBrush = Hex("#C7D7FE"), BorderThickness = new Thickness(1.5),
            Padding = new Thickness(11, 11, 11, 10), Effect = new DropShadowEffect { ShadowDepth = 3, Direction = 270, Color = Color.FromRgb(30, 58, 138), Opacity = 0.16, BlurRadius = 0.01 },
            Child = panel, SnapsToDevicePixels = true,
        };
    }

    public void Refresh()
    {
        if (replayButton == null) return;
        bool has = pet.HasLastSummary;
        replayButton.IsEnabled = has;
        replayButton.Opacity = has ? 1.0 : 0.42;
        replayButton.ToolTip = has ? "重新显示：" + pet.LastSummaryTitle + "（本地回放，不花 token）" : "还没有可以重播的总结";
    }
}
