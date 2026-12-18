using System.IO.Compression;
using System.Text;
using System.Text.Json;
using System.Xml;
using System.Xml.Linq;

namespace MarkdownEditor;

// Creates native WordprocessingML so exported text and tables remain editable.
internal sealed class DocumentDocx
{
    private static readonly XNamespace W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    private static readonly XNamespace R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    private static readonly XNamespace Rel = "http://schemas.openxmlformats.org/package/2006/relationships";
    private static readonly XNamespace A = "http://schemas.openxmlformats.org/drawingml/2006/main";
    private static readonly XNamespace Wp = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
    private static readonly XNamespace Pic = "http://schemas.openxmlformats.org/drawingml/2006/picture";
    private const int PageWidth = 9638;
    private readonly List<XElement> relationships = [];
    private readonly List<XElement> numbering = [];
    private readonly List<byte[]> images = [];
    private readonly Dictionary<string, string> anchors = new(StringComparer.Ordinal);
    private int bookmarkId, listId;
    private long imageBytes;

    public static void Save(string path, JsonElement content)
    {
        var bytes = new DocumentDocx().Build(content);
        var target = Path.GetFullPath(path);
        var temporary = Path.Combine(Path.GetDirectoryName(target)!, "." + Path.GetFileName(target) + "." + Guid.NewGuid().ToString("N") + ".tmp");
        try
        {
            using (var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None)) { stream.Write(bytes, 0, bytes.Length); stream.Flush(true); }
            if (File.Exists(target)) File.Replace(temporary, target, null); else File.Move(temporary, target);
        }
        finally { if (File.Exists(temporary)) File.Delete(temporary); }
    }

    private byte[] Build(JsonElement content)
    {
        var nodes = content.GetProperty("blocks").EnumerateArray().ToArray();
        void FindAnchors(IEnumerable<JsonElement> values)
        {
            foreach (var node in values) { var anchor = Text(node, "anchor"); if (anchor.Length > 0 && !anchors.ContainsKey(anchor)) anchors[anchor] = "md_" + anchors.Count; FindAnchors(Children(node)); }
        }
        FindAnchors(nodes);
        var body = new XElement(W + "body");
        AppendBlocks(body, nodes, 0, PageWidth, 0);
        if (!body.HasElements) body.Add(new XElement(W + "p"));
        body.Add(new XElement(W + "sectPr", new XElement(W + "pgSz", Attr("w", 11906), Attr("h", 16838)),
            new XElement(W + "pgMar", Attr("top", 1134), Attr("right", 1134), Attr("bottom", 1134), Attr("left", 1134), Attr("header", 567), Attr("footer", 567), Attr("gutter", 0))));
        Relationship("styles", "styles", "styles.xml"); Relationship("numbering", "numbering", "numbering.xml");
        using var memory = new MemoryStream();
        using (var zip = new ZipArchive(memory, ZipArchiveMode.Create, true))
        {
            XNamespace ct = "http://schemas.openxmlformats.org/package/2006/content-types";
            Xml(zip, "[Content_Types].xml", new XElement(ct + "Types",
                new XElement(ct + "Default", new XAttribute("Extension", "rels"), new XAttribute("ContentType", "application/vnd.openxmlformats-package.relationships+xml")),
                new XElement(ct + "Default", new XAttribute("Extension", "xml"), new XAttribute("ContentType", "application/xml")),
                new XElement(ct + "Default", new XAttribute("Extension", "png"), new XAttribute("ContentType", "image/png")),
                new XElement(ct + "Override", new XAttribute("PartName", "/word/document.xml"), new XAttribute("ContentType", "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml")),
                new XElement(ct + "Override", new XAttribute("PartName", "/word/styles.xml"), new XAttribute("ContentType", "application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml")),
                new XElement(ct + "Override", new XAttribute("PartName", "/word/numbering.xml"), new XAttribute("ContentType", "application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml")),
                new XElement(ct + "Override", new XAttribute("PartName", "/docProps/core.xml"), new XAttribute("ContentType", "application/vnd.openxmlformats-package.core-properties+xml"))));
            Xml(zip, "_rels/.rels", new XElement(Rel + "Relationships",
                new XElement(Rel + "Relationship", new XAttribute("Id", "document"), new XAttribute("Type", R.NamespaceName + "/officeDocument"), new XAttribute("Target", "word/document.xml")),
                new XElement(Rel + "Relationship", new XAttribute("Id", "core"), new XAttribute("Type", "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties"), new XAttribute("Target", "docProps/core.xml"))));
            XNamespace cp = "http://schemas.openxmlformats.org/package/2006/metadata/core-properties", dc = "http://purl.org/dc/elements/1.1/";
            Xml(zip, "docProps/core.xml", new XElement(cp + "coreProperties", new XAttribute(XNamespace.Xmlns + "dc", dc), new XElement(dc + "title", Clean(Text(content, "title"))), new XElement(dc + "creator", "Markdown Editor")));
            Xml(zip, "word/document.xml", new XElement(W + "document", new XAttribute(XNamespace.Xmlns + "w", W), new XAttribute(XNamespace.Xmlns + "r", R), body));
            Xml(zip, "word/styles.xml", Styles(Text(content, "language")));
            Xml(zip, "word/numbering.xml", new XElement(W + "numbering", new XAttribute(XNamespace.Xmlns + "w", W), numbering.OrderBy(item => item.Name == W + "abstractNum" ? 0 : 1)));
            Xml(zip, "word/_rels/document.xml.rels", new XElement(Rel + "Relationships", relationships));
            for (var i = 0; i < images.Count; i++) { using var stream = zip.CreateEntry("word/media/image" + (i + 1) + ".png", CompressionLevel.Optimal).Open(); stream.Write(images[i], 0, images[i].Length); }
        }
        return memory.ToArray();
    }

    private void AppendBlocks(XElement target, IEnumerable<JsonElement> nodes, int quote, int width, int level, bool header = false, string alignment = "", bool cell = false)
    {
        var inline = new List<JsonElement>();
        void Flush() { if (inline.Count > 0) { target.Add(Paragraph(inline, cell ? "TableText" : "Normal", quote, width, header, alignment)); inline.Clear(); } }
        foreach (var node in nodes)
        {
            var tag = Text(node, "tag");
            if (tag is "p" or "h1" or "h2" or "h3" or "h4" or "h5" or "h6" or "pre" or "hr")
            {
                Flush(); var style = tag.StartsWith("h", StringComparison.Ordinal) && tag.Length == 2 && char.IsDigit(tag[1]) ? "Heading" + tag[1] : tag == "pre" ? "CodeBlock" : cell ? "TableText" : "Normal";
                var paragraph = Paragraph(tag == "pre" ? [] : Children(node), style, quote, width, header, alignment);
                if (tag == "pre") AddText(paragraph, Plain(node), false, false, false, true);
                if (tag == "hr") paragraph.Element(W + "pPr")!.Add(new XElement(W + "pBdr", new XElement(W + "bottom", Attr("val", "single"), Attr("sz", 4), Attr("color", "D9D9D9"))));
                var anchor = Text(node, "anchor");
                if (anchors.TryGetValue(anchor, out var name)) { var id = ++bookmarkId; paragraph.Element(W + "pPr")!.AddAfterSelf(new XElement(W + "bookmarkStart", Attr("id", id), Attr("name", name))); paragraph.Add(new XElement(W + "bookmarkEnd", Attr("id", id))); }
                target.Add(paragraph);
            }
            else if (tag is "ul" or "ol") { Flush(); AppendList(target, node, quote, width, level, header, cell); }
            else if (tag == "blockquote") { Flush(); AppendBlocks(target, Children(node), quote + 1, Math.Max(600, width - 360), level, header, alignment, cell); }
            else if (tag == "table") { Flush(); target.Add(Table(node, width)); target.Add(Paragraph([], cell ? "TableText" : "Normal", quote, width)); }
            else if (tag is "div" or "figure") { Flush(); AppendBlocks(target, Children(node), quote, width, level, header, alignment, cell); }
            else if (tag != "text" || Text(node, "text").Trim().Length > 0 || inline.Count > 0) inline.Add(node);
        }
        Flush();
    }

    private XElement Paragraph(IEnumerable<JsonElement> nodes, string style, int quote, int width, bool bold = false, string alignment = "")
    {
        var properties = new XElement(W + "pPr", new XElement(W + "pStyle", Attr("val", style)));
        if (quote > 0) properties.Add(new XElement(W + "ind", Attr("left", quote * 360)));
        if (alignment is "left" or "right" or "center" or "justify") properties.Add(new XElement(W + "jc", Attr("val", alignment)));
        var paragraph = new XElement(W + "p", properties); Inlines(paragraph, nodes, width, bold); return paragraph;
    }

    private void Inlines(XElement target, IEnumerable<JsonElement> nodes, int width, bool bold = false, bool italic = false, bool strike = false, bool code = false, bool underline = false)
    {
        foreach (var node in nodes)
        {
            var tag = Text(node, "tag");
            if (tag == "text") AddText(target, Text(node, "text"), bold, italic, strike, code, underline);
            else if (tag == "br") target.Add(new XElement(W + "r", new XElement(W + "br")));
            else if (tag == "input") AddText(target, Boolean(node, "checked") ? "☑ " : "☐ ", bold, italic, strike, code);
            else if (tag == "img") Image(target, node, width);
            else if (tag == "a")
            {
                var href = Text(node, "href"); var link = new XElement(W + "hyperlink");
                if (href.StartsWith("#", StringComparison.Ordinal) && anchors.TryGetValue(Uri.UnescapeDataString(href.Substring(1)), out var anchor)) link.Add(Attr("anchor", anchor));
                else if (SafeLink(href)) { var id = "link" + relationships.Count; Relationship(id, "hyperlink", href, true); link.Add(new XAttribute(R + "id", id)); }
                else { Inlines(target, Children(node), width, bold, italic, strike, code, underline); continue; }
                Inlines(link, Children(node), width, bold, italic, strike, code, true); target.Add(link);
            }
            else Inlines(target, Children(node), width, bold || tag is "b" or "strong", italic || tag is "em" or "i", strike || tag is "s" or "del", code || tag == "code", underline || tag == "u");
        }
    }

    private static void AddText(XElement target, string text, bool bold, bool italic, bool strike, bool code, bool underline = false)
    {
        var props = new XElement(W + "rPr");
        if (code) props.Add(new XElement(W + "rFonts", Attr("ascii", "Consolas"), Attr("hAnsi", "Consolas")));
        if (bold) props.Add(new XElement(W + "b")); if (italic) props.Add(new XElement(W + "i")); if (strike) props.Add(new XElement(W + "strike"));
        if (underline) props.Add(new XElement(W + "u", Attr("val", "single")));
        if (code) props.Add(new XElement(W + "shd", Attr("val", "clear"), Attr("fill", "F3F3F3")));
        var run = new XElement(W + "r", props); var buffer = new StringBuilder();
        void Flush() { if (buffer.Length > 0) { run.Add(new XElement(W + "t", new XAttribute(XNamespace.Xml + "space", "preserve"), buffer.ToString())); buffer.Clear(); } }
        foreach (var ch in Clean(text.Replace("\r\n", "\n").Replace('\r', '\n'))) { if (ch is '\n' or '\t') { Flush(); run.Add(new XElement(W + (ch == '\n' ? "br" : "tab"))); } else buffer.Append(ch); }
        Flush(); target.Add(run);
    }

    private void AppendList(XElement target, JsonElement node, int quote, int width, int level, bool header, bool cell)
    {
        level = Math.Min(8, level); var id = ++listId; var ordered = Text(node, "tag") == "ol"; var start = Math.Max(0, Number(node, "start", 1));
        var abstractNum = new XElement(W + "abstractNum", Attr("abstractNumId", id), new XElement(W + "multiLevelType", Attr("val", "multilevel")));
        for (var i = 0; i < 9; i++) abstractNum.Add(new XElement(W + "lvl", Attr("ilvl", i), new XElement(W + "start", Attr("val", start)), new XElement(W + "numFmt", Attr("val", ordered ? "decimal" : "bullet")), new XElement(W + "lvlText", Attr("val", ordered ? "%" + (i + 1) + "." : "•")), new XElement(W + "lvlJc", Attr("val", "left")), new XElement(W + "pPr", new XElement(W + "tabs", new XElement(W + "tab", Attr("val", "num"), Attr("pos", (i + 1) * 420))), new XElement(W + "ind", Attr("left", (i + 1) * 420), Attr("hanging", 240)))));
        numbering.Add(abstractNum);
        // Every list has its own numbering instance, including independently restarted nested lists.
        numbering.Add(new XElement(W + "num", Attr("numId", id), new XElement(W + "abstractNumId", Attr("val", id))));
        foreach (var item in Children(node).Where(child => Text(child, "tag") == "li"))
        {
            var holder = new XElement("holder"); var children = Children(item);
            if (children.Length == 0 || Text(children[0], "tag") is "ul" or "ol") holder.Add(Paragraph([], cell ? "TableText" : "Normal", quote, width));
            AppendBlocks(holder, children, quote, width, level + 1, header, "", cell);
            var first = holder.Elements(W + "p").FirstOrDefault();
            if (first is null) { first = Paragraph([], "Normal", quote, width); holder.AddFirst(first); }
            first.Element(W + "pPr")!.Element(W + "pStyle")!.AddAfterSelf(new XElement(W + "numPr", new XElement(W + "ilvl", Attr("val", level)), new XElement(W + "numId", Attr("val", id))));
            target.Add(holder.Elements());
        }
    }

    private XElement Table(JsonElement node, int width)
    {
        var rows = new List<JsonElement>();
        void Rows(JsonElement n) { if (Text(n, "tag") == "tr") rows.Add(n); else foreach (var child in Children(n)) Rows(child); }
        Rows(node); if (rows.Count == 0) return new XElement(W + "p");
        var count = rows.Max(row => Children(row).Count(child => Text(child, "tag") is "th" or "td"));
        if (count == 0 || count > 100 || rows.Count * count > 20000) throw new IOException(L.Text("The table exceeds the 20,000-cell limit."));
        var weights = Enumerable.Range(0, count).Select(column => Math.Max(6, Math.Min(40, Math.Sqrt(rows.Max(row => { var cells = Children(row); return column < cells.Length ? Plain(cells[column]).Length : 0; }) + 1) * 4))).ToArray();
        var widths = weights.Select(value => (int)(width * value / weights.Sum())).ToArray(); widths[count - 1] += width - widths.Sum();
        var borders = new XElement(W + "tblBorders", new[] { "top", "left", "bottom", "right", "insideH", "insideV" }.Select(side => new XElement(W + side, Attr("val", "single"), Attr("sz", 4), Attr("color", "D9D9D9"))));
        var table = new XElement(W + "tbl", new XElement(W + "tblPr", new XElement(W + "tblW", Attr("w", width), Attr("type", "dxa")), borders, new XElement(W + "tblLayout", Attr("type", "fixed")), new XElement(W + "tblCellMar", new XElement(W + "top", Attr("w", 80), Attr("type", "dxa")), new XElement(W + "left", Attr("w", 120), Attr("type", "dxa")), new XElement(W + "bottom", Attr("w", 80), Attr("type", "dxa")), new XElement(W + "right", Attr("w", 120), Attr("type", "dxa")))), new XElement(W + "tblGrid", widths.Select(value => new XElement(W + "gridCol", Attr("w", value)))));
        for (var r = 0; r < rows.Count; r++)
        {
            var cells = Children(rows[r]).Where(child => Text(child, "tag") is "th" or "td").ToArray(); var isHeader = cells.Any(c => Text(c, "tag") == "th");
            var row = new XElement(W + "tr"); if (isHeader) row.Add(new XElement(W + "trPr", new XElement(W + "tblHeader")));
            for (var c = 0; c < count; c++)
            {
                var cell = new XElement(W + "tc", new XElement(W + "tcPr", new XElement(W + "tcW", Attr("w", widths[c]), Attr("type", "dxa")), new XElement(W + "shd", Attr("val", "clear"), Attr("fill", isHeader ? "D9E2F3" : r % 2 == 0 ? "F7F9FC" : "FFFFFF")), new XElement(W + "vAlign", Attr("val", "center"))));
                if (c < cells.Length) AppendBlocks(cell, Children(cells[c]), 0, Math.Max(240, widths[c] - 240), 0, isHeader, Text(cells[c], "align"), true);
                if (cell.Elements().Last().Name != W + "p") cell.Add(Paragraph([], "TableText", 0, widths[c]));
                row.Add(cell);
            }
            table.Add(row);
        }
        return table;
    }

    private void Image(XElement target, JsonElement node, int width)
    {
        var data = Text(node, "data"); var alt = Text(node, "alt"); var source = Text(node, "source");
        if (!data.StartsWith("data:image/png;base64,", StringComparison.Ordinal) || images.Count >= 100)
        { AddText(target, L.Text("Image unavailable: {0}", alt.Length > 0 ? alt : source), false, true, false, false); return; }
        var bytes = Convert.FromBase64String(data.Substring(22)); imageBytes += bytes.Length;
        if (imageBytes > 80 * 1024 * 1024 || bytes.Length < 24 || !Compatibility.StartsWith(bytes, 137, 80, 78, 71, 13, 10, 26, 10)) throw new IOException(L.Text("The DOCX image data is invalid or too large."));
        var pixelsWide = Math.Max(1, Math.Min(2400, Number(node, "width", 640))); var pixelsHigh = Math.Max(1, Math.Min(2400, Number(node, "height", 480)));
        var scale = Math.Min(1, Math.Min(width * 635.0 / (pixelsWide * 9525.0), 12000 * 635.0 / (pixelsHigh * 9525.0)));
        var cx = (long)(pixelsWide * 9525 * scale); var cy = (long)(pixelsHigh * 9525 * scale); images.Add(bytes); var id = images.Count; var relation = "image" + id;
        Relationship(relation, "image", "media/image" + id + ".png");
        var drawing = new XElement(W + "drawing", new XElement(Wp + "inline", new XAttribute("distT", 0), new XAttribute("distB", 0), new XAttribute("distL", 0), new XAttribute("distR", 0),
            new XElement(Wp + "extent", new XAttribute("cx", cx), new XAttribute("cy", cy)), new XElement(Wp + "docPr", new XAttribute("id", id), new XAttribute("name", "Image " + id), new XAttribute("descr", Clean(alt))),
            new XElement(A + "graphic", new XElement(A + "graphicData", new XAttribute("uri", Pic.NamespaceName), new XElement(Pic + "pic",
                new XElement(Pic + "nvPicPr", new XElement(Pic + "cNvPr", new XAttribute("id", 0), new XAttribute("name", "image" + id + ".png")), new XElement(Pic + "cNvPicPr")),
                new XElement(Pic + "blipFill", new XElement(A + "blip", new XAttribute(R + "embed", relation)), new XElement(A + "stretch", new XElement(A + "fillRect"))),
                new XElement(Pic + "spPr", new XElement(A + "xfrm", new XElement(A + "off", new XAttribute("x", 0), new XAttribute("y", 0)), new XElement(A + "ext", new XAttribute("cx", cx), new XAttribute("cy", cy))), new XElement(A + "prstGeom", new XAttribute("prst", "rect"), new XElement(A + "avLst"))))))));
        target.Add(new XElement(W + "r", drawing));
    }

    private static XElement Styles(string language)
    {
        XElement Style(string id, string name, int size, bool bold = false) => new(W + "style", Attr("type", "paragraph"), Attr("styleId", id), new XElement(W + "name", Attr("val", name)), new XElement(W + "basedOn", Attr("val", "Normal")), new XElement(W + "next", Attr("val", "Normal")), new XElement(W + "pPr", new XElement(W + "spacing", Attr("after", 120), Attr("line", 276), Attr("lineRule", "auto"))), new XElement(W + "rPr", bold ? new XElement(W + "b") : null, new XElement(W + "color", Attr("val", "000000")), new XElement(W + "sz", Attr("val", size))));
        var normal = new XElement(W + "style", Attr("type", "paragraph"), Attr("default", 1), Attr("styleId", "Normal"), new XElement(W + "name", Attr("val", "Normal")), new XElement(W + "pPr", new XElement(W + "widowControl"), new XElement(W + "spacing", Attr("after", 120), Attr("line", 276), Attr("lineRule", "auto"))));
        var styles = new XElement(W + "styles", new XAttribute(XNamespace.Xmlns + "w", W), new XElement(W + "docDefaults", new XElement(W + "rPrDefault", new XElement(W + "rPr", new XElement(W + "rFonts", Attr("ascii", "Calibri"), Attr("hAnsi", "Calibri"), Attr("eastAsia", "Calibri"), Attr("cs", "Calibri")), new XElement(W + "color", Attr("val", "000000")), new XElement(W + "sz", Attr("val", 22)), new XElement(W + "lang", Attr("val", language == "uk" ? "uk-UA" : "en-US"))))), normal);
        for (var i = 1; i <= 6; i++) { var style = Style("Heading" + i, "heading " + i, new[] { 36, 30, 26, 24, 22, 22 }[i - 1], true); style.Element(W + "pPr")!.AddFirst(new XElement(W + "keepNext"), new XElement(W + "keepLines")); style.Element(W + "pPr")!.Add(new XElement(W + "outlineLvl", Attr("val", i - 1))); styles.Add(style); }
        var code = Style("CodeBlock", "Code Block", 18); code.Element(W + "rPr")!.AddFirst(new XElement(W + "rFonts", Attr("ascii", "Consolas"), Attr("hAnsi", "Consolas"))); styles.Add(code, Style("TableText", "Table Text", 20)); return styles;
    }

    private void Relationship(string id, string type, string target, bool external = false) => relationships.Add(new XElement(Rel + "Relationship", new XAttribute("Id", id), new XAttribute("Type", R.NamespaceName + "/" + type), new XAttribute("Target", Clean(target)), external ? new XAttribute("TargetMode", "External") : null));
    private static XAttribute Attr(string name, object value) => new(W + name, value);
    private static string Text(JsonElement node, string name) => node.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() ?? "" : "";
    private static bool Boolean(JsonElement node, string name) => node.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.True;
    private static int Number(JsonElement node, string name, int fallback) => node.TryGetProperty(name, out var value) && value.TryGetInt32(out var result) ? result : fallback;
    private static JsonElement[] Children(JsonElement node) => node.TryGetProperty("children", out var children) ? children.EnumerateArray().ToArray() : [];
    private static string Plain(JsonElement node) => Text(node, "tag") == "text" ? Text(node, "text") : Text(node, "tag") == "br" ? "\n" : string.Concat(Children(node).Select(Plain));
    private static bool SafeLink(string value) => value.Length > 0 && !value.StartsWith("#", StringComparison.Ordinal) && !value.Any(char.IsControl) && Uri.TryCreate(value, UriKind.RelativeOrAbsolute, out var uri) && (!uri.IsAbsoluteUri || uri.Scheme is "https" or "http" or "mailto");
    private static string Clean(string value)
    {
        var result = new StringBuilder();
        for (var i = 0; i < value.Length; i++) { if (XmlConvert.IsXmlChar(value[i])) result.Append(value[i]); else if (i + 1 < value.Length && char.IsSurrogatePair(value[i], value[i + 1])) { result.Append(value[i]).Append(value[++i]); } }
        return result.ToString();
    }
    private static void Xml(ZipArchive zip, string path, XElement root) { using var stream = zip.CreateEntry(path, CompressionLevel.Optimal).Open(); using var writer = XmlWriter.Create(stream, new XmlWriterSettings { Encoding = new UTF8Encoding(false), CloseOutput = false }); new XDocument(new XDeclaration("1.0", "utf-8", "yes"), root).Save(writer); }
}
