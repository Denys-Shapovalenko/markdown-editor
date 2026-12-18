namespace MarkdownEditor;

internal sealed record WorkspaceFile(string path, string markdown);
internal sealed record WorkspaceSnapshot(IReadOnlyList<WorkspaceFile> Files, int Skipped, bool Limited);

internal static class WorkspaceFiles
{
    public static string SourceVersion(string source)
    {
        uint hash = 2166136261;
        foreach (var character in source) hash = unchecked((hash ^ character) * 16777619);
        return source.Length.ToString(System.Globalization.CultureInfo.InvariantCulture) + ":" + hash.ToString("x8", System.Globalization.CultureInfo.InvariantCulture);
    }
    public static bool Contains(string root, string path)
    {
        root = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        path = Path.GetFullPath(path);
        if (!path.StartsWith(root, StringComparison.OrdinalIgnoreCase) || !string.Equals(Path.GetExtension(path), ".md", StringComparison.OrdinalIgnoreCase)) return false;
        // Do not traverse junctions/symlinks, including links substituted after indexing.
        for (var item = path; item is not null; item = Path.GetDirectoryName(item))
        {
            if ((File.GetAttributes(item) & FileAttributes.ReparsePoint) != 0) return false;
            if (string.Equals(item.TrimEnd(Path.DirectorySeparatorChar), root.TrimEnd(Path.DirectorySeparatorChar), StringComparison.OrdinalIgnoreCase)) return true;
        }
        return false;
    }
    public static WorkspaceSnapshot Read(string root)
    {
        var files = new List<WorkspaceFile>(); var skipped = 0; long bytes = 0; var limited = false;
        var directories = new Stack<string>(); directories.Push(Path.GetFullPath(root)); var visited = 0;
        while (directories.Count > 0)
        {
            if (++visited > 4000) { limited = true; break; }
            var directory = directories.Pop();
            try
            {
                if ((File.GetAttributes(directory) & FileAttributes.ReparsePoint) != 0) { skipped++; continue; }
                foreach (var child in Directory.EnumerateDirectories(directory).OrderBy(value => value, StringComparer.OrdinalIgnoreCase))
                {
                    if (directories.Count + visited >= 4000) { limited = true; break; }
                    if (!new[] { ".git", "node_modules", "bin", "obj", ".vs" }.Contains(Path.GetFileName(child), StringComparer.OrdinalIgnoreCase)) directories.Push(child);
                }
                foreach (var path in Directory.EnumerateFiles(directory).Where(path => string.Equals(Path.GetExtension(path), ".md", StringComparison.OrdinalIgnoreCase)).OrderBy(value => value, StringComparer.OrdinalIgnoreCase))
                {
                    if (files.Count >= 500 || bytes > 32 * 1024 * 1024) { limited = true; break; }
                    try
                    {
                        if (!Contains(root, path)) { skipped++; continue; }
                        var data = DocumentFiles.ReadBytes(path);
                        if (bytes + data.Length > 32 * 1024 * 1024) { limited = true; continue; }
                        files.Add(new WorkspaceFile(path, DocumentFiles.Decode(data))); bytes += data.Length;
                    }
                    catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { skipped++; }
                }
                if (files.Count >= 500) { limited = true; break; }
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { skipped++; }
        }
        return new WorkspaceSnapshot(files, skipped, limited);
    }
}
