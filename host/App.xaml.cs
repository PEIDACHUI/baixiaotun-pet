using System.IO;
using System.Windows;
using Application = System.Windows.Application;

namespace ChunZhiPet;

public partial class App : Application
{
    public static string AppRoot { get; private set; } = string.Empty;
    public static string WebRoot => Path.Combine(AppRoot, "web");
    public static string SkinsRoot => Path.Combine(AppRoot, "skins");

    public static TrayController? CurrentTray { get; private set; }

    private PetWindow? _pet;
    private TrayController? _tray;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        AppDomain.CurrentDomain.UnhandledException += (_, args) =>
            PetWindow.Log("fatal: " + args.ExceptionObject);
        DispatcherUnhandledException += (_, args) =>
        {
            PetWindow.Log("dispatcher: " + args.Exception);
            args.Handled = true;
        };

        AppRoot = AppContext.BaseDirectory;

        var settings = AppSettings.Load();
        _pet = new PetWindow(settings);
        _pet.Show();

        _tray = new TrayController(_pet, settings);
        CurrentTray = _tray;
        _tray.Attach();
    }

    protected override void OnExit(ExitEventArgs e)
    {
        _tray?.Dispose();
        _pet?.SavePosition();
        base.OnExit(e);
    }
}