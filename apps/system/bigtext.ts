import { EditorState, Compartment, Transaction } from '@codemirror/state'
import { EditorView, drawSelection, keymap } from '@codemirror/view'
import { history, historyKeymap, standardKeymap } from '@codemirror/commands'
import { search, searchKeymap } from '@codemirror/search'
// The lines around the visible ones are all the browser has to lay out. A textarea lays out everything on every
// key: 30 ms with 1 MB on a fast computer, 120 ms on a slow one.
const phrases = {
  Find: 'Suchen',
  Replace: 'Ersetzen durch',
  next: 'weiter',
  previous: 'zurück',
  all: 'alle',
  'match case': 'Groß-/Kleinschreibung',
  regexp: 'Regulärer Ausdruck',
  'by word': 'Ganze Wörter',
  replace: 'ersetzen',
  'replace all': 'alle ersetzen',
  close: 'schließen',
  'current match': 'aktueller Treffer',
  'on line': 'in Zeile',
  'replaced $ matches': '$ Treffer ersetzt',
  'replaced match on line $': 'Treffer in Zeile $ ersetzt',
  'Go to line': 'Gehe zu Zeile',
  go: 'los',
}
export function bigText(parent: HTMLElement, wrapped: boolean, changed: () => void) {
  const wrapping = new Compartment()
  const lines = (on: boolean) => (on ? EditorView.lineWrapping : [])
  const extensions = [
    history(),
    drawSelection(),
    search({ top: true }),
    keymap.of([...searchKeymap, ...historyKeymap, ...standardKeymap]),
    EditorState.phrases.of(phrases),
    EditorView.contentAttributes.of({ 'aria-label': 'Dokument', spellcheck: 'false' }),
    EditorView.updateListener.of((u) => {
      if (u.docChanged && u.transactions.some((t) => t.annotation(Transaction.userEvent))) changed()
    }),
    wrapping.of(lines(wrapped)),
  ]
  const view = new EditorView({ parent, state: EditorState.create({ extensions }) })
  return {
    load: (doc: string) => view.setState(EditorState.create({ doc, extensions })),
    text: () => view.state.doc.toString(),
    size: () => ({ lines: view.state.doc.lines, chars: view.state.doc.length }),
    wrap: (on: boolean) => view.dispatch({ effects: wrapping.reconfigure(lines(on)) }),
    focus: () => view.focus(),
    end: () => view.destroy(),
  }
}
export type BigText = ReturnType<typeof bigText>
