using System;
using System.IO;
using System.Threading;
using System.Windows;

namespace StatusPet;

public static class Program
{
    [STAThread]
    public static void Main()
    {
        using var mutex = new Mutex(true, @"Local\DSHStatusPetOverlay", out var createdNew);
        if (!createdNew) return; // 已有实例在跑：它会自己重连新的 Host 端口

        var home = Environment.GetEnvironmentVariable("DSH_STATUS_PET_HOME");
        if (string.IsNullOrWhiteSpace(home))
        {
            var dshHome = Environment.GetEnvironmentVariable("DSH_HOME");
            if (string.IsNullOrWhiteSpace(dshHome)) dshHome = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".dsh");
            home = Path.Combine(dshHome, "status-pet");
        }
        var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
        app.Startup += (_, _) =>
        {
            var api = new ApiClient(home);
            var pet = new PetWindow(api);
            pet.Initialize();
        };
        app.Run();
        GC.KeepAlive(mutex);
    }
}
