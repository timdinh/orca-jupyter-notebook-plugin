import {
  mergeNotebooks,
  parseNotebook,
  serializeNotebook,
  type NotebookDoc
} from './notebook'

/** The only module that talks to Orca's document API: decodes, encodes, and merges notebooks by cell ID. */
export function startNotebookSession() {
  const document = orca.document
  if (!document) {
    throw new Error('This module runs inside an Orca custom editor.')
  }
  return document.session<NotebookDoc>({
    decode: (content) => {
      if (content.kind !== 'text') {
        return {
          kind: 'invalid',
          rawText: '',
          error: 'Expected text content for .ipynb notebook.'
        }
      }
      return parseNotebook(content.text)
    },
    encode: (doc) => ({
      kind: 'text',
      text: serializeNotebook(doc)
    }),
    merge: mergeNotebooks
  })
}
