"use client";
/**
 * The large code editor (CodeMirror 6, bundled locally: no CDN, works offline).
 *
 * Deliberately monochrome: in this UI colour only ever means blame. Syntax uses weight and style.
 * During a run it also shows line coverage in the gutter, by SHAPE:
 * solid = ran, half = a branch didn't, outline = never ran.
 */
import { javascript } from "@codemirror/lang-javascript";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView, gutter, GutterMarker } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import CodeMirror from "@uiw/react-codemirror";
import { useMemo } from "react";
import type { LineStatusState } from "@/lib/run-state";

const theme = EditorView.theme({
  "&": { backgroundColor: "#ffffff", color: "#18222d", fontSize: "14px", height: "100%" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "22px" },
  ".cm-gutters": { backgroundColor: "#ffffff", color: "#4d5a67", borderRight: "1px solid #d3dae0" },
  ".cm-activeLine": { backgroundColor: "#f4f6f8" },
  ".cm-activeLineGutter": { backgroundColor: "#f4f6f8", color: "#18222d" },
  ".cm-cursor": { borderLeftColor: "#18222d" },
  "&.cm-focused": { outline: "none" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "#d3dae0 !important" },

  ".cm-tt-cov-gutter .cm-gutterElement": { padding: "0 3px 0 5px", display: "flex", alignItems: "center" },
  ".cm-tt-cov": { display: "inline-block", width: "5px", height: "14px", borderRadius: "1px" },
  ".cm-tt-cov-covered": { background: "#4d5a67" },
  ".cm-tt-cov-partial": { background: "linear-gradient(to bottom, #4d5a67 50%, transparent 50%)", boxShadow: "inset 0 0 0 1px #4d5a67" },
  ".cm-tt-cov-missed": { boxShadow: "inset 0 0 0 1px #4d5a67" },
});

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.definitionKeyword, t.modifier], fontWeight: "600" },
  { tag: [t.comment, t.docComment, t.lineComment, t.blockComment], color: "#4d5a67", fontStyle: "italic" },
  { tag: [t.function(t.variableName), t.function(t.definition(t.variableName))], fontWeight: "500" },
  { tag: [t.string, t.number, t.bool, t.null], color: "#18222d" },
]);

const baseExtensions = [javascript({ jsx: true, typescript: true }), syntaxHighlighting(highlight), theme, EditorView.lineWrapping];

type CovKind = "covered" | "partial" | "missed";

class CoverageMarker extends GutterMarker {
  constructor(readonly kind: CovKind) {
    super();
  }
  override eq(other: GutterMarker) {
    return other instanceof CoverageMarker && other.kind === this.kind;
  }
  override toDOM() {
    const el = document.createElement("span");
    el.className = `cm-tt-cov cm-tt-cov-${this.kind}`;
    el.title = this.kind === "covered" ? "Ran" : this.kind === "partial" ? "Ran, but a branch never did" : "Never ran";
    return el;
  }
}
const COV_MARKERS: Record<CovKind, CoverageMarker> = {
  covered: new CoverageMarker("covered"),
  partial: new CoverageMarker("partial"),
  missed: new CoverageMarker("missed"),
};

export interface EditorAnnotations {
  lineStatus?: LineStatusState | undefined;
}

function coverageGutter(lineStatus: LineStatusState | undefined) {
  const status = new Map<number, CovKind>();
  lineStatus?.covered.forEach((l) => status.set(l, "covered"));
  lineStatus?.partial.forEach((l) => status.set(l, "partial"));
  lineStatus?.missed.forEach((l) => status.set(l, "missed"));
  if (status.size === 0) return [];
  return [
    gutter({
      class: "cm-tt-cov-gutter",
      lineMarker: (view, line) => {
        const kind = status.get(view.state.doc.lineAt(line.from).number);
        return kind ? COV_MARKERS[kind] : null;
      },
      initialSpacer: () => COV_MARKERS.covered,
    }),
  ];
}

export function CodeEditor({
  value,
  onChange,
  label,
  readOnly = false,
  annotations = {},
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  readOnly?: boolean;
  annotations?: EditorAnnotations;
}) {
  const { lineStatus } = annotations;

  // Recompute only when the line status really changes (compared by content, not identity).
  const key = JSON.stringify(lineStatus ?? null);
  const extensions = useMemo(
    () => [
      ...baseExtensions,
      // The accessible name must sit on CodeMirror's own text field, not on the wrapper.
      EditorView.contentAttributes.of({ "aria-label": label, "aria-multiline": "true", tabindex: "0" }),
      ...coverageGutter(lineStatus),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [label, key],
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
      basicSetup={{ foldGutter: false, highlightActiveLine: !readOnly, highlightActiveLineGutter: !readOnly, autocompletion: false }}
      editable={!readOnly}
      readOnly={readOnly}
    />
  );
}
