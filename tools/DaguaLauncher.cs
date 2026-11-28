using System;
using System.Diagnostics;
using System.IO;

class DaguaLauncher
{
    [STAThread]
    static void Main()
    {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        string script = Path.Combine(root, "open-canvas.ps1");
        if (!File.Exists(script)) return;

        var info = new ProcessStartInfo("powershell.exe");
        info.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + script + "\"";
        info.WorkingDirectory = root;
        info.UseShellExecute = false;
        info.CreateNoWindow = true;
        Process.Start(info);
    }
}
