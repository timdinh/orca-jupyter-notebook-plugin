import { assert, test } from 'orca/testing'
import {
  changeCellType,
  clearAllOutputs,
  createCell,
  deleteCell,
  getCellId,
  getNotebookLanguage,
  insertCell,
  joinSource,
  mergeNotebooks,
  moveCell,
  parseNotebook,
  serializeNotebook,
  splitSource,
  updateCellSource
} from './notebook'

test('joinSource and splitSource round-trip nbformat lines', () => {
  assert.deepEqual(splitSource(''), [])
  assert.deepEqual(splitSource('print(1)'), ['print(1)'])
  assert.deepEqual(splitSource('a = 1\nb = 2'), ['a = 1\n', 'b = 2'])
  assert.deepEqual(splitSource('a = 1\n'), ['a = 1\n'])
  assert.equal(joinSource(['a = 1\n', 'b = 2']), 'a = 1\nb = 2')
  assert.equal(joinSource('single string'), 'single string')
})

test('preserves minified Colab nbformat 4.0 formatting and metadata on round-trip', () => {
  const colabRaw = JSON.stringify({
    nbformat: 4,
    nbformat_minor: 0,
    metadata: {
      colab: { provenance: [], gpuType: 'T4' },
      kernelspec: { name: 'python3', display_name: 'Python 3' },
      accelerator: 'GPU'
    },
    cells: [
      {
        cell_type: 'code',
        execution_count: 4,
        metadata: {
          id: '42ppZ2xpOmdW',
          executionInfo: { status: 'ok', elapsed: 8 }
        },
        outputs: [
          {
            output_type: 'stream',
            name: 'stdout',
            text: ['Mounted at /content/drive\n']
          }
        ],
        source: ['import os\n', 'print(os.getcwd())']
      }
    ]
  })

  const doc = parseNotebook(colabRaw)
  assert.equal(doc.kind, 'ok')
  if (doc.kind !== 'ok') return

  assert.equal(doc.formatting.indent, 0)
  assert.equal(doc.formatting.trailingNewline, false)
  assert.equal(getCellId(doc.notebook.cells[0], 0), '42ppZ2xpOmdW')
  assert.equal(getNotebookLanguage(doc.notebook), 'python')

  const updated = {
    ...doc,
    notebook: updateCellSource(doc.notebook, 0, 'import os\nprint("hi")')
  }
  const out = serializeNotebook(updated)
  assert.equal(out.includes('\n  '), false)
  assert.equal(out.endsWith('\n'), false)

  const reparsed = parseNotebook(out)
  assert.equal(reparsed.kind, 'ok')
  if (reparsed.kind !== 'ok') return
  assert.equal(joinSource(reparsed.notebook.cells[0].source), 'import os\nprint("hi")')
  assert.deepEqual(reparsed.notebook.cells[0].metadata.executionInfo, { status: 'ok', elapsed: 8 })
})

test('preserves 2-space indent and trailing newline for standard notebooks', () => {
  const prettyRaw =
    JSON.stringify(
      {
        nbformat: 4,
        nbformat_minor: 5,
        metadata: { kernelspec: { name: 'python3', language: 'python', display_name: 'Python 3' } },
        cells: [
          {
            cell_type: 'markdown',
            id: 'c1',
            metadata: {},
            source: ['# Title']
          }
        ]
      },
      null,
      2
    ) + '\n'

  const doc = parseNotebook(prettyRaw)
  assert.equal(doc.kind, 'ok')
  if (doc.kind !== 'ok') return
  assert.equal(doc.formatting.indent, 2)
  assert.equal(doc.formatting.trailingNewline, true)
  assert.equal(serializeNotebook(doc), prettyRaw)
})

test('invalid JSON returns invalid doc and preserves exact rawText', () => {
  const broken = '{"nbformat": 4, "cells": ['
  const doc = parseNotebook(broken)
  assert.equal(doc.kind, 'invalid')
  if (doc.kind !== 'invalid') return
  assert.equal(serializeNotebook(doc), broken)
})

test('cell mutation helpers work immutably', () => {
  const doc = parseNotebook('')
  assert.equal(doc.kind, 'ok')
  if (doc.kind !== 'ok') return

  const c1 = createCell(doc.notebook, 'code', 'x = 1')
  const c2 = createCell(doc.notebook, 'markdown', '# Hi')
  let nb = insertCell(doc.notebook, 0, c1)
  nb = insertCell(nb, 1, c2)
  assert.equal(nb.cells.length, 2)

  nb = moveCell(nb, 1, 0)
  assert.equal(nb.cells[0].cell_type, 'markdown')
  assert.equal(nb.cells[1].cell_type, 'code')

  nb = changeCellType(nb, 0, 'code')
  assert.equal(nb.cells[0].cell_type, 'code')
  assert.deepEqual(nb.cells[0].outputs, [])

  nb = {
    ...nb,
    cells: nb.cells.map((c, idx) =>
      idx === 1 ? { ...c, execution_count: 9, outputs: [{ output_type: 'stream', name: 'stdout', text: ['ok\n'] }] } : c
    )
  }
  nb = clearAllOutputs(nb)
  assert.equal(nb.cells[1].execution_count, null)
  assert.deepEqual(nb.cells[1].outputs, [])

  nb = deleteCell(nb, 0)
  assert.equal(nb.cells.length, 1)
})

test('mergeNotebooks combines concurrent cell edits by stable ID', () => {
  const makeDoc = (cells: Array<Record<string, unknown>>) =>
    parseNotebook(
      JSON.stringify({
        nbformat: 4,
        nbformat_minor: 5,
        metadata: {},
        cells
      })
    )

  const base = makeDoc([
    { cell_type: 'code', id: 'a', execution_count: null, metadata: {}, outputs: [], source: ['x = 1'] },
    { cell_type: 'code', id: 'b', execution_count: null, metadata: {}, outputs: [], source: ['y = 2'] }
  ])
  // Outside agent updated cell a's output and added cell c
  const outside = makeDoc([
    {
      cell_type: 'code',
      id: 'a',
      execution_count: 1,
      metadata: {},
      outputs: [{ output_type: 'stream', name: 'stdout', text: ['1\n'] }],
      source: ['x = 1']
    },
    { cell_type: 'code', id: 'b', execution_count: null, metadata: {}, outputs: [], source: ['y = 2'] },
    { cell_type: 'markdown', id: 'c', metadata: {}, source: ['# Added outside'] }
  ])
  // User edited cell a's source, edited cell b, and added cell d after a
  const mine = makeDoc([
    { cell_type: 'code', id: 'a', execution_count: null, metadata: {}, outputs: [], source: ['x = 10'] },
    { cell_type: 'markdown', id: 'd', metadata: {}, source: ['Mine'] },
    { cell_type: 'code', id: 'b', execution_count: null, metadata: {}, outputs: [], source: ['y = 20'] }
  ])

  const merged = mergeNotebooks(base, outside, mine)
  assert.equal(merged.kind, 'ok')
  if (merged.kind !== 'ok') return

  const ids = merged.notebook.cells.map((c, idx) => getCellId(c, idx))
  assert.deepEqual(ids, ['a', 'd', 'b', 'c'])
  // Cell a kept mine's source AND outside's execution output
  assert.equal(joinSource(merged.notebook.cells[0].source), 'x = 10')
  assert.equal(merged.notebook.cells[0].execution_count, 1)
  assert.equal(merged.notebook.cells[0].outputs?.length, 1)
  assert.equal(joinSource(merged.notebook.cells[2].source), 'y = 20')
  assert.equal(joinSource(merged.notebook.cells[3].source), '# Added outside')
})
