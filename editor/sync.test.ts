import { afterEach, assert, mockEditorHost, test, type MockEditorHost } from 'orca/testing'
import { insertCell, createCell, joinSource, updateCellSource } from './notebook'
import { startNotebookSession } from './sync'

let host: MockEditorHost | undefined

afterEach(() => {
  host?.dispose()
  host = undefined
})

test('loads, edits, and flushes notebook document changes', async () => {
  const initial = JSON.stringify(
    {
      nbformat: 4,
      nbformat_minor: 5,
      metadata: {},
      cells: [{ cell_type: 'code', id: 'c1', execution_count: null, metadata: {}, outputs: [], source: ['a = 1'] }]
    },
    null,
    2
  )
  host = mockEditorHost({ text: initial })
  const session = await startNotebookSession()

  assert.equal(session.value.kind, 'ok')
  if (session.value.kind !== 'ok') return

  const nextNb = updateCellSource(session.value.notebook, 0, 'a = 42')
  session.change({ ...session.value, notebook: nextNb })
  await session.flush()

  const saved = JSON.parse(host.text ?? '{}') as { cells: Array<{ source: string[] }> }
  assert.deepEqual(saved.cells[0].source, ['a = 42'])
  session.dispose()
})

test('merges an outside write that lands while an edit waits', async () => {
  const baseText = JSON.stringify({
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {},
    cells: [
      { cell_type: 'code', id: 'c1', execution_count: null, metadata: {}, outputs: [], source: ['x = 1'] }
    ]
  })
  host = mockEditorHost({ text: baseText })
  const session = await startNotebookSession()
  assert.equal(session.value.kind, 'ok')
  if (session.value.kind !== 'ok') return

  // User adds a new cell locally
  const added = createCell(session.value.notebook, 'markdown', '# Local Note')
  session.change({
    ...session.value,
    notebook: insertCell(session.value.notebook, 1, added)
  })

  // Meanwhile an agent updates c1's output & execution_count on disk
  const outsideText = JSON.stringify({
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {},
    cells: [
      {
        cell_type: 'code',
        id: 'c1',
        execution_count: 7,
        metadata: {},
        outputs: [{ output_type: 'stream', name: 'stdout', text: ['1\n'] }],
        source: ['x = 1']
      }
    ]
  })
  host.conflictNext(outsideText)
  await host.flush()

  assert.equal(session.value.kind, 'ok')
  if (session.value.kind === 'ok') {
    assert.equal(session.value.notebook.cells.length, 2)
    assert.equal(session.value.notebook.cells[0].execution_count, 7)
    assert.equal(joinSource(session.value.notebook.cells[1].source), '# Local Note')
  }

  const persisted = JSON.parse(host.text ?? '{}') as {
    cells: Array<{ execution_count?: number; source: string[] }>
  }
  assert.equal(persisted.cells.length, 2)
  assert.equal(persisted.cells[0].execution_count, 7)
  assert.deepEqual(persisted.cells[1].source, ['# Local Note'])
  session.dispose()
})

test('preserves invalid JSON untouched across session load and replace', async () => {
  const broken = '{"nbformat": 4, "cells": [broken'
  host = mockEditorHost({ text: broken })
  const session = await startNotebookSession()

  assert.equal(session.value.kind, 'invalid')
  await session.flush()
  assert.equal(host.text, broken)

  const fixed = JSON.stringify({
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {},
    cells: []
  })
  const replaced = new Promise<void>((resolve) => {
    session.onReplace(() => resolve())
  })
  host.replace(fixed)
  await replaced
  assert.equal(session.value.kind, 'ok')
  session.dispose()
})
