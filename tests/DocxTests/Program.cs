using System.IO.Compression;
using System.Text.Json;
using System.Xml.Linq;
using DocumentFormat.OpenXml.Packaging;
using DocumentFormat.OpenXml.Validation;
using MarkdownEditor;

var directory = Path.GetFullPath("artifacts/docx-tests");
XNamespace w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
int passed = 0;
void Check(bool condition, string message) { if (!condition) throw new Exception(message); passed++; }
foreach (var name in new[] { "document", "diagram" })
{
    using var json = JsonDocument.Parse(File.ReadAllText(Path.Combine(directory, name + ".json")));
    var path = Path.Combine(directory, name + ".docx"); DocumentDocx.Save(path, json.RootElement);
    using (var document = WordprocessingDocument.Open(path, false))
    {
        var errors = new OpenXmlValidator().Validate(document).ToArray();
        Check(errors.Length == 0, string.Join(Environment.NewLine, errors.Select(error => error.Description + " " + error.Path?.XPath)));
    }
    using var zip = ZipFile.OpenRead(path);
    using var xml = zip.GetEntry("word/document.xml")!.Open(); var root = XDocument.Load(xml);
    Check(zip.Entries.Any(entry => entry.FullName.StartsWith("word/media/")), "Image must be embedded");
    Check(!zip.Entries.Any(entry => entry.FullName.Contains("altChunk")), "Document must contain native editable Word content");
    Check(root.Descendants(w + "pStyle").Any(e => (string?)e.Attribute(w + "val") == "Heading1"), "Heading style missing");
    if (name == "document")
    {
        Check(root.Descendants(w + "tbl").Count() == 1, "Table missing");
        Check(root.Descendants(w + "tblHeader").Any(), "Table header must repeat");
        Check(root.Descendants(w + "hyperlink").Count() == 2, "External and internal hyperlinks missing");
        Check(root.Descendants(w + "numPr").Count() == 4, "List numbering missing");
        Check(root.Descendants(w + "b").Any() && root.Descendants(w + "i").Any() && root.Descendants(w + "strike").Any(), "Inline styles missing");
        var text = string.Concat(root.Descendants(w + "t").Select(e => e.Value));
        Check(text.Contains("Перевірка") && text.Contains("👋") && text.Contains("title: DOCX verification"), "Unicode or protected source lost");
        Check(text.Contains(L.Text("Image unavailable: {0}", "Missing")) && text.Contains(L.Text("Image unavailable: {0}", "Remote")), "Missing images require fallback text");
        Check(!root.Descendants(w + "trHeight").Any(), "Fixed row heights can clip text");
    }
    zip.Dispose(); DocumentDocx.Save(path, json.RootElement); Check(File.Exists(path), "Atomic overwrite failed");
}
Check(!Directory.GetFiles(directory, "*.tmp").Any(), "Export left temporary files");
var existingPath = Path.Combine(directory, "document.docx"); var original = File.ReadAllBytes(existingPath);
using (var invalid = JsonDocument.Parse("{\"blocks\":[{\"tag\":\"img\",\"data\":\"data:image/png;base64,invalid!\"}]}"))
{
    var rejected = false;
    try { DocumentDocx.Save(existingPath, invalid.RootElement); } catch (Exception error) when (error is IOException or FormatException) { rejected = true; }
    Check(rejected && File.ReadAllBytes(existingPath).SequenceEqual(original), "A failed export must preserve the existing destination");
}
using (var empty = JsonDocument.Parse("{\"blocks\":[]}"))
{
    var emptyPath = Path.Combine(directory, "empty.docx"); DocumentDocx.Save(emptyPath, empty.RootElement);
    using var document = WordprocessingDocument.Open(emptyPath, false);
    Check(!new OpenXmlValidator().Validate(document).Any(), "Empty documents must produce a valid Word package");
}
foreach (var path in args)
{
    using var document = WordprocessingDocument.Open(path, false);
    Check(!new OpenXmlValidator().Validate(document).Any(), "Native application export failed Word package validation");
}
Console.WriteLine($"DOCX checks passed: {passed}");
