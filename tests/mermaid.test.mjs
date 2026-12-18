import test from 'node:test';
import assert from 'node:assert/strict';
import { mermaidSource } from '../src/MarkdownEditor/Editor/mermaid-source.js';

test('Mermaid preview recognizes standalone backtick/tilde fences without converting source', () => {
  assert.equal(mermaidSource('```mermaid\r\nflowchart LR\r\nA-->B\r\n```\r\n'), 'flowchart LR\nA-->B');
  assert.equal(mermaidSource('~~~mermaid\nsequenceDiagram\nA->>B: Hi\n~~~\n'), 'sequenceDiagram\nA->>B: Hi');
  assert.equal(mermaidSource('```{.mermaid}\ngraph LR\n```\n'), 'graph LR');
  for (const source of ['```text\n```mermaid\nA-->B\n```\n', '> ```mermaid\n> A-->B\n> ```\n', 'Text\n\n```mermaid\ngraph LR\n```\n', '```mermaidish\ngraph LR\n```\n']) assert.equal(mermaidSource(source), null);
});
