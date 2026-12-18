# Markdown Editor for Windows

A visual editor for local Markdown (`.md`) files. The application combines a Windows Forms shell with an embedded HTML/CSS/JavaScript editor hosted in WebView2. Version 2 focuses on reliable editing, draft recovery, and protection against losing changes.

[Українська версія](README-UA.md)

## Version 2.9

The current **2.9.3** build corrects cursor placement in table cells and includes **File > Export to DOCX**, added in 2.9.2 at the user's request. It exports editable headings, text, lists, tables, links, and embedded local images/Mermaid without requiring Word. See [DOCX export scope and limits](docs/Docx-export.md).

Version **2.9.0** adds offline spelling for Ukrainian and English (US), enabled together by default. Red underlines mark suspected errors in editable prose and table cells. Right-click for suggestions, Ignore once, Ignore in this document, or adding a word to a personal/project dictionary. **Edit > Spelling and terminology…** selects Ukrainian, English, both or Off and configures dictionaries and preferred terms. Project settings apply to files in the same immediate folder. Code, diagrams, URLs, file paths, protected Markdown and source mode are skipped. Corrections are explicit and undoable; grammar checking is outside this release.

**Insert > Templates and snippets…** provides meeting, incident, decision and action-item templates, editable personal templates, snippet insertion and new unsaved documents. **File > Local snapshots…** captures exact source/profile, previews prior versions, and restores into the current document after backing up its current text. **Edit > Document checklist…** offers structural hints and manual review checks without rewriting text.

Spelling settings/templates and snapshots stay in the local application profile. Snapshots retain up to 20 per document and 80 MiB total; they do not overwrite disk files until you Save. Spelling scans up to 6000 words / 300,000 text characters and displays partial-check status when bounded. The bundled engine and unmodified dictionaries include their license notices; see [2.9 scope and dependencies](docs/Version-2.9.md).

The [complete manual test plan](docs/Manual-test-plan-2.9.md) contains **151 cases**, environment coverage and expected results for all application features. Use the [results template](docs/Manual-test-results-template.md) and copies of the [manual fixtures](tests/manual/2.9/01-Core.md). Manual execution remains separate from automated checks.

## Earlier 2.8 features

Patch **2.8.6** reuses an untouched unnamed blank tab when opening a file. Tab buttons now switch or close the document you click; closing an inactive tab keeps the current document selected. Existing files, edited drafts and drafts with undo history remain open.

Release **2.8.5** automatically displays standalone Mermaid fences as **read-only diagrams**, using a bundled offline Mermaid renderer. The original Markdown stays protected and unchanged. Light/dark previews follow the editor theme; HTML, PDF and printing include self-contained diagram images on a light background. Invalid or oversized diagrams retain a source fallback. Mermaid source can still be changed through the existing reviewed source-editing workflow.

Rendering covers top-level backtick/tilde `mermaid` fences and `{.mermaid}` fences. Mermaid inside a protected list, quote or callout remains source-only. No external icon/image packs are loaded. Previews are bounded to 40 diagrams per document, 50,000 characters and 300 edges per diagram; exports have a rendering time budget and fall back to source when necessary.

Patch **2.8.1** replaces the Recent files dialog with a conventional File-menu submenu. It lists up to **10** recent files with full-path tooltips and stays empty when there is no history. Open it by hovering or using the right arrow; Escape/Left returns to the File menu.

Version **2.8.0** adds document tabs within the existing menu row. New and Open keep other documents open. Each tab retains its visual/source edits, undo/redo, selection, scroll position, profile, disk-conflict baseline, and recovery draft. **Ctrl+Tab / Ctrl+Shift+Tab** switch documents; **Ctrl+W** closes the current tab with Save/Discard/Cancel. Closing the application checks every tab. Opening an already open path selects that tab; Save as cannot overwrite a file open in another tab. Up to 20 tabs are supported.

Use **File > Recent files** for the last 10 opened/saved paths, or **File > Folder navigation** to choose a local folder. Search shows paths, line numbers, and snippets; selecting a result opens the file and selects the exact text in source mode. Links, backlinks, and inline hashtag locations share this dialog. Standard Markdown links and references are indexed; wikilinks are indexed only for files explicitly using the Obsidian profile. Code and raw HTML blocks are excluded from link/tag indexing. Unresolved, external, ambiguous, and unsupported fragment targets are shown without following them.

Folder navigation includes a snapshot of open edits. Refresh after edits or external changes; stale results open the current file and request a refresh instead of selecting an incorrect offset. Indexing is bounded to 500 disk files, 32 MiB, and 4000 folders, with visible skipped/limited status. It skips reparse points and build/dependency folders. Tags currently mean inline hashtags; YAML tag metadata, embeds/transclusion, block references, and non-ATX heading anchors are outside this release.

## Earlier 2.7 features

