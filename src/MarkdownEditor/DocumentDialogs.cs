namespace MarkdownEditor;

internal interface IDocumentDialogs
{
    DialogResult ConfirmSave(IWin32Window owner);
    IReadOnlyList<string>? Open(IWin32Window owner);
    string? Save(IWin32Window owner, string? currentPath);
}

internal sealed class WindowsDocumentDialogs : IDocumentDialogs
{
    public DialogResult ConfirmSave(IWin32Window owner) => MessageBox.Show(owner, L.Text("Save changes before continuing?"), L.Text("Unsaved document"), MessageBoxButtons.YesNoCancel, MessageBoxIcon.Warning);
    public IReadOnlyList<string>? Open(IWin32Window owner)
    {
        using var dialog = new OpenFileDialog { Filter = "Markdown (*.md)|*.md", CheckFileExists = true, Multiselect = true, Title = L.Text("Open Markdown") };
        return dialog.ShowDialog(owner) == DialogResult.OK ? dialog.FileNames : null;
    }
    public string? Save(IWin32Window owner, string? currentPath)
    {
        using var dialog = new SaveFileDialog { Filter = "Markdown (*.md)|*.md", DefaultExt = "md", AddExtension = true, OverwritePrompt = true, FileName = currentPath is null ? L.Text("Document.md") : Path.GetFileName(currentPath), Title = L.Text("Save Markdown") };
        return dialog.ShowDialog(owner) == DialogResult.OK ? dialog.FileName : null;
    }
}

// Used only by the explicit --smoke-test mode; the normal application always uses system dialogs.
internal sealed class SmokeDocumentDialogs : IDocumentDialogs
{
    public ConflictDecision ConflictAnswer { get; set; } = ConflictDecision.Cancel;
    public DialogResult Answer { get; set; } = DialogResult.Cancel;
    public string? OpenPath { get; set; }
    public string? SavePath { get; set; }
    public int Prompts { get; private set; }
    public DialogResult ConfirmSave(IWin32Window owner) { Prompts++; return Answer; }
    public IReadOnlyList<string>? Open(IWin32Window owner) => OpenPath is null ? null : [OpenPath];
    public string? Save(IWin32Window owner, string? currentPath) => SavePath;
}
