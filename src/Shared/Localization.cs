using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;

namespace MarkdownEditor;

internal static class L
{
    private static readonly Dictionary<string, string> Ukrainian = ReadTranslations();
    public static string Language { get; } = SelectLanguage(WindowsUiLanguage());

    public static string SelectLanguage(string? windowsUiLanguage)
    {
        var language = (windowsUiLanguage ?? "").Split('-')[0];
        return language.Equals("uk", StringComparison.OrdinalIgnoreCase) || language.Equals("ru", StringComparison.OrdinalIgnoreCase) ? "uk" : "en";
    }

    public static string Text(string english, params object[] arguments) => ForLanguage(Language, english, arguments);

    public static string ForLanguage(string language, string english, params object[] arguments)
    {
        var text = SelectLanguage(language) == "uk" && Ukrainian.TryGetValue(english, out var translated) ? translated : english;
        return arguments.Length == 0 ? text : string.Format(CultureInfo.InvariantCulture, text, arguments);
    }

    private static Dictionary<string, string> ReadTranslations()
    {
        using var stream = typeof(L).Assembly.GetManifestResourceStream("MarkdownEditor.strings.tsv")
            ?? throw new InvalidOperationException("Missing localization resources.");
        using var reader = new StreamReader(stream, Encoding.UTF8);
        var result = new Dictionary<string, string>(StringComparer.Ordinal);
        string? line;
        while ((line = reader.ReadLine()) != null)
        {
            var fields = line.Split('\t');
            if (fields.Length != 2) throw new InvalidDataException("Invalid localization resource.");
            result.Add(fields[0], fields[1]);
        }
        return result;
    }

    private static string WindowsUiLanguage()
    {
        // This is the user's Windows display language, independent of regional formats and keyboards.
        if (Environment.OSVersion.Platform == PlatformID.Win32NT)
            return CultureInfo.GetCultureInfo(GetUserDefaultUILanguage()).Name;
        return CultureInfo.CurrentUICulture.Name;
    }

    [DllImport("kernel32.dll")]
    private static extern ushort GetUserDefaultUILanguage();
}