Version **2.7.2** fixes table editing. **Enter** creates a paragraph in the current cell; **Shift+Enter** inserts a line break. **Tab/Shift+Tab** move between cells; **Ctrl+Enter/Ctrl+Shift+Enter** move to the next/previous row in the same column. Cell paragraphs save as safe `<br><br>` separators and remain editable after reopening. Row/column deletion applies to every selected cell, including drag, Shift-click, and native text selections; context menus retain the selection, and deleting all rows or columns removes the table in one undoable action.

Version **2.7.1** reduces the interface to a 30-pixel menu and 40-pixel formatting toolbar. Table tools open as a contextual dropdown; secondary commands move into **More…** at narrow widths. The 24-pixel status bar contains save state, word count, encoding, and a clickable profile indicator. Full-width editing fills the available vertical space.

Document profiles cover GitHub Flavored Markdown, CommonMark, GitLab, PHP Markdown Extra, kramdown/Jekyll, Python-Markdown/MkDocs, and Obsidian. Click the profile indicator (for example, **GFM ▾**) in the status bar to inspect compatibility or change the profile. The dialog shows detected syntax, line numbers, profile restrictions, and protected source. MkDocs extension choices are configurable.

Profiles are remembered per file on this computer, carried through Save as, and included in recovery drafts. Selection is explicit and never converts the Markdown. Extended syntax—including footnotes, front matter, definition lists, attributes, callouts, math, and Mermaid—is preserved as protected source. It can be edited in source mode with a review before saving changes. HTML/PDF/print explain their fallback before export. Standalone Mermaid diagrams render through the bundled renderer; mathematics and other unsupported extensions retain their literal-source fallback. Full target-application previews remain outside this release.

The outline and document retain separate columns in both page and full-width layouts. Page layout centers the document within its own column.

The UI supports Ukrainian and English. Ukrainian or Russian Windows display languages select Ukrainian; other Windows display languages select English. Regional formats, keyboard layouts, and document language do not change this selection.

Markdown compatibility improvements preserve reference links/images, unchanged source fragments, and document boundaries. Protected source changes receive a difference review before saving. Raw HTML remains protected except for attribute-free `<br>` tags inside editable table cells; unknown syntax and tab-indented lists/quotes also remain protected. This release verifies source preservation against the official CommonMark/GFM example corpora; it does not claim complete renderer conformance.

To update translations, edit `src/Shared/strings.tsv` and run `npm.cmd run locales`. The native shell and embedded editor share this catalog.

## Download and run

Build the compact single-executable application with `./build.ps1`, then launch `artifacts\win-x64-framework48-single\MarkdownEditor.exe`. It targets **.NET Framework 4.8**, included in Windows 10 version 1903 and later, and uses the **Microsoft Edge WebView2 Evergreen Runtime**. Editing works offline.

- [.NET Framework 4.8](https://dotnet.microsoft.com/download/dotnet-framework/net48) (install only on Windows versions that do not include it)
- [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)

The EXE contains the application and its dependencies in a compressed bundle; on first launch it extracts the app files to `%LocalAppData%\MarkdownEditor\Packages`. No separate .NET Runtime installation is needed on Windows 10 version 1903 and later. If WebView2 is missing, install its Evergreen Runtime.

## Features

- Open, edit, and save local Markdown files, with prompts before discarding unsaved changes.
- Format text and paragraphs; create nested ordered and unordered lists, checklists, code blocks, quotes, links, and images.
- Edit tables with the toolbar or context menu: add and remove rows and columns, move and select cells, and navigate with the keyboard.
- Undo and redo while preserving the cursor; search and replace; edit Markdown source; view a document outline.
- Recover drafts after a crash and handle files changed by another application.
- Print or export to PDF and standalone HTML.
- Keep unsupported Markdown blocks intact while editing the rest of a document.

The editor has a 5 MiB document size limit. External images are downloaded only when the user invokes the dedicated command.

## Build and test

Requirements: Windows x64, .NET 10 SDK, .NET Framework 4.8 targeting references (restored from NuGet), WebView2 Runtime, and Node.js 24 or later for browser tests and updating the vendored Markdown lexer.

```powershell
dotnet run --project src/MarkdownEditor/MarkdownEditor.csproj
./build.ps1

npm.cmd ci --ignore-scripts
npm.cmd run vendor
npm.cmd run test:unit
npm.cmd test
dotnet run --project tests/FileTests/FileTests.csproj
```

Browser tests use Microsoft Edge in headless mode. To smoke-test the real WinForms/WebView2 application from an isolated deployment folder:

```powershell
./scripts/test-deployment.ps1
```

## Project structure

- `src/MarkdownEditor/` — Windows application and embedded editor.
- `tests/` — browser, file, and regression tests.
- `scripts/` — build and integration-test helpers.

The editor uses [Marked](https://marked.js.org/) to parse Markdown; it does not embed a separate WYSIWYG editor. WebView2 is provided by Microsoft. See the [WebView2 local content documentation](https://learn.microsoft.com/microsoft-edge/webview2/concepts/working-with-local-content).

## Contributions and access

This repository is public for viewing and cloning. Write access is limited to the owner and collaborators explicitly invited by the owner. Public users may suggest changes through pull requests, but that does not grant permission to write to the repository or merge changes.
