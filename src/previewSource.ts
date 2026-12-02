// Reading view decodes entities and Markdown escapes. Keep the corresponding
// source boundaries so a saved range still selects the same visible letters.
export function previewSource(source: string, doc: Document) {
    const escapes = /\\([!-/:-@[-`{-~])|&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]+);/gi;
    if (!source.match(escapes)) return { text: source, offsetAt: (offset: number) => offset };

    const decoder = doc.createElement("textarea");
    const offsets = new Uint32Array(source.length + 1);
    let text = "", consumed = 0;
    const appendLiteral = (end: number) => {
        for (let i = consumed; i < end; i++) offsets[i] = text.length + i - consumed;
        text += source.slice(consumed, end);
        consumed = end;
    };
    let match: RegExpExecArray | null;
    while ((match = escapes.exec(source))) {
        appendLiteral(match.index);
        decoder.innerHTML = match[0];
        const decoded = match[1] ?? decoder.value;
        if (decoded === match[0]) continue;
        offsets.fill(text.length, consumed, escapes.lastIndex);
        text += decoded;
        consumed = escapes.lastIndex;
    }
    appendLiteral(source.length);
    offsets[source.length] = text.length;
    return { text, offsetAt: (offset: number) => offsets[offset] };
}
