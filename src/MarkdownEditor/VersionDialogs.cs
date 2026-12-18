namespace MarkdownEditor;

internal enum ConflictDecision { Cancel, SaveCopy, Reload }
internal static class VersionDialogs
{
    public static ConflictDecision Conflict(IWin32Window owner, string ours, string theirs)
    {
        using var form = new Form { Text = L.Text("The file changed on disk"), Width = 1050, Height = 700, StartPosition = FormStartPosition.CenterParent, MinimizeBox = false, MaximizeBox = false };
        var text = new Label { Text = L.Text("Compare the versions. Reloading will retain current edits as a separate recovery draft."), Dock = DockStyle.Top, Height = 44, Padding = new Padding(12) };
        var split = new SplitContainer { Size = new Size(1000, 600), Dock = DockStyle.Fill, SplitterDistance = 500 };
        AddPreview(split.Panel1, L.Text("Editor version"), ours); AddPreview(split.Panel2, L.Text("Disk version"), theirs);
        var buttons = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 55, FlowDirection = FlowDirection.RightToLeft, Padding = new Padding(8) };
        var result = ConflictDecision.Cancel;
        foreach (var (caption, decision) in new[] { (L.Text("Cancel"), ConflictDecision.Cancel), (L.Text("Save a copy…"), ConflictDecision.SaveCopy), (L.Text("Reload file"), ConflictDecision.Reload) })
        {
            var button = new Button { Text = caption, AutoSize = true, Height = 32 };
            button.Click += (_, _) => { result = decision; form.Close(); }; buttons.Controls.Add(button);
            if (decision == ConflictDecision.Cancel) form.CancelButton = button;
        }
        form.Controls.Add(split); form.Controls.Add(text); form.Controls.Add(buttons); form.ShowDialog(owner); return result;
    }
    private static void AddPreview(Control parent, string caption, string text)
    {
        var box = new TextBox { Text = text, Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Both, WordWrap = false, Dock = DockStyle.Fill, Font = new Font("Consolas", 10), AccessibleName = caption };
        parent.Controls.Add(box); parent.Controls.Add(new Label { Text = caption, Dock = DockStyle.Top, Height = 30, Padding = new Padding(8) });
    }
    public static RecoveryEntry? Recover(IWin32Window owner, IReadOnlyList<RecoveryEntry> entries, Action<RecoveryEntry> remove)
    {
        using var form = new Form { Text = L.Text("Recovery drafts"), Width = 900, Height = 620, StartPosition = FormStartPosition.CenterParent, MinimizeBox = false, MaximizeBox = false };
        var list = new ListBox { Dock = DockStyle.Top, Height = 130, AccessibleName = L.Text("Drafts") };
        var available = entries.ToList();
        void Populate() { list.Items.Clear(); foreach (var entry in available) list.Items.Add($"{entry.Draft.UpdatedUtc.ToLocalTime():g} — {entry.Draft.Path ?? L.Text("Untitled")}"); if (list.Items.Count > 0) list.SelectedIndex = 0; }
        var preview = new TextBox { Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Both, WordWrap = false, Dock = DockStyle.Fill, Font = new Font("Consolas", 10), AccessibleName = L.Text("Draft contents") };
        list.SelectedIndexChanged += (_, _) => preview.Text = list.SelectedIndex < 0 ? "" : available[list.SelectedIndex].Draft.Markdown;
        var buttons = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 55, FlowDirection = FlowDirection.RightToLeft, Padding = new Padding(8) };
        RecoveryEntry? selected = null;
        var defer = new Button { Text = L.Text("Later"), AutoSize = true }; defer.Click += (_, _) => form.Close(); form.CancelButton = defer;
        var restore = new Button { Text = L.Text("Restore"), AutoSize = true }; restore.Click += (_, _) => { if (list.SelectedIndex >= 0) { selected = available[list.SelectedIndex]; form.Close(); } }; form.AcceptButton = restore;
        var delete = new Button { Text = L.Text("Delete draft"), AutoSize = true }; delete.Click += (_, _) => {
            if (list.SelectedIndex < 0 || MessageBox.Show(form, L.Text("Permanently delete this draft?"), L.Text("Delete recovery draft"), MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
            var entry = available[list.SelectedIndex]; remove(entry); available.Remove(entry); Populate();
        };
        buttons.Controls.AddRange([defer, restore, delete]); form.Controls.Add(preview); form.Controls.Add(list); form.Controls.Add(buttons); Populate(); form.ShowDialog(owner); return selected;
    }
    public static string? FileName(IWin32Window owner, string current)
    {
        using var form = new Form { Text = L.Text("New attachment name"), Width = 500, Height = 210, StartPosition = FormStartPosition.CenterParent, FormBorderStyle = FormBorderStyle.FixedDialog, MinimizeBox = false, MaximizeBox = false };
        var input = new TextBox { Text = current, Dock = DockStyle.Top, AccessibleName = L.Text("New file name") };
        var note = new Label { Text = L.Text("Links in the current document will be updated. The old file will remain for Undo and other documents."), Dock = DockStyle.Top, Height = 62, Padding = new Padding(8) };
        var buttons = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 40, FlowDirection = FlowDirection.RightToLeft };
        var ok = new Button { Text = L.Text("Create a copy with a new name"), DialogResult = DialogResult.OK, AutoSize = true }; form.AcceptButton = ok;
        var cancel = new Button { Text = L.Text("Cancel"), DialogResult = DialogResult.Cancel, AutoSize = true }; form.CancelButton = cancel;
        buttons.Controls.AddRange([cancel, ok]); form.Controls.Add(input); form.Controls.Add(note); form.Controls.Add(buttons);
        return form.ShowDialog(owner) == DialogResult.OK ? input.Text : null;
    }
}
