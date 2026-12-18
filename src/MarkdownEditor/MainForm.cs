using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace MarkdownEditor;

internal sealed class MainForm : Form
{
    private readonly WebView2 web = new() { Dock = DockStyle.Fill };
    private readonly string[] arguments;
    private readonly IDocumentDialogs dialogs;
    private readonly Dictionary<string, TaskCompletionSource<JsonElement>> pending = new();
    private sealed class OpenDocument(string id, RecoveryStore recovery)
    {
        public string Id = id;
        public string? Path;
        public byte[]? Bytes;
        public bool Dirty;
        public RecoveryStore Recovery = recovery;
    }
    private readonly List<OpenDocument> documents = [];
    private OpenDocument active = null!;
    private string recoveryDirectory = "";
    private string recentFile = "";
    private string? workspaceFolder;
    private string? filePath { get => active.Path; set => active.Path = value; }
    private byte[]? diskBytes { get => active.Bytes; set => active.Bytes = value; }
    private bool dirty { get => active.Dirty; set => active.Dirty = value; }
    private bool ready, busy, allowClose;
    private readonly System.Windows.Forms.Timer startupTimer = new() { Interval = 30000 };
    private readonly System.Windows.Forms.Timer recoveryTimer = new() { Interval = 2000 };
    private RecoveryStore recovery => active.Recovery;
    private bool recoveryWriting;
    private bool recoveryWarning;
    private long documentEpoch;

