using System.Reflection;

namespace MarkdownEditor;

// Resolve resources by their manifest names, without assembly paths or loose files.
// This also works when the application assembly lives inside a single-file EXE.
internal sealed class EditorAssets
{
    private readonly Assembly assembly = typeof(EditorAssets).Assembly;
    private readonly Dictionary<string, string> resources;

    public EditorAssets()
    {
        resources = assembly.GetManifestResourceNames()
            .Where(name => name.StartsWith("Editor/", StringComparison.Ordinal))
            .ToDictionary(name => name.Substring(7).Replace('\\', '/'), name => name, StringComparer.Ordinal);
        foreach (var required in new[] { "index.html", "editor.css", "editor.js", "markdown.js", "icons.js", "vendor/marked.js", "vendor/marked.LICENSE", "mermaid-frame.html", "mermaid-frame.js", "vendor/mermaid.js", "vendor/mermaid.LICENSES.txt" })
            if (!resources.ContainsKey(required)) throw new IOException(L.Text("The build is missing an editor resource: {0}", required));
        foreach (var required in new[] { "docx-export.js", "spelling.js", "spelling-worker.js", "authoring.js", "snapshots.js", "vendor/spelling/uk.aff", "vendor/spelling/uk.dic", "vendor/spelling/en.aff", "vendor/spelling/en.dic", "vendor/spelling/wasm/hunspell.wasm", "vendor/spelling/LICENSES.txt" })
            if (!resources.ContainsKey(required)) throw new IOException(L.Text("The build is missing an editor resource: {0}", required));
    }

    public (Stream Content, string ContentType)? Open(Uri uri)
    {
        if (uri.Scheme != "https" || uri.Host != "editor.local" || !uri.IsDefaultPort) return null;
        var path = Uri.UnescapeDataString(uri.AbsolutePath).TrimStart('/');
        if (!resources.TryGetValue(path, out var name)) return null;
        var stream = assembly.GetManifestResourceStream(name) ?? throw new IOException(L.Text("Resource unavailable: {0}", path));
        var type = Path.GetExtension(path) switch
        {
            ".html" => "text/html; charset=utf-8",
            ".js" => "text/javascript; charset=utf-8",
            ".css" => "text/css; charset=utf-8",
            ".wasm" => "application/wasm",
            _ => "text/plain; charset=utf-8"
        };
        return (stream, type);
    }
}
