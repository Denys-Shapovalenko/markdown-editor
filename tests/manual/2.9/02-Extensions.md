---
title: Protected extension fixture
tags: [manual, acceptance]
---

# Extension preservation

Editable text next to protected Markdown.

Term
: Definition text

Footnote reference[^note].

[^note]: Footnote content.

Paragraph with attributes.
{: #manual .sample }

> [!NOTE]
> A protected Obsidian callout.

!!! note
    A MkDocs admonition.

$$
a^2 + b^2 = c^2
$$

[[05-Target#Target section|Obsidian target]]

<custom-element data-test="manual">Protected raw HTML</custom-element>

```mermaid
flowchart LR
    A[Open document] --> B[Read diagram]
    B --> C[Preserve Markdown]
```

```mermaid
sequenceDiagram
    User->>Editor: Open file
    Editor-->>User: Show read-only diagram
```

```mermaid
this is deliberately invalid
```