    public MainForm(string[] args)
    {
        arguments = args;
        Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath) ?? System.Drawing.SystemIcons.Application;
        var testMode = args.Length == 2 && args[0] is "--smoke-test" or "--test-session" or "--test-recover" or "--test-crash-session";
        var dataRoot = testMode ? Path.GetFullPath(args[1]) : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MarkdownEditor");
        recoveryDirectory = Path.Combine(dataRoot, "Recovery");
        recentFile = Path.Combine(dataRoot, "recent.json");
        active = new OpenDocument("initial", new RecoveryStore(recoveryDirectory)); documents.Add(active);
        dialogs = testMode ? new SmokeDocumentDialogs() : new WindowsDocumentDialogs();
        UpdateTitle();
        Width = 1160; Height = 850; MinimumSize = new Size(760, 500);
        StartPosition = FormStartPosition.CenterScreen;
        Controls.Add(web);
        Shown += async (_, _) => await InitializeAsync();
        FormClosing += OnFormClosing;
        startupTimer.Tick += (_, _) => { startupTimer.Stop(); if (!ready) ShowError(L.Text("The editor did not start within 30 seconds. Restart the application and check WebView2 Runtime.")); };
        recoveryTimer.Tick += async (_, _) => await WriteRecoveryAsync();
    }

    private async Task InitializeAsync()
    {
        try
        {
            var profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MarkdownEditor", "WebView2");
            // Smoke tests keep their runtime data in the requested test folder.
            if (arguments.Length == 2 && arguments[0] is "--smoke-test" or "--test-session" or "--test-recover" or "--test-crash-session") profile = Path.Combine(Path.GetFullPath(arguments[1]), "profile");
            var environment = await CoreWebView2Environment.CreateAsync(null, profile);
            await web.EnsureCoreWebView2Async(environment);
            var core = web.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.IsGeneralAutofillEnabled = false;
            var assets = new EditorAssets();
            core.AddWebResourceRequestedFilter("https://editor.local/*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
            core.WebResourceRequested += (_, e) =>
            {
                var resource = assets.Open(new Uri(e.Request.Uri));
                if (resource is null && e.ResourceContext == CoreWebView2WebResourceContext.Image)
                {
                    try
                    {
                        var image = DocumentImages.Read(filePath, new Uri(e.Request.Uri).AbsolutePath.TrimStart('/'));
                        if (image is { } foundImage) resource = (new MemoryStream(foundImage.Bytes), foundImage.Type);
                    }
                    catch (IOException) { /* A missing/blocked image remains visible via its alt text. */ }
                    catch (UnauthorizedAccessException) { }
                }
                e.Response = resource is { } found
                    ? environment.CreateWebResourceResponse(found.Content, 200, "OK", $"Content-Type: {found.ContentType}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff")
                    : environment.CreateWebResourceResponse(new MemoryStream(), 404, "Not Found", "Content-Type: text/plain\r\nCache-Control: no-store");
            };
            await core.AddScriptToExecuteOnDocumentCreatedAsync("window.__markdownEditorLanguage = " + JsonSerializer.Serialize(L.Language) + ";");
            core.NavigationStarting += (_, e) => { if (e.Uri != "https://editor.local/index.html") e.Cancel = true; };
            core.NewWindowRequested += (_, e) => e.Handled = true;
            core.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
            core.WebMessageReceived += Receive;
            core.ProcessFailed += (_, _) => ShowError(L.Text("The editor process stopped. Keep the application open if you have unsaved changes; saving may currently be unavailable."));
            startupTimer.Start();
            core.Navigate("https://editor.local/index.html");
        }
        catch (WebView2RuntimeNotFoundException)
        {
            ShowError(L.Text("Microsoft Edge WebView2 Runtime was not found. Install Evergreen Runtime from https://developer.microsoft.com/microsoft-edge/webview2/ and restart the application."));
        }
        catch (Exception ex) { ShowError(L.Text("Could not start the editor: {0}", ex.Message)); }
    }

    private void Receive(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (e.Source != "https://editor.local/index.html") return;
        try
        {
            using var document = JsonDocument.Parse(e.WebMessageAsJson);
            var message = document.RootElement;
            var type = message.GetProperty("type").GetString();
            if (message.TryGetProperty("requestId", out var id) && pending.TryGetValue(id.GetString()!, out var completion))
            { pending.Remove(id.GetString()!); completion.SetResult(message.Clone()); return; }
            if (type == "ready")
            {
                ready = true; startupTimer.Stop(); RefreshDocuments();
                BeginInvoke(async () =>
                {
                    if (arguments.Length == 2 && arguments[0] == "--smoke-test") await SmokeTestAsync(arguments[1]);
                    else if (arguments.Length == 2 && arguments[0] == "--test-session")
                    {
                        Directory.CreateDirectory(arguments[1]);
                        var original = Path.Combine(Path.GetFullPath(arguments[1]), "Original.md");
                        if (!File.Exists(original)) File.WriteAllText(original, "# Baseline\n\nOriginal file\n");
                        var bytes = DocumentFiles.ReadBytes(original); await LoadAsync(DocumentFiles.Decode(bytes), original, bytes); recoveryTimer.Start();
                    }
                    else if (arguments.Length == 2 && arguments[0] == "--test-crash-session") await StartCrashRecoverySessionAsync(arguments[1]);
                    else if (arguments.Length == 2 && arguments[0] == "--test-recover") await RecoverySmokeAsync(arguments[1]);
                    else
                    {
                        if (arguments.Length == 1) await RunActionAsync("openPath");
                        else await RecoverAsync(false);
                        recoveryTimer.Start();
                    }
                });
            }
            else if (type == "changed")
            {
                var changedId = message.TryGetProperty("documentId", out var documentId) ? documentId.GetString() : active.Id;
                var changedDocument = documents.FirstOrDefault(item => item.Id == changedId);
                if (changedDocument is not null)
                {
                    changedDocument.Dirty = message.GetProperty("dirty").GetBoolean();
                    if (!changedDocument.Dirty) changedDocument.Recovery.Clear();
                    UpdateTitle(); RefreshDocuments();
                }
            }
            else if (type == "command")
            {
                var command = message.GetProperty("command").GetString()!;
                var context = message.Clone();
                BeginInvoke(async () => await RunActionAsync(command, context));
            }
            else if (type == "dropFiles")
            {
                OpenDropped(e.AdditionalObjects?.OfType<CoreWebView2File>().Select(file => file.Path).ToArray() ?? []);
            }
            else if (type == "clipboardWrite")
            {
                var context = message.Clone();
                BeginInvoke(async () =>
                {
                    try
                    {
                        var data = new DataObject(); data.SetData(DataFormats.UnicodeText, context.GetProperty("text").GetString() ?? "");
                        data.SetData("text/markdown", context.GetProperty("markdown").GetString() ?? ""); Clipboard.SetDataObject(data, true);
                        if (context.TryGetProperty("cut", out var cut) && cut.GetBoolean()) await RequestAsync("cutConfirmed");
                    }
                    catch (Exception ex) { ShowError(L.Text("Could not write to the clipboard: {0}", ex.Message)); }
                });
            }
            else if (type == "error")
            {
                var errorText = message.GetProperty("message").GetString() ?? L.Text("Editor error.");
                BeginInvoke(() => ShowError(errorText));
            }
        }
        catch (Exception ex) { ShowError(L.Text("Editor communication error: {0}", ex.Message)); }
    }

    private void Send(object message) => web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(message));

    private async Task<JsonElement> RequestAsync(string type, object? payload = null)
    {
        var id = Guid.NewGuid().ToString("N");
        var completion = new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
        pending[id] = completion;
        Send(new { type, requestId = id, payload });
        try
        {
            // A source-loss review is a user decision and must not expire like a bridge request.
            var response = type is "prepareSave" or "prepareExport" ? await completion.Task : await Compatibility.WithTimeout(completion.Task, TimeSpan.FromSeconds(type == "docx" ? 40 : 20));
            if (response.TryGetProperty("error", out var error)) throw new IOException(error.GetString());
            return response;
        }
        finally { pending.Remove(id); }
    }

    // The page receives the drop and passes the File objects to the host; only the host side sees their full paths.
    private void OpenDropped(IEnumerable<string> dropped)
    {
        if (!ready || busy) return;
        var markdown = dropped.Where(path => string.Equals(Path.GetExtension(path), ".md", StringComparison.OrdinalIgnoreCase)).ToArray();
        if (markdown.Length == 0) { ShowError(L.Text("Only Markdown (.md) files can be opened by dragging them into the editor.")); return; }
        BeginInvoke(async () => await RunActionAsync("openPaths", null, markdown));
    }

    private async Task RunActionAsync(string command, JsonElement? context = null, IReadOnlyList<string>? paths = null)
    {
        if (busy || !ready) return;
        if (command == "recent") { Send(new { type = "recentFiles", payload = ReadRecent() }); return; }
        if (command is "paste" or "pasteMarkdown")
        {
            try
            {
                var text = Clipboard.ContainsText() ? Clipboard.GetText() : "";
                var html = Clipboard.ContainsText(TextDataFormat.Html) ? Clipboard.GetText(TextDataFormat.Html) : "";
                var markdown = Clipboard.GetData("text/markdown") as string;
                markdown ??= "";
                await RequestAsync("clipboard", new { text, html, markdown, mode = command == "pasteMarkdown" ? "markdown" : "auto" });
            }
            catch (Exception ex) { ShowError(L.Text("Could not read the clipboard: {0}", ex.Message)); }
            return;
        }
        busy = true; Send(new { type = "busy", value = true });
        try
        {
            switch (command)
            {
                case "save": await SaveAsync(false); break;
                case "saveAs": await SaveAsync(true); break;
                case "new":
                    await NewDocumentAsync();
                    break;
                case "newFromTemplate":
                    var templateSource = context?.GetProperty("markdown").GetString() ?? "";
                    if (System.Text.Encoding.UTF8.GetByteCount(templateSource) > 200000) throw new IOException(L.Text("The template exceeds the 200 KB limit."));
                    if (filePath is not null || !(await RequestAsync("state")).GetProperty("reusableBlank").GetBoolean()) await NewDocumentAsync();
                    await RequestAsync("replaceDraft", new { markdown = templateSource });
                    RefreshDocuments();
                    break;
                case "open":
                case "openPath":
                case "openPaths":
                    IReadOnlyList<string>? chosenPaths = command switch
                    {
                        "openPath" => [arguments[0]],
                        "openPaths" => paths,
                        _ => dialogs.Open(this),
                    };
                    if (chosenPaths is null || chosenPaths.Count == 0) break;
                    await OpenPathsAsync(chosenPaths);
                    break;
                case "close":
                    if (!await ConfirmCloseAllAsync()) break;
                    foreach (var item in documents) item.Recovery.Clear();
                    recoveryTimer.Stop(); allowClose = true; Close();
                    break;
                case "closeAll":
                    if (!await ConfirmCloseAllAsync()) break;
                    await CloseAllDocumentsAsync();
                    break;
                case "activateTab":
                    var chosen = documents.FirstOrDefault(item => item.Id == context?.GetProperty("documentId").GetString());
                    if (chosen is not null) await ActivateDocumentAsync(chosen);
                    break;
                case "cycleTab":
                    var step = context?.GetProperty("step").GetInt32() ?? 1;
                    await ActivateDocumentAsync(documents[(documents.IndexOf(active) + (step < 0 ? -1 : 1) + documents.Count) % documents.Count]);
                    break;
                case "closeTab": await CloseDocumentAsync(context); break;
                case "openRecent":
                    var recentPath = context?.GetProperty("path").GetString();
                    if (recentPath is not null && ReadRecent().Contains(recentPath, StringComparer.OrdinalIgnoreCase)) await OpenDocumentAsync(recentPath);
                    break;
                case "workspace": await ShowWorkspaceAsync(false); break;
                case "chooseFolder": await ShowWorkspaceAsync(true); break;
                case "openWorkspace":
                    var local = context?.GetProperty("path").GetString();
                    if (workspaceFolder is null || local is null || !WorkspaceFiles.Contains(workspaceFolder, local)) throw new IOException(L.Text("Choose a Markdown file inside the selected folder."));
                    await OpenDocumentAsync(local);
                    if (context is { } navigation && navigation.TryGetProperty("version", out var version) && version.GetString() != WorkspaceFiles.SourceVersion((await CurrentDraftAsync()).Markdown))
                    {
                        await RequestAsync("notice", new { message = L.Text("The document changed after indexing. Refresh folder navigation to locate the fragment.") });
                        break;
                    }
                    await RequestAsync("navigateSource", new { offset = context?.GetProperty("offset").GetInt32() ?? 0, length = context?.GetProperty("length").GetInt32() ?? 0 });
                    break;
                case "reload":
                    if (filePath is null) { ShowError(L.Text("Open or save a document first.")); break; }
                    await ResolveConflictAsync((await RequestAsync("export")).GetProperty("markdown").GetString()!);
                    break;
                case "testZoom" when dialogs is SmokeDocumentDialogs:
                    var zoom = context?.GetProperty("zoom").GetDouble() ?? 1;
                    if (zoom is 1 or 1.25 or 1.5) web.ZoomFactor = zoom;
                    break;
                case "recoverDocuments": await RecoverAsync(true); break;
                case "chooseImage":
                    if (filePath is null && !await SaveAsync(false)) break;
                    using (var imageDialog = new OpenFileDialog { Filter = L.Text("Images|*.png;*.jpg;*.jpeg;*.gif;*.webp;*.svg;*.bmp"), Title = L.Text("Add local image") })
                        if (imageDialog.ShowDialog(this) == DialogResult.OK)
                            await RequestAsync("imageChosen", new { path = DocumentImages.Import(filePath!, imageDialog.FileName) });
                    break;
                case "renameImage":
                    var relative = context?.GetProperty("path").GetString();
                    if (filePath is null || relative is null) break;
                    var current = DocumentImages.Resolve(filePath, relative) ?? throw new IOException(L.Text("Select a local image."));
                    var newName = VersionDialogs.FileName(this, Path.GetFileName(current));
                    if (newName is not null) await RequestAsync("imageRenamed", new { oldPath = relative, path = DocumentImages.RenameCopy(filePath, relative, newName) });
                    break;
                case "print":
                    if ((await RequestAsync("prepareExport")).GetProperty("cancelled").GetBoolean()) break;
                    await RequestAsync("preparePrint"); await RequestAsync("awaitImages"); web.CoreWebView2.ShowPrintUI(CoreWebView2PrintDialogKind.Browser); break;
                case "pdf":
                case "html":
                case "docx":
                    if ((await RequestAsync("prepareExport")).GetProperty("cancelled").GetBoolean()) break;
                    using (var exportDialog = new SaveFileDialog { Filter = command == "pdf" ? "PDF (*.pdf)|*.pdf" : command == "docx" ? "Word (*.docx)|*.docx" : "HTML (*.html)|*.html", DefaultExt = command, AddExtension = true, OverwritePrompt = true, FileName = Path.GetFileNameWithoutExtension(filePath ?? L.Text("Document")) + "." + command, Title = L.Text("Export document") })
                    {
                        if (exportDialog.ShowDialog(this) != DialogResult.OK) break;
                        if (command == "docx" && filePath is not null && string.Equals(Path.GetFullPath(exportDialog.FileName), Path.GetFullPath(filePath), StringComparison.OrdinalIgnoreCase)) throw new IOException(L.Text("Choose a different export file to preserve the Markdown document."));
                        if (command == "pdf")
                        {
                            await RequestAsync("preparePrint");
                            await RequestAsync("awaitImages");
                            if (!await web.CoreWebView2.PrintToPdfAsync(exportDialog.FileName)) throw new IOException(L.Text("Could not create the PDF."));
                        }
                        else if (command == "docx")
                        {
                            var exported = (await RequestAsync("docx")).GetProperty("docx");
                            DocumentDocx.Save(exportDialog.FileName, exported);
                            if (exported.GetProperty("missingImages").GetInt32() > 0)
                            {
                                await RequestAsync("notice", new { message = L.Text("Exported: ") + exportDialog.FileName + " · " + L.Text("Some images were unavailable and were replaced by their alternative text."), error = true });
                                break;
                            }
                        }
                        else
                        {
                            var exported = await RequestAsync("html");
                            var html = DocumentImages.EmbedHtml(exported.GetProperty("html").GetString()!, filePath);
                            File.WriteAllText(exportDialog.FileName, html, new System.Text.UTF8Encoding(false));
                        }
                        await RequestAsync("notice", new { message = L.Text("Exported: ") + exportDialog.FileName });
                    }
                    break;
            }
        }
        catch (UnauthorizedAccessException) { ShowError(L.Text("Access to the file or folder was denied. Check permissions or use Save as to choose another folder.")); }
        catch (Exception ex) { ShowError(L.Text("The operation did not complete. {0}", ex.Message)); }
        finally { busy = false; if (!IsDisposed && web.CoreWebView2 is not null) Send(new { type = "busy", value = false }); }
    }

    private void RefreshDocuments()
    {
        if (ready) Send(new { type = "documentList", payload = documents.Select(item => new { id = item.Id, name = item.Path is null ? L.Text("Untitled") : Path.GetFileName(item.Path), path = item.Path, dirty = item.Dirty }).ToArray() });
    }
    private async Task ActivateDocumentAsync(OpenDocument document)
    {
        if (active == document) return;
        var previous = active;
        active = document; documentEpoch++;
        try { document.Dirty = (await RequestAsync("activateDocument", new { id = document.Id })).GetProperty("dirty").GetBoolean(); }
        catch { active = previous; throw; }
        RefreshDocuments(); UpdateTitle();
    }
    private async Task NewDocumentAsync()
    {
        if (documents.Count >= 20) throw new IOException(L.Text("Close a tab before opening more documents (20 tab limit)."));
        var document = new OpenDocument(Guid.NewGuid().ToString("N"), new RecoveryStore(recoveryDirectory));
        documents.Add(document);
        try { await ActivateDocumentAsync(document); }
        catch { documents.Remove(document); throw; }
    }
    private async Task OpenPathsAsync(IReadOnlyList<string> paths)
    {
        // Each file goes through OpenDocumentAsync, so a file that is already open just activates its tab.
        // TODO(human): decide what happens when one file in a batch fails (for example, the 20-tab limit or an unreadable file).
        foreach (var path in paths) await OpenDocumentAsync(path);
    }
    private async Task OpenDocumentAsync(string path)
    {
        path = Path.GetFullPath(path);
        var existing = documents.FirstOrDefault(item => item.Path is not null && string.Equals(Path.GetFullPath(item.Path), path, StringComparison.OrdinalIgnoreCase));
        if (existing is not null) { await ActivateDocumentAsync(existing); return; }
        var bytes = DocumentFiles.ReadBytes(path); var markdown = DocumentFiles.Decode(bytes);
        if (filePath is not null || !(await RequestAsync("state")).GetProperty("reusableBlank").GetBoolean()) await NewDocumentAsync();
        await LoadAsync(markdown, path, bytes);
    }
    private async Task CloseDocumentAsync(JsonElement? context)
    {
        var id = context is { } value && value.TryGetProperty("documentId", out var property) ? property.GetString() : active.Id;
        var document = documents.FirstOrDefault(item => item.Id == id);
        if (document is null) return;
        var previous = active;
        await ActivateDocumentAsync(document);
        if (!await ConfirmDiscardAsync()) { await ActivateDocumentAsync(previous); return; }
        var index = documents.IndexOf(document);
        // Keep one blank tab, and clear a discarded draft only after its replacement is ready.
        if (documents.Count == 1) await LoadAsync("", null, null);
        else
        {
            await ActivateDocumentAsync(previous != document ? previous : documents[index == 0 ? 1 : index - 1]);
            documents.Remove(document); await RequestAsync("removeDocument", new { id });
        }
        document.Recovery.Clear(); RefreshDocuments();
    }
    // Called after ConfirmCloseAllAsync succeeded. Like closing the last tab, it leaves one blank document open.
    private async Task CloseAllDocumentsAsync()
    {
        var keep = documents[0];
        await ActivateDocumentAsync(keep);
        foreach (var item in documents.Skip(1).ToArray())
        {
            documents.Remove(item); await RequestAsync("removeDocument", new { id = item.Id }); item.Recovery.Clear();
        }
        await LoadAsync("", null, null);
        keep.Recovery.Clear(); RefreshDocuments();
    }
    private async Task<bool> ConfirmCloseAllAsync()
    {
        var previous = active;
        foreach (var item in documents.ToArray())
        {
            await ActivateDocumentAsync(item);
            if (!await ConfirmDiscardAsync()) { await ActivateDocumentAsync(previous); return false; }
        }
        return true;
    }
    private void EnsureUniquePath(string path)
    {
        if (documents.Any(item => item != active && item.Path is not null && string.Equals(Path.GetFullPath(item.Path), Path.GetFullPath(path), StringComparison.OrdinalIgnoreCase)))
            throw new IOException(L.Text("This file is open in another tab. Close that tab before saving to this path."));
    }
    private string[] ReadRecent()
    {
        try { return JsonSerializer.Deserialize<string[]>(File.ReadAllBytes(recentFile))?.Where(path => !string.IsNullOrWhiteSpace(path)).Distinct(StringComparer.OrdinalIgnoreCase).Take(10).ToArray() ?? []; }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { return []; }
    }
    private void RememberRecent(string path)
    {
        try
        {
            var paths = new[] { Path.GetFullPath(path) }.Concat(ReadRecent()).Distinct(StringComparer.OrdinalIgnoreCase).Take(10).ToArray();
            Directory.CreateDirectory(Path.GetDirectoryName(recentFile)!);
            var temporary = recentFile + ".tmp";
            File.WriteAllBytes(temporary, JsonSerializer.SerializeToUtf8Bytes(paths)); Compatibility.ReplaceFile(temporary, recentFile);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { /* Recent files are optional; saving a document has already succeeded. */ }
    }
    private async Task ShowWorkspaceAsync(bool choose)
    {
        if (choose || workspaceFolder is null)
        {
            using var dialog = new FolderBrowserDialog { Description = L.Text("Choose a folder to search Markdown documents"), ShowNewFolderButton = false };
            if (dialog.ShowDialog(this) != DialogResult.OK) return;
            workspaceFolder = dialog.SelectedPath;
        }
        var folder = workspaceFolder;
        var snapshot = await Task.Run(() => WorkspaceFiles.Read(folder));
        var open = new List<object>();
        foreach (var item in documents.Where(item => item.Path is not null && WorkspaceFiles.Contains(folder, item.Path)))
        {
            var draft = await CurrentDraftAsync(item);
            open.Add(new { path = item.Path, markdown = draft.Markdown, profile = draft.Profile, dirty = item.Dirty });
        }
        await RequestAsync("workspaceFiles", new { root = folder, files = snapshot.Files, skipped = snapshot.Skipped, limited = snapshot.Limited, open });
    }

    private async Task LoadAsync(string markdown, string? path, byte[]? bytes)
    {
        // Relative image requests must resolve against the incoming document, not the previous file.
        var previousPath = filePath; var previousBytes = diskBytes;
        filePath = path; diskBytes = bytes;
        try { await RequestAsync("load", new { markdown, name = path is null ? L.Text("Untitled") : Path.GetFileName(path), documentKey = path is null ? null : Path.GetFullPath(path) }); }
        catch { filePath = previousPath; diskBytes = previousBytes; throw; }
        filePath = path; diskBytes = bytes; dirty = false; UpdateTitle();
        documentEpoch++;
        recovery.Clear();
        if (path is not null) RememberRecent(path);
        RefreshDocuments();
    }

    private async Task<bool> SaveAsync(bool saveAs)
    {
        var snapshot = await RequestAsync("prepareSave");
        if (snapshot.TryGetProperty("cancelled", out var cancelled) && cancelled.GetBoolean()) return false;
        var markdown = snapshot.GetProperty("markdown").GetString()!;
        string? target = filePath;
        if (saveAs || target is null)
        {
            target = dialogs.Save(this, filePath);
            if (target is null) return false;
        }
        bool samePath = filePath is not null && string.Equals(Path.GetFullPath(target), Path.GetFullPath(filePath), StringComparison.OrdinalIgnoreCase);
        if (!string.Equals(Path.GetExtension(target), ".md", StringComparison.OrdinalIgnoreCase)) throw new IOException(L.Text("Choose a file name with the .md extension."));
        EnsureUniquePath(target);
        if (!samePath && filePath is not null)
        {
            var attachments = await RequestAsync("attachments");
            DocumentImages.CopyForSaveAs(filePath, target, attachments.GetProperty("images").EnumerateArray().Select(value => value.GetString()!).ToArray());
        }
        try { diskBytes = DocumentFiles.Save(target, markdown, diskBytes, samePath); }
        catch (DocumentConflictException) { return await ResolveConflictAsync(markdown); }
        filePath = target;
        await RequestAsync("saved", new { name = Path.GetFileName(target), documentKey = Path.GetFullPath(target) });
        dirty = false; documentEpoch++; recovery.Clear(); RememberRecent(target); UpdateTitle(); RefreshDocuments(); return true;
    }

    private async Task<bool> ResolveConflictAsync(string ours)
    {
        if (filePath is null) return false;
        string theirs;
        try { theirs = DocumentFiles.Decode(DocumentFiles.ReadBytes(filePath)); }
        catch (IOException ex) { theirs = L.Text("Could not read the file: ") + ex.Message; }
        var decision = dialogs is SmokeDocumentDialogs smoke ? smoke.ConflictAnswer : VersionDialogs.Conflict(this, ours, theirs);
        if (decision == ConflictDecision.SaveCopy)
        {
            var target = dialogs.Save(this, filePath);
            if (target is null) return false;
            if (string.Equals(Path.GetFullPath(target), Path.GetFullPath(filePath), StringComparison.OrdinalIgnoreCase)) throw new IOException(L.Text("Choose a different file name for the copy."));
            if (!string.Equals(Path.GetExtension(target), ".md", StringComparison.OrdinalIgnoreCase)) throw new IOException(L.Text("Choose an .md file."));
            EnsureUniquePath(target);
            var attachments = await RequestAsync("attachments");
            DocumentImages.CopyForSaveAs(filePath, target, attachments.GetProperty("images").EnumerateArray().Select(value => value.GetString()!).ToArray());
            diskBytes = DocumentFiles.Save(target, ours, null, false); filePath = target;
            await RequestAsync("saved", new { name = Path.GetFileName(target), documentKey = Path.GetFullPath(target) }); dirty = false; recovery.Clear(); RememberRecent(target); UpdateTitle(); RefreshDocuments(); return true;
        }
        if (decision == ConflictDecision.Reload)
        {
            var bytes = DocumentFiles.ReadBytes(filePath); var source = DocumentFiles.Decode(bytes);
            recovery.KeepCopy(await CurrentDraftAsync()); await LoadAsync(source, filePath, bytes);
            await RequestAsync("notice", new { message = L.Text("The file was reloaded. Previous edits are available through Restore draft.") });
        }
        return false;
    }
    private async Task<RecoveryDraft> CurrentDraftAsync(OpenDocument? document = null)
    {
        document ??= active;
        var path = document.Path; var bytes = document.Bytes;
        var snapshot = await RequestAsync("documentRecovery", new { id = document.Id });
        using var process = System.Diagnostics.Process.GetCurrentProcess();
        return new RecoveryDraft(1, path, snapshot.GetProperty("markdown").GetString()!, snapshot.GetProperty("savedMarkdown").GetString()!, bytes, DateTime.UtcNow, process.Id, process.StartTime.ToUniversalTime().Ticks, snapshot.GetProperty("profile").Clone());
    }
    private async Task WriteRecoveryAsync()
    {
        if (!ready || busy || !documents.Any(item => item.Dirty) || recoveryWriting) return;
        recoveryWriting = true;
        var epoch = documentEpoch;
        try {
            foreach (var item in documents.Where(item => item.Dirty).ToArray())
            {
                if (epoch != documentEpoch || busy) break;
                var draft = await CurrentDraftAsync(item);
                if (epoch == documentEpoch && !busy && documents.Contains(item) && item.Dirty) item.Recovery.Write(draft);
            }
            recoveryWarning = false;
        }
        catch (Exception ex)
        {
            if (!recoveryWarning) { recoveryWarning = true; Send(new { type = "notice", payload = new { message = L.Text("Could not write the recovery draft: ") + ex.Message, error = true } }); }
        }
        finally { recoveryWriting = false; }
    }
    private async Task RecoverAsync(bool confirmCurrent)
    {
        var available = recovery.Available();
        if (available.Count == 0) { if (confirmCurrent) await RequestAsync("notice", new { message = L.Text("No recovery drafts are available.") }); return; }
        var entry = VersionDialogs.Recover(this, available, recovery.Remove);
        if (entry is null) return;
        await NewDocumentAsync();
        await RestoreDraftAsync(entry);
    }
    private async Task RestoreDraftAsync(RecoveryEntry entry)
    {
        var duplicate = documents.Any(item => item != active && item.Path is not null && entry.Draft.Path is not null && string.Equals(Path.GetFullPath(item.Path), Path.GetFullPath(entry.Draft.Path), StringComparison.OrdinalIgnoreCase));
        await LoadAsync(entry.Draft.SavedMarkdown, duplicate ? null : entry.Draft.Path, duplicate ? null : entry.Draft.DiskBytes);
        await RequestAsync("restoreDraft", new { markdown = entry.Draft.Markdown, savedMarkdown = entry.Draft.SavedMarkdown, profile = entry.Draft.Profile });
        dirty = entry.Draft.Markdown != entry.Draft.SavedMarkdown;
        // Copy into this session before removing the previous recovery file.
        recovery.Write(await CurrentDraftAsync()); recovery.Remove(entry); UpdateTitle();
    }
    private async Task RecoverySmokeAsync(string directory)
    {
        try
        {
            var entries = recovery.Available();
            if (entries.Count != 3) throw new IOException("The crash did not preserve all three tab drafts.");
            foreach (var entry in entries)
            {
                await NewDocumentAsync(); await RestoreDraftAsync(entry);
                var actual = (await RequestAsync("export")).GetProperty("markdown").GetString();
                if (actual != entry.Draft.Markdown || !dirty || (entry.Draft.Path is not null && File.ReadAllText(entry.Draft.Path) != entry.Draft.SavedMarkdown)) throw new IOException("Recovery lost edits or changed an original.");
                if ((await RequestAsync("recovery")).GetProperty("profile").GetRawText() != entry.Draft.Profile!.Value.GetRawText()) throw new IOException("Recovery lost a tab profile.");
            }
            File.WriteAllText(Path.Combine(directory, "recovery-result.json"), JsonSerializer.Serialize(new { success = true, dirty, originalUnchanged = true, recoveredTabs = entries.Count, markdown = "Unsaved edit restored in all tabs" }));
        }
        catch (Exception ex) { Environment.ExitCode = 1; File.WriteAllText(Path.Combine(directory, "recovery-result.json"), JsonSerializer.Serialize(new { success = false, error = ex.ToString() })); }
        finally { allowClose = true; Close(); }
    }

    private async Task StartCrashRecoverySessionAsync(string directory)
    {
        Directory.CreateDirectory(directory);
        var root = Path.GetFullPath(directory);
        var original = Path.Combine(root, "Original.md");
        const string baseline = "# Crash recovery test\n\nSaved original\n";
        if (!File.Exists(original)) File.WriteAllText(original, baseline);
        var bytes = DocumentFiles.ReadBytes(original);
        await LoadAsync(DocumentFiles.Decode(bytes), original, bytes);
        await web.ExecuteScriptAsync("document.querySelector('#editor').append(Object.assign(document.createElement('p'), {textContent: 'Unsaved edit'})); document.querySelector('#editor').dispatchEvent(new Event('input', {bubbles:true}));");
        var state = await RequestAsync("state");
        if (!state.GetProperty("dirty").GetBoolean()) throw new IOException("Test edit did not make the document dirty.");
        dirty = true;
        var second = Path.Combine(root, "Second.md"); File.WriteAllText(second, "# Second saved original\n");
        await OpenDocumentAsync(second);
        await web.ExecuteScriptAsync("document.querySelector('#profile-review').click(); document.querySelector('#profile-choice').value='obsidian'; document.querySelector('#profile-choice').dispatchEvent(new Event('change')); document.querySelector('[data-profile=apply]').click(); document.querySelector('#menu-bar [data-v2=source]').click(); document.querySelector('#source-editor').value = '# Unsaved edit in source\\n\\n[[Original]]\\n'; document.querySelector('#source-editor').dispatchEvent(new Event('input')); ");
        await NewDocumentAsync();
        await web.ExecuteScriptAsync("document.querySelector('#editor p').textContent = 'Unsaved edit in untitled tab'; document.querySelector('#editor').dispatchEvent(new Event('input', {bubbles:true}));");
        await WriteRecoveryAsync();
        if (!Directory.Exists(Path.Combine(root, "Recovery")) || !Directory.EnumerateFiles(Path.Combine(root, "Recovery"), "*.json").Any()) throw new IOException("Recovery draft was not written before the crash.");
        using var process = System.Diagnostics.Process.GetCurrentProcess();
        var signal = new { pid = process.Id, startTicks = process.StartTime.ToUniversalTime().Ticks };
        File.WriteAllText(Path.Combine(root, "crash-session-ready.json"), JsonSerializer.Serialize(signal));
        recoveryTimer.Start();
    }

    private async Task<bool> ConfirmDiscardAsync()
    {
        var state = await RequestAsync("state");
        dirty = state.GetProperty("dirty").GetBoolean();
        if (!dirty) return true;
        return dialogs.ConfirmSave(this) switch
        {
            DialogResult.Yes => await SaveAsync(false),
            DialogResult.No => true,
            _ => false
        };
    }

    private void OnFormClosing(object? sender, FormClosingEventArgs e)
    {
        if (allowClose || !ready) return;
        e.Cancel = true;
        if (!busy) BeginInvoke(async () => await RunActionAsync("close"));
    }

    private void UpdateTitle() => Text = (dirty ? "* " : "") + (filePath is null ? L.Text("Untitled") : Path.GetFileName(filePath)) + " — " + L.Text("Markdown Editor");
    private void ShowError(string message) => MessageBox.Show(this, message, L.Text("Markdown Editor"), MessageBoxButtons.OK, MessageBoxIcon.Error);

    private async Task SmokeTestAsync(string directory)
    {
        Directory.CreateDirectory(directory);
        try
        {
            await TabLifecycleSmokeAsync(directory);
            await AuthoringSmokeAsync();
            const string source = "# Перевірка\n\nТекст **жирний**.\n\n```js\nconst x = 1;\n```\n";
            await LoadAsync(source, null, null);
            await web.ExecuteScriptAsync("document.querySelector('#editor').append(Object.assign(document.createElement('p'), {textContent: 'Додано у WebView2'})); document.querySelector('#editor').dispatchEvent(new Event('input', {bubbles:true}));");
            var result = await RequestAsync("export");
            var output = result.GetProperty("markdown").GetString()!;
            if (!output.Contains("Додано у WebView2") || !output.Contains("```js\nconst x = 1;\n```")) throw new Exception("Невірний експорт WebView2.");
            var smokeDialogs = (SmokeDocumentDialogs)dialogs;
            await web.ExecuteScriptAsync("document.querySelector('#profile-review').click(); document.querySelector('#profile-choice').value = 'obsidian'; document.querySelector('#profile-choice').dispatchEvent(new Event('change')); document.querySelector('[data-profile=apply]').click();");
            smokeDialogs.Answer = DialogResult.Cancel;
            if (await ConfirmDiscardAsync()) throw new Exception("Скасування не захистило документ.");
            smokeDialogs.Answer = DialogResult.Yes;
            smokeDialogs.SavePath = null;
            if (await ConfirmDiscardAsync()) throw new Exception("Скасування вибору шляху не захистило документ.");
            smokeDialogs.SavePath = Path.Combine(directory, "smoke.md");
            if (!await ConfirmDiscardAsync()) throw new Exception("Збереження перед продовженням не завершилося.");
            if (File.ReadAllText(smokeDialogs.SavePath) != output) throw new Exception("Невірний запис файла оболонкою.");
            var state = await RequestAsync("state");
            if (state.GetProperty("dirty").GetBoolean()) throw new Exception("Стан dirty не скинувся.");
            smokeDialogs.SavePath = Path.Combine(directory, "save-as.md");
            if (!await SaveAsync(true) || filePath != smokeDialogs.SavePath) throw new Exception("Зберегти як не змінило шлях.");
            await LoadAsync(File.ReadAllText(filePath!), filePath, DocumentFiles.ReadBytes(filePath!));
            if ((await RequestAsync("recovery")).GetProperty("profile").GetProperty("id").GetString() != "obsidian") throw new Exception("Save as did not remember the document profile.");
            await web.ExecuteScriptAsync("document.querySelector('#editor p').append(' Зміни'); document.querySelector('#editor').dispatchEvent(new Event('input', {bubbles:true}));");
            await SaveAsync(false);
            if (!File.ReadAllText(smokeDialogs.SavePath).Contains("Зміни")) throw new Exception("Збереження у відкритий файл не працює.");
            await web.ExecuteScriptAsync("document.querySelector('#editor p').append(' Незбережені'); document.querySelector('#editor').dispatchEvent(new Event('input', {bubbles:true}));");
            var editedTab = active;
            var editedSource = (await RequestAsync("export")).GetProperty("markdown").GetString();
            await RunActionAsync("new");
            if (active == editedTab || dirty || !editedTab.Dirty) throw new IOException("New did not preserve the previous dirty tab.");
            await ActivateDocumentAsync(editedTab);
            var switchedSource = (await RequestAsync("export")).GetProperty("markdown").GetString();
            if (switchedSource != editedSource || !dirty) throw new IOException($"Tab switch lost the edited document. Dirty={dirty}; source matches={switchedSource == editedSource}.");
            smokeDialogs.Answer = DialogResult.Cancel;
            await CloseDocumentAsync(null);
            if (active != editedTab || !dirty || !documents.Contains(editedTab)) throw new IOException("Cancel did not protect the dirty tab.");
            smokeDialogs.Answer = DialogResult.No;
            await CloseDocumentAsync(null);
            if (documents.Contains(editedTab) || dirty || filePath is not null) throw new IOException("Closing a dirty tab did not select its blank neighbor.");
            smokeDialogs.OpenPath = Path.Combine(directory, "smoke.md");
            await RunActionAsync("open");
            if (filePath != smokeDialogs.OpenPath || dirty) throw new Exception("Відкриття файла не відновило стан.");
            var reopened = await RequestAsync("export");
            if (reopened.GetProperty("markdown").GetString() != output) throw new Exception("Повторне відкриття змінило Markdown.");
            // Exercise persistence and both conflict choices without displaying real dialogs.
            await web.ExecuteScriptAsync("document.querySelector('#editor p').append(' Recovery draft'); document.querySelector('#editor').dispatchEvent(new Event('input', {bubbles:true}));");
            var draft = await CurrentDraftAsync(); recovery.KeepCopy(draft);
            var persisted = recovery.Available().Single();
            if (!persisted.Draft.Markdown.Contains("Recovery draft") || File.ReadAllText(filePath!).Contains("Recovery draft")) throw new Exception("Чернетка перезаписала оригінал.");
            await LoadAsync(persisted.Draft.SavedMarkdown, persisted.Draft.Path, persisted.Draft.DiskBytes);
            await web.ExecuteScriptAsync("document.querySelector('#profile-review').click(); document.querySelector('#profile-choice').value = 'gitlab'; document.querySelector('#profile-choice').dispatchEvent(new Event('change')); document.querySelector('[data-profile=apply]').click();");
            await RequestAsync("restoreDraft", new { markdown = persisted.Draft.Markdown, savedMarkdown = persisted.Draft.SavedMarkdown, profile = persisted.Draft.Profile }); recovery.Remove(persisted);
            if ((await RequestAsync("recovery")).GetProperty("profile").GetProperty("id").GetString() != "obsidian") throw new Exception("Recovery did not restore the recorded document profile.");
            if (!(await RequestAsync("state")).GetProperty("dirty").GetBoolean()) throw new Exception("Відновлена чернетка має бути незбереженою.");
            File.WriteAllText(filePath!, "External version\n"); smokeDialogs.ConflictAnswer = ConflictDecision.Cancel;
            if (await SaveAsync(false) || File.ReadAllText(filePath!) != "External version\n") throw new Exception("Конфлікт не захистив зовнішню версію.");
            smokeDialogs.ConflictAnswer = ConflictDecision.SaveCopy; smokeDialogs.SavePath = Path.Combine(directory, "conflict-copy.md");
            if (!await SaveAsync(false) || !File.ReadAllText(smokeDialogs.SavePath).Contains("Recovery draft")) throw new Exception("Збереження копії при конфлікті не працює.");
            await web.ExecuteScriptAsync("document.querySelector('#editor p').append(' Before reload'); document.querySelector('#editor').dispatchEvent(new Event('input', {bubbles:true}));");
            File.WriteAllText(filePath!, "New disk version\n"); smokeDialogs.ConflictAnswer = ConflictDecision.Reload;
            await SaveAsync(false);
            if ((await RequestAsync("export")).GetProperty("markdown").GetString() != "New disk version\n" || !recovery.Available().Any(e => e.Draft.Markdown.Contains("Before reload"))) throw new Exception("Перечитування не зберегло поточні правки.");
            var png = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=");
            File.WriteAllBytes(Path.Combine(directory, "pixel.png"), png);
            const string printSource = "# Export verification\n\nText **bold**\n\n![Pixel](pixel.png)\n\n| A | B |\n| --- | --- |\n| One | Two |\n";
            await LoadAsync(printSource, Path.Combine(directory, "print.md"), null);
            var htmlResult = await RequestAsync("html"); var html = DocumentImages.EmbedHtml(htmlResult.GetProperty("html").GetString()!, filePath);
            if (!html.Contains("data:image/png;base64,") || html.Contains("<script")) throw new Exception("Некоректний автономний HTML.");
            File.WriteAllText(Path.Combine(directory, "export.html"), html);
            var docxResult = (await RequestAsync("docx")).GetProperty("docx");
            var docxPath = Path.Combine(directory, "export.docx"); DocumentDocx.Save(docxPath, docxResult);
            using (var package = new System.IO.Compression.ZipArchive(File.OpenRead(docxPath), System.IO.Compression.ZipArchiveMode.Read))
                if (package.GetEntry("word/document.xml") is null || package.GetEntry("word/media/image1.png") is null) throw new IOException("Native DOCX export did not include document content and the local image.");
            await RequestAsync("preparePrint"); await RequestAsync("awaitImages");
            var pdf = Path.Combine(directory, "export.pdf");
            if (!await web.CoreWebView2.PrintToPdfAsync(pdf) || !System.Text.Encoding.ASCII.GetString(File.ReadAllBytes(pdf), 0, 4).Equals("%PDF")) throw new Exception("PDF не створено.");
            const string dialectSource = "# Profile export\n\n```mermaid\ngraph LR\n  A --> B\n```\n";
            await LoadAsync(dialectSource, Path.Combine(directory, "dialect.md"), null);
            await web.ExecuteScriptAsync("document.querySelector('#profile-review').click(); document.querySelector('#profile-choice').value = 'gitlab'; document.querySelector('#profile-choice').dispatchEvent(new Event('change')); document.querySelector('[data-profile=apply]').click();");
            foreach (var accept in new[] { false, true })
            {
                var preflight = RequestAsync("prepareExport");
                var opened = false;
                for (var attempt = 0; attempt < 40 && !opened; attempt++)
                {
                    opened = await web.ExecuteScriptAsync("Boolean(document.querySelector('#profile-dialog').open)") == "true";
                    if (!opened) await Task.Delay(100);
                }
                if (!opened) throw new IOException("The native export request did not open the compatibility review.");
                await web.ExecuteScriptAsync(accept ? "document.querySelector('[data-profile=apply]').click()" : "document.querySelector('[data-profile=cancel]').click()");
                if ((await preflight).GetProperty("cancelled").GetBoolean() == accept) throw new IOException("The compatibility review did not honor the export decision.");
            }
            if ((await RequestAsync("export")).GetProperty("markdown").GetString() != dialectSource || (await RequestAsync("recovery")).GetProperty("profile").GetProperty("id").GetString() != "gitlab") throw new IOException("Export changed the source or document profile.");
            var diagramHtml = DocumentImages.EmbedHtml((await RequestAsync("html")).GetProperty("html").GetString()!, filePath);
            if (!diagramHtml.Contains("data:image/svg+xml;charset=utf-8,") || diagramHtml.Contains("<script")) throw new IOException("The native standalone HTML export did not retain the rendered Mermaid image.");
            File.WriteAllText(Path.Combine(directory, "mermaid.html"), diagramHtml);
            await RequestAsync("preparePrint"); await RequestAsync("awaitImages");
            if (await web.ExecuteScriptAsync("Boolean(document.querySelector('#print-document .mermaid-diagram img')?.naturalWidth)") != "true") throw new IOException("The native print document did not load its Mermaid image.");
            if (!await web.CoreWebView2.PrintToPdfAsync(Path.Combine(directory, "mermaid.pdf"))) throw new IOException("Mermaid PDF export failed.");
            smokeDialogs.SavePath = Path.Combine(directory, "mermaid-source.md");
            if (!await SaveAsync(true) || File.ReadAllText(smokeDialogs.SavePath) != dialectSource) throw new IOException("Rendering changed the saved Mermaid source.");
            await LoadAsync(dialectSource, smokeDialogs.SavePath, DocumentFiles.ReadBytes(smokeDialogs.SavePath));
            await RequestAsync("html"); await RequestAsync("awaitImages");
            if (await web.ExecuteScriptAsync("Boolean(document.querySelector('#editor [data-mermaid-preview] img')?.naturalWidth)") != "true") throw new IOException("Mermaid preview did not survive reopening in WebView2.");
            const string tableSource = "| A | B |\n| --- | --- |\n| First | Other |\n| Last | Row |\n";
            await LoadAsync(tableSource, null, null);
            await web.ExecuteScriptAsync("{ const editor = document.querySelector('#editor'), cell = editor.querySelector('td'); editor.focus(); window.getSelection().collapse(cell, cell.childNodes.length); document.dispatchEvent(new Event('selectionchange')); editor.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertParagraph' })); document.execCommand('insertText', false, 'Second paragraph'); }");
            smokeDialogs.SavePath = Path.Combine(directory, "table-paragraphs.md");
            if (!await SaveAsync(false)) throw new IOException("The table paragraph smoke document was not saved.");
            var tableMarkdown = File.ReadAllText(smokeDialogs.SavePath);
            if (!tableMarkdown.Contains("First<br><br>Second paragraph")) throw new IOException("Cell paragraphs were flattened while saving.");
            await LoadAsync(tableMarkdown, smokeDialogs.SavePath, DocumentFiles.ReadBytes(smokeDialogs.SavePath));
            if (await web.ExecuteScriptAsync("document.querySelector('#editor td').querySelectorAll('p').length") != "2") throw new IOException("Cell paragraphs did not survive reopening.");
            await web.ExecuteScriptAsync("{ const table = document.querySelector('#editor table'); document.querySelector('#editor').focus(); window.getSelection().collapse(table.rows[1].cells[0], 0); document.dispatchEvent(new Event('selectionchange')); window.markdownEditor.features.tables.select([table.rows[1].cells[0], table.rows[2].cells[0]]); document.querySelector('#menu-bar [data-table=rowDelete]').click(); }");
            if (await web.ExecuteScriptAsync("document.querySelectorAll('#editor tr').length") != "1") throw new IOException("Selected table rows were not all deleted.");
            await web.ExecuteScriptAsync("window.markdownEditor.features.undo()");
            if ((await RequestAsync("export")).GetProperty("markdown").GetString() != tableMarkdown) throw new IOException("Undo did not restore the table and its paragraphs.");
            await MultiDocumentSmokeAsync(directory);
            File.WriteAllText(Path.Combine(directory, "result.json"), JsonSerializer.Serialize(new { success = true, runtime = web.CoreWebView2.Environment.BrowserVersionString, discardPrompts = smokeDialogs.Prompts, checks = "bridge, export, cancel, canceled-save, save-before-discard, save-as, save, new, reopen, persisted-recovery, remembered-profile, save-as-profile, recovered-profile, export-fallback-cancel, export-fallback-continue, conflict-cancel, conflict-copy, reload-with-backup, standalone-html, pdf, table-paragraph-save-reopen, table-bulk-delete, table-undo, independent-tabs, close-tab-cancel, close-all-cancel, duplicate-path-protection, recent-files, workspace-search-navigation, independent-recovery, offline-mermaid, mermaid-html, mermaid-pdf, mermaid-source-save-reopen, documents-menu, close-all-documents" }));
        }
        catch (Exception ex)
        {
            File.WriteAllText(Path.Combine(directory, "result.json"), JsonSerializer.Serialize(new { success = false, error = ex.ToString() }));
            Environment.ExitCode = 1;
        }
        finally { allowClose = true; Close(); }
    }

    private async Task TabLifecycleSmokeAsync(string directory)
    {
        var folder = Path.Combine(directory, "tabs"); Directory.CreateDirectory(folder);
        var firstPath = Path.Combine(folder, "First.md"); var secondPath = Path.Combine(folder, "Second.md");
        const string firstSource = "# First document\n"; const string secondSource = "# Second document\n";
        File.WriteAllText(firstPath, firstSource); File.WriteAllText(secondPath, secondSource);
        var initial = active;
        await OpenDocumentAsync(firstPath);
        if (active != initial || documents.Count != 1 || filePath != firstPath) throw new IOException("Opening the first file did not reuse the untouched startup tab.");
        await OpenDocumentAsync(secondPath);
        var second = active;
        if (documents.Count != 2 || second == initial) throw new IOException("Opening another file replaced an existing document.");
        await NewDocumentAsync(); var blank = active;
        await ActivateDocumentAsync(second);
        async Task ClickTabAsync(string id, bool close)
        {
            var selector = close ? "button:not([role=tab])" : "[role=tab]";
            await web.ExecuteScriptAsync($"[...document.querySelectorAll('#document-tabs [role=tab]')].find(tab => tab.dataset.documentId === {JsonSerializer.Serialize(id)}).parentElement.querySelector({JsonSerializer.Serialize(selector)}).click()");
        }
        async Task WaitAsync(Func<bool> condition)
        {
            for (var attempt = 0; attempt < 100; attempt++) { if (!busy && condition()) return; await Task.Delay(50); }
            throw new IOException("The tab button did not complete its native action.");
        }
        await ClickTabAsync(blank.Id, true);
        await WaitAsync(() => !documents.Contains(blank));
        if (active != second || !documents.Contains(initial) || !documents.Contains(second) || (await CurrentDraftAsync()).Markdown != secondSource) throw new IOException("Closing an inactive blank tab closed or switched away from the open document.");
        await ClickTabAsync(initial.Id, false);
        await WaitAsync(() => active == initial);
        if ((await CurrentDraftAsync()).Markdown != firstSource) throw new IOException("Clicking an inactive document tab did not activate it.");
        await NewDocumentAsync(); var draft = active;
        await web.ExecuteScriptAsync("document.querySelector('#editor p').textContent='Preserve this untitled draft'; document.querySelector('#editor').dispatchEvent(new Event('input', {bubbles:true}));");
        await RequestAsync("state");
        var draftSource = (await CurrentDraftAsync()).Markdown;
        if (!draftSource.Contains("Preserve this untitled draft")) throw new IOException("The tab smoke test did not create its untitled draft.");
        var emptyPath = Path.Combine(folder, "Empty.md"); File.WriteAllText(emptyPath, "");
        await OpenDocumentAsync(emptyPath); var emptyFile = active;
        if (active == draft || (await CurrentDraftAsync(draft)).Markdown != draftSource) throw new IOException("Opening a file discarded an edited untitled tab.");
        var smoke = (SmokeDocumentDialogs)dialogs; smoke.Answer = DialogResult.Cancel; var prompts = smoke.Prompts;
        await ClickTabAsync(draft.Id, true);
        await WaitAsync(() => smoke.Prompts > prompts);
        if (!documents.Contains(draft) || active != emptyFile) throw new IOException("Canceling an inactive draft close lost a tab or its active neighbor.");
        smoke.Answer = DialogResult.No;
        await ClickTabAsync(draft.Id, true);
        await WaitAsync(() => !documents.Contains(draft));
        if (active != emptyFile || !documents.Contains(emptyFile)) throw new IOException("Closing an inactive draft closed the current document.");
        var anotherPath = Path.Combine(folder, "Another.md"); File.WriteAllText(anotherPath, "Another file\n");
        var count = documents.Count;
        await OpenDocumentAsync(anotherPath);
        if (!documents.Contains(emptyFile) || emptyFile.Path != emptyPath || documents.Count != count + 1) throw new IOException("Opening a file replaced an existing empty file tab.");
        await NewDocumentAsync(); var reusable = active; count = documents.Count;
        var reusedPath = Path.Combine(folder, "Reused.md"); File.WriteAllText(reusedPath, "Reused blank tab\n");
        await OpenDocumentAsync(reusedPath);
        if (active != reusable || documents.Count != count || filePath != reusedPath) throw new IOException("Opening a file did not reuse a newly created untouched tab.");
        while (documents.Count > 1) await CloseDocumentAsync(JsonSerializer.SerializeToElement(new { documentId = documents.First(item => item != active).Id }));
        await LoadAsync("", null, null);
    }

    private async Task AuthoringSmokeAsync()
    {
        const string source = "hello helllo помлка\r\n";
        await LoadAsync(source, null, null);
        var checkedSpelling = false;
        for (var attempt = 0; attempt < 300; attempt++)
        {
            if (await web.ExecuteScriptAsync("window.markdownEditor.spelling.issues.length === 2") == "true") { checkedSpelling = true; break; }
            await Task.Delay(50);
        }
        if (!checkedSpelling || (await CurrentDraftAsync()).Markdown != source || dirty) throw new IOException("Packaged offline spelling did not preserve the clean document while checking both languages.");
        await web.ExecuteScriptAsync("document.querySelector('[data-authoring=\"Local snapshots…\"]').click();");
        for (var attempt = 0; attempt < 100 && await web.ExecuteScriptAsync("document.querySelector('#snapshot-create').disabled") == "true"; attempt++) await Task.Delay(50);
        await web.ExecuteScriptAsync("document.querySelector('#snapshot-create').click()");
        var created = false;
        for (var attempt = 0; attempt < 100; attempt++)
        {
            if (await web.ExecuteScriptAsync("document.querySelectorAll('#snapshot-list option').length === 1 && !document.querySelector('#snapshot-restore').disabled") == "true") { created = true; break; }
            await Task.Delay(50);
        }
        if (!created) throw new IOException("Packaged local snapshot storage was unavailable.");
        await web.ExecuteScriptAsync("document.querySelector('#snapshots-dialog').close()");
        var first = active;
        const string template = "# Meeting\n\n## Decisions\n\n- [ ] Follow up\n";
        await RunActionAsync("newFromTemplate", JsonSerializer.SerializeToElement(new { markdown = template }));
        if (active == first || !documents.Contains(first) || !dirty || !(await CurrentDraftAsync()).Markdown.Contains("# Meeting") || (await CurrentDraftAsync(first)).Markdown != source) throw new IOException("Creating a document from a template lost another tab or failed to create an unsaved draft.");
        ((SmokeDocumentDialogs)dialogs).Answer = DialogResult.No;
        await CloseDocumentAsync(null);
        await LoadAsync("", null, null);
    }

    private async Task MultiDocumentSmokeAsync(string directory)
    {
        var first = active; var firstPath = filePath!;
        await web.ExecuteScriptAsync("document.querySelector('#editor').append(Object.assign(document.createElement('p'), {textContent:'First tab unsaved'})); document.querySelector('#editor').dispatchEvent(new Event('input', {bubbles:true}));");
        var firstDraft = await CurrentDraftAsync();
        await NewDocumentAsync();
        await web.ExecuteScriptAsync("document.querySelector('#editor p').textContent='Second tab unsaved'; document.querySelector('#editor').dispatchEvent(new Event('input', {bubbles:true}));");
        var second = active;
        var secondDraft = await CurrentDraftAsync();
        await WriteRecoveryAsync();
        var persisted = Directory.GetFiles(recoveryDirectory, "*.json").Select(path => JsonSerializer.Deserialize<RecoveryDraft>(File.ReadAllBytes(path))!).ToArray();
        if (!persisted.Any(draft => draft.Markdown == firstDraft.Markdown) || !persisted.Any(draft => draft.Markdown == secondDraft.Markdown)) throw new IOException("Inactive and active drafts were not independently persisted.");
        var count = documents.Count;
        await OpenDocumentAsync(firstPath);
        if (active != first || documents.Count != count || (await CurrentDraftAsync()).Markdown != firstDraft.Markdown) throw new IOException("Opening an existing tab lost its unsaved edits.");
        await ActivateDocumentAsync(second);
        var smoke = (SmokeDocumentDialogs)dialogs;
        smoke.SavePath = firstPath;
        var blocked = false;
        try { await SaveAsync(true); } catch (IOException) { blocked = true; }
        if (!blocked || filePath is not null || File.ReadAllText(firstPath) != firstDraft.SavedMarkdown) throw new IOException("Save as overwrote a file open in another tab.");
        smoke.Answer = DialogResult.Cancel;
        if (await ConfirmCloseAllAsync() || documents.Count != count || active != second || !first.Dirty || !second.Dirty) throw new IOException("Cancel during application close lost a tab or its edits.");
        var folder = Path.Combine(directory, "workspace"); Directory.CreateDirectory(folder);
        var path = Path.Combine(folder, "Target.md");
        const string source = "# Target\r\n\r\nExact search fragment\r\n"; File.WriteAllText(path, source);
        File.WriteAllText(Path.Combine(folder, "Links.md"), "[Target](Target.md) #work\n");
        workspaceFolder = folder;
        await ShowWorkspaceAsync(false);
        if (await web.ExecuteScriptAsync("document.querySelector('#workspace-dialog').open && document.querySelectorAll('#workspace-results .workspace-result').length === 2") != "true") throw new IOException("Native folder files did not reach the navigation dialog.");
        await web.ExecuteScriptAsync("document.querySelector('#workspace-dialog').close()");
        await RunActionAsync("openWorkspace", JsonSerializer.SerializeToElement(new { path, offset = source.IndexOf("search", StringComparison.Ordinal), length = 6, version = WorkspaceFiles.SourceVersion(source) }));
        if (filePath != path || await web.ExecuteScriptAsync("document.querySelector('#source-editor').value.slice(document.querySelector('#source-editor').selectionStart, document.querySelector('#source-editor').selectionEnd)") != "\"search\"") throw new IOException("Native folder navigation did not select the exact fragment.");
        if (!ReadRecent().Contains(path) || !ReadRecent().Contains(firstPath)) throw new IOException("Recent paths were not persisted.");
        await RunActionAsync("openWorkspace", JsonSerializer.SerializeToElement(new { path, offset = 0, length = 1, version = WorkspaceFiles.SourceVersion(source + "stale") }));
        if (await web.ExecuteScriptAsync("document.querySelector('#notice').textContent") != JsonSerializer.Serialize(L.Text("The document changed after indexing. Refresh folder navigation to locate the fragment."), new JsonSerializerOptions { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping })) throw new IOException("Stale navigation results were not rejected.");
        if (!first.Dirty || !second.Dirty) throw new IOException("Workspace navigation changed another document's dirty state.");
        for (var index = 0; index < 12; index++) RememberRecent(Path.Combine(folder, $"Recent-{index}.md"));
        var recentPaths = ReadRecent();
        if (recentPaths.Length != 10 || recentPaths[0] != Path.Combine(folder, "Recent-11.md") || recentPaths[9] != Path.Combine(folder, "Recent-2.md") || JsonSerializer.Deserialize<string[]>(File.ReadAllBytes(recentFile))!.Length != 10) throw new IOException("Recent history did not retain exactly the newest ten paths.");
        await RequestAsync("recentFiles", recentPaths);
        await web.ExecuteScriptAsync("document.querySelector('[data-menu=file]').open=true; document.querySelector('#recent-files-trigger').click();");
        if (await web.ExecuteScriptAsync("document.querySelector('#recent-files-menu').matches(':popover-open') && document.querySelectorAll('#recent-files-menu button').length === 10 && !document.querySelector('#recent-dialog')") != "true") throw new IOException("Recent history did not render as a ten-file submenu.");
        await web.ExecuteScriptAsync("document.querySelector('[data-menu=file]').open=false");
        File.WriteAllText(recentFile, "[]");
        await RequestAsync("recentFiles", ReadRecent());
        await web.ExecuteScriptAsync("document.querySelector('[data-menu=file]').open=true; document.querySelector('#recent-files-trigger').click();");
        if (await web.ExecuteScriptAsync("document.querySelector('#recent-files-menu').matches(':popover-open') && document.querySelector('#recent-files-menu').childNodes.length === 0") != "true") throw new IOException("Empty recent history did not render an empty submenu.");
        await web.ExecuteScriptAsync("document.querySelector('[data-menu=file]').open=false");
        // Documents menu: one entry per tab with its unsaved marker, and Close all documents.
        RefreshDocuments(); var openCount = documents.Count; var dirtyCount = documents.Count(item => item.Dirty);
        if (await web.ExecuteScriptAsync($"document.querySelectorAll('#documents-list button').length === {openCount} && [...document.querySelectorAll('#documents-list .document-status')].filter(item => item.textContent).length === {dirtyCount}") != "true") throw new IOException("The Documents menu did not list every open document with its unsaved status.");
        smoke.Answer = DialogResult.Cancel;
        await RunActionAsync("closeAll");
        if (documents.Count != openCount || !first.Dirty || !second.Dirty) throw new IOException("Canceling Close all documents lost a tab or its edits.");
        smoke.Answer = DialogResult.No;
        await RunActionAsync("closeAll");
        if (documents.Count != 1 || filePath is not null || dirty || (await RequestAsync("state")).GetProperty("dirty").GetBoolean()) throw new IOException("Close all documents did not leave one clean blank document.");
        if (await web.ExecuteScriptAsync("document.querySelectorAll('#documents-list button').length === 1 && document.querySelectorAll('#documents-list .document-status:not(:empty)').length === 0") != "true") throw new IOException("The Documents menu did not refresh after Close all documents.");
    }
}
