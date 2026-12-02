import { EditorView, ViewPlugin, ViewUpdate } from "@codemirror/view";
import { editorInfoField, MarkdownView, Platform } from "obsidian";
import type { EditorWithCM } from "./highlightPlugin";

export type CommentInput = "type" | "dictate";

export function dragComment(openComment: (note: MarkdownView, input: CommentInput) => void) {
    return ViewPlugin.fromClass(class {
        private gesture: AbortController | null = null;
        private suppressClick = false;

        constructor(readonly view: EditorView) {
            view.contentDOM.addEventListener("pointerdown", this.start, true);
            view.contentDOM.addEventListener("click", this.afterDrag, true);
            view.contentDOM.addEventListener("contextmenu", this.afterDrag, true);
        }

        private afterDrag = (event: MouseEvent) => {
            if (this.suppressClick && (event.detail > 0 || event.type === "contextmenu" && event.ctrlKey)) {
                event.preventDefault();
                event.stopImmediatePropagation();
            }
        };

        private start = (down: PointerEvent) => {
            this.suppressClick = false;
            if (down.pointerType !== "mouse" || down.button !== 0 || down.metaKey || down.altKey ||
                down.ctrlKey === down.shiftKey) return;
            const dictate = down.shiftKey;
            if (dictate && !(Platform.isMacOS && Platform.isDesktopApp)) return;
            const view = this.view;
            const note = view.state.field(editorInfoField, false);
            if (!(note instanceof MarkdownView) || !note.file ||
                (note.editor as EditorWithCM).cm !== view) return;
            const element = down.target as HTMLElement;
            if (element.closest(".cm-content") !== view.contentDOM ||
                element.closest("input, textarea, button, [contenteditable=false]")) return;
            const anchor = view.posAtCoords({ x: down.clientX, y: down.clientY });
            const win = view.dom.ownerDocument.defaultView;
            if (anchor === null || !win) return;

            this.cancel();
            const controller = new AbortController();
            this.gesture = controller;
            const options = { capture: true, signal: controller.signal };
            const file = note.file;
            const previousAnchor = view.state.selection.main.anchor;
            let dragged = false;
            let menu: MouseEvent | undefined;
            down.preventDefault(); // Avoid native text dragging and multiple cursors.
            view.focus();

            const selectTo = (event: PointerEvent) => {
                if (!dragged && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < 3) return;
                dragged = true;
                const head = view.posAtCoords({ x: event.clientX, y: event.clientY }, false);
                view.dispatch({ selection: { anchor, head }, scrollIntoView: true, userEvent: "select.pointer" });
            };
            win.addEventListener("pointermove", event => {
                if (event.pointerId !== down.pointerId) return;
                if (event.buttons & 1) selectTo(event);
                else this.cancel();
            }, options);
            // macOS can send contextmenu on press, before we know whether this is a drag.
            win.addEventListener("contextmenu", event => {
                if (!view.contentDOM.contains(event.target as Node)) return;
                menu = event;
                event.preventDefault();
                event.stopImmediatePropagation();
            }, options);
            win.addEventListener("pointerup", event => {
                if (event.pointerId !== down.pointerId) return;
                this.cancel();
                if (note.file !== file) return;
                selectTo(event);
                if (dragged) {
                    this.suppressClick = true;
                    if (note.editor.getSelection().trim()) openComment(note, dictate ? "dictate" : "type");
                } else if (dictate) {
                    view.dispatch({ selection: { anchor: previousAnchor, head: anchor }, userEvent: "select.pointer" });
                } else if (menu) {
                    // Let Obsidian show its usual menu for a stationary Control-click.
                    element.dispatchEvent(new MouseEvent("contextmenu", menu));
                }
            }, options);
            win.addEventListener("pointercancel", this.cancel, options);
            win.addEventListener("blur", this.cancel, { signal: controller.signal });
        };

        private cancel = () => {
            this.gesture?.abort();
            this.gesture = null;
        };

        update(update: ViewUpdate) {
            if (update.docChanged) this.cancel();
        }

        destroy() {
            this.cancel();
            this.view.contentDOM.removeEventListener("pointerdown", this.start, true);
            this.view.contentDOM.removeEventListener("click", this.afterDrag, true);
            this.view.contentDOM.removeEventListener("contextmenu", this.afterDrag, true);
        }
    });
}
