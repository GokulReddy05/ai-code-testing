"use client";
/**
 * The large code editor (CodeMirror 6, bundled locally: no CDN, works offline).
 * Deliberately monochrome: in this UI colour only ever means blame,
 * so syntax is shown with weight and style, not hue.
 */
import { javascript } from "@codemirror/lang-javascript";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import CodeMirror from "@uiw/react-codemirror";
import { useMemo } from "react";

const theme = EditorView.theme({
  "&": { backgroundColor: "#ffffff", color: "#18222d", fontSize: "14px", height: "100%" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "22px" },
  ".cm-gutters": { backgroundColor: "#ffffff", color: "#4d5a67", borderRight: "1px solid #d3dae0" },
  ".cm-activeLine": { backgroundColor: "#f4f6f8" },
  ".cm-activeLineGutter": { backgroundColor: "#f4f6f8", color: "#18222d" },
  ".cm-cursor": { borderLeftColor: "#18222d" },
  "&.cm-focused": { outline: "none" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "#d3dae0 !important" },
});

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.definitionKeyword, t.modifier], fontWeight: "600" },
  { tag: [t.comment, t.docComment, t.lineComment, t.blockComment], color: "#4d5a67", fontStyle: "italic" },
  { tag: [t.function(t.variableName), t.function(t.definition(t.variableName))], fontWeight: "500" },
  { tag: [t.string, t.number, t.bool, t.null], color: "#18222d" },
]);

const baseExtensions = [javascript({ jsx: true, typescript: true }), syntaxHighlighting(highlight), theme, EditorView.lineWrapping];

export function CodeEditor({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  // The accessible name must sit on CodeMirror's own text field, not on the wrapper.
  const extensions = useMemo(
    () => [...baseExtensions, EditorView.contentAttributes.of({ "aria-label": label, "aria-multiline": "true", tabindex: "0" })],
    [label],
  );
  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      extensions={extensions}
      theme="none"
      height="100%"
      className="h-full"
      // Tab must move focus out of the editor, or keyboard users get trapped inside it.
      indentWithTab={false}
      basicSetup={{ foldGutter: false, highlightActiveLine: true, autocompletion: false }}
      editable
    />
  );
}
