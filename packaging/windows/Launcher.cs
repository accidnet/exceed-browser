using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

[assembly: AssemblyTitle("Exceed Browser")]
[assembly: AssemblyProduct("Exceed Browser")]
[assembly: AssemblyCompany("Exceed Browser contributors")]
[assembly: AssemblyVersion("0.1.2.0")]

internal static class Launcher
{
    [STAThread]
    private static int Main(string[] args)
    {
        string home = AppDomain.CurrentDomain.BaseDirectory;
        string profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                                      "Exceed Browser", "User Data");
        string browser = Path.Combine(home, "engine", "chrome.exe");
        try
        {
            Directory.CreateDirectory(profile);
            // Chromium splits this switch on commas. Resolve it from the engine directory.
            string switches = "--user-data-dir=\"" + profile + "\" --load-extension=../extension " +
                              "--no-first-run --no-default-browser-check";
            // Windows may pass an untrusted URL from another application. Never forward switches.
            if (args.Length > 0)
            {
                Uri url;
                if (args.Length != 1 || !Uri.TryCreate(args[0], UriKind.Absolute, out url) ||
                    (url.Scheme != Uri.UriSchemeHttps && url.Scheme != Uri.UriSchemeHttp))
                    throw new ArgumentException("HTTP 또는 HTTPS 웹 주소만 열 수 있습니다.");
                switches += " \"" + url.AbsoluteUri.Replace("\"", "%22") + "\"";
            }
            var start = new ProcessStartInfo(browser, switches) { UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(browser) };
            start.EnvironmentVariables["ComSpec"] = Path.Combine(Environment.SystemDirectory, "cmd.exe");
            Process.Start(start);
            return 0;
        }
        catch (Exception e)
        {
            MessageBox.Show(e.Message, "Exceed Browser", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
