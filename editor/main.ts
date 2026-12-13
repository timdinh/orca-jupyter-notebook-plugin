import { stripAnsi } from './ansi'
import { highlightCode } from './highlight'
import { renderMarkdownToHtml } from './markdown'
import {
  changeCellType,
  clearAllOutputs,
  clearCellOutputs,
  createCell,
  deleteCell,
  getCellId,
  getNotebookLanguage,
  insertCell,
  joinSource,
  moveCell,
  type CellType,
  type NotebookCell,
  type NotebookDoc,
  type NotebookFile,
  updateCellSource
} from './notebook'
import { renderOutputElement } from './outputs'
import { startNotebookSession } from './sync'

const root = document.getElementById('app')
if (!root) {
  throw new Error('Missing #app mount point')
}

const session = await startNotebookSession()

let currentDoc: NotebookDoc = session.value
let editingCellId: string | null = null
let searchQuery = ''
let collapseAllOutputs = false

const undoStack: NotebookFile[] = []
const redoStack: NotebookFile[] = []
const MAX_HISTORY = 50

function applyTypography(typo: {
  cssFontFamily?: string
  fontSize?: number
  lineHeight?: number
}) {
  const style = document.documentElement.style
  if (typo.cssFontFamily) {
    style.setProperty('--nb-code-font', typo.cssFontFamily)
  }
  if (typeof typo.fontSize === 'number' && typo.fontSize > 0) {
    style.setProperty('--nb-code-size', `${typo.fontSize}px`)
  }
  if (typeof typo.lineHeight === 'number' && typo.lineHeight > 0) {
    style.setProperty('--nb-code-line-height', String(typo.lineHeight))
  }
}

if (orca.host.has('editor.readTypography')) {
  orca.host
    .call('editor.readTypography')
    .then(applyTypography)
    .catch(() => {
      // Ignore if host declines or isn't ready
    })
}
orca.on('editor.typography.changed', applyTypography)
orca.on('theme', () => {
  // CSS variables & html.light/dark already updated by Orca
})

// Open external links only on genuine click via Orca shell
root.addEventListener('click', (event) => {
  const target = event.target as HTMLElement | null
  const link = target?.closest('a[data-external-href]') as HTMLAnchorElement | null
  if (!link) return
  event.preventDefault()
  const href = link.getAttribute('data-external-href')
  if (href && orca.shell) {
    void orca.shell.openExternal(href)
  }
})

// Structural undo/redo when focus is not inside a text input/textarea
window.addEventListener('keydown', (event) => {
  const active = document.activeElement
  if (active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT')) {
    return
  }
  if (!(event.metaKey || event.ctrlKey)) return
  const key = event.key.toLowerCase()
  if (key === 'z' && !event.shiftKey) {
    if (undoStack.length > 0 && currentDoc.kind === 'ok' && !session.readOnly) {
      event.preventDefault()
      const prev = undoStack.pop()!
      redoStack.push(currentDoc.notebook)
      currentDoc = { ...currentDoc, notebook: prev }
      session.change(currentDoc)
      render()
    }
  } else if ((key === 'z' && event.shiftKey) || key === 'y') {
    if (redoStack.length > 0 && currentDoc.kind === 'ok' && !session.readOnly) {
      event.preventDefault()
      const next = redoStack.pop()!
      undoStack.push(currentDoc.notebook)
      currentDoc = { ...currentDoc, notebook: next }
      session.change(currentDoc)
      render()
    }
  }
})

function commitNotebook(nextNotebook: NotebookFile, options?: { recordHistory?: boolean; rerender?: boolean }) {
  if (session.readOnly || currentDoc.kind !== 'ok') return
  if (options?.recordHistory !== false) {
    undoStack.push(currentDoc.notebook)
    if (undoStack.length > MAX_HISTORY) undoStack.shift()
    redoStack.length = 0
  }
  currentDoc = { ...currentDoc, notebook: nextNotebook }
  session.change(currentDoc)
  if (options?.rerender !== false) {
    render()
  }
}

function autoSizeTextarea(textarea: HTMLTextAreaElement) {
  textarea.style.height = 'auto'
  textarea.style.height = `${Math.max(54, textarea.scrollHeight)}px`
}

function cellMatchesFilter(cell: NotebookCell, query: string): boolean {
  if (!query) return true
  const q = query.toLowerCase()
  if (joinSource(cell.source).toLowerCase().includes(q)) {
    return true
  }
  if (Array.isArray(cell.outputs)) {
    for (const out of cell.outputs) {
      if (out.output_type === 'stream' && 'text' in out) {
        const text = stripAnsi(joinSource(out.text as string | string[]))
        if (text.toLowerCase().includes(q)) return true
      } else if (out.output_type === 'error') {
        const msg = `${String(out.ename ?? '')} ${String(out.evalue ?? '')}`
        if (msg.toLowerCase().includes(q)) return true
      } else if ('data' in out && out.data && typeof out.data === 'object') {
        const plain = (out.data as Record<string, unknown>)['text/plain']
        if (typeof plain === 'string' && plain.toLowerCase().includes(q)) return true
        if (Array.isArray(plain) && plain.join('').toLowerCase().includes(q)) return true
      }
    }
  }
  return false
}

function createButton(
  label: string,
  onClick: () => void,
  options?: { className?: string; title?: string; disabled?: boolean }
): HTMLButtonElement {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = `nb-btn ${options?.className ?? ''}`.trim()
  btn.textContent = label
  if (options?.title) btn.title = options.title
  if (options?.disabled) btn.disabled = true
  btn.addEventListener('click', (e) => {
    e.stopPropagation()
    onClick()
  })
  return btn
}

function renderInsertRow(notebook: NotebookFile, insertIndex: number, alwaysVisible = false): HTMLElement {
  const row = document.createElement('div')
  row.className = `nb-insert-row ${alwaysVisible ? 'is-visible' : ''}`.trim()

  const lineL = document.createElement('div')
  lineL.className = 'nb-insert-line'
  const lineR = document.createElement('div')
  lineR.className = 'nb-insert-line'

  row.appendChild(lineL)
  if (!session.readOnly) {
    row.appendChild(
      createButton(
        '+ Code',
        () => {
          const cell = createCell(notebook, 'code')
          editingCellId = getCellId(cell, insertIndex)
          commitNotebook(insertCell(notebook, insertIndex, cell))
        },
        { className: 'nb-btn-xs' }
      )
    )
    row.appendChild(
      createButton(
        '+ Markdown',
        () => {
          const cell = createCell(notebook, 'markdown')
          editingCellId = getCellId(cell, insertIndex)
          commitNotebook(insertCell(notebook, insertIndex, cell))
        },
        { className: 'nb-btn-xs' }
      )
    )
  }
  row.appendChild(lineR)
  return row
}

function renderCell(notebook: NotebookFile, cell: NotebookCell, index: number, lang: string): HTMLElement {
  const cellId = getCellId(cell, index)
  const isEditing = !session.readOnly && editingCellId === cellId
  const sourceText = joinSource(cell.source)

  const card = document.createElement('article')
  card.className = `nb-cell ${isEditing ? 'is-editing' : ''}`.trim()
  card.dataset.cellId = cellId

  // Left gutter
  const gutter = document.createElement('div')
  gutter.className = 'nb-gutter'
  const execCount = document.createElement('span')
  execCount.className = 'nb-exec-count'
  if (cell.cell_type === 'code') {
    execCount.textContent =
      typeof cell.execution_count === 'number' ? `[${cell.execution_count}]` : '[ ]'
  } else if (cell.cell_type === 'markdown') {
    execCount.textContent = 'MD'
  } else {
    execCount.textContent = 'RAW'
  }
  const typePill = document.createElement('span')
  typePill.className = 'nb-cell-type-pill'
  typePill.textContent = String(cell.cell_type)
  gutter.append(execCount, typePill)

  // Right column
  const main = document.createElement('div')
  main.className = 'nb-cell-main'

  // Header & actions
  const header = document.createElement('div')
  header.className = 'nb-cell-header'

  const meta = document.createElement('div')
  meta.className = 'nb-cell-meta'
  meta.textContent = `#${index + 1}`
  if (cell.cell_type === 'code') {
    const outCount = Array.isArray(cell.outputs) ? cell.outputs.length : 0
    if (outCount > 0) {
      meta.textContent += ` · ${outCount} output${outCount === 1 ? '' : 's'}`
    }
  }

  const actions = document.createElement('div')
  actions.className = 'nb-cell-actions'

  if (!session.readOnly) {
    if (isEditing) {
      actions.appendChild(
        createButton(
          'Done',
          () => {
            editingCellId = null
            render()
          },
          { className: 'nb-btn-xs nb-btn-primary' }
        )
      )
    } else {
      actions.appendChild(
        createButton(
          'Edit',
          () => {
            editingCellId = cellId
            render()
          },
          { className: 'nb-btn-xs' }
        )
      )
    }

    const typeSelect = document.createElement('select')
    typeSelect.className = 'nb-select'
    typeSelect.title = 'Cell type'
    for (const optType of ['code', 'markdown', 'raw'] as CellType[]) {
      const opt = document.createElement('option')
      opt.value = optType
      opt.textContent = optType
      opt.selected = cell.cell_type === optType
      typeSelect.appendChild(opt)
    }
    typeSelect.addEventListener('change', () => {
      commitNotebook(changeCellType(notebook, index, typeSelect.value as CellType))
    })
    actions.appendChild(typeSelect)

    actions.appendChild(
      createButton('↑', () => commitNotebook(moveCell(notebook, index, index - 1)), {
        className: 'nb-btn-xs',
        title: 'Move cell up',
        disabled: index === 0
      })
    )
    actions.appendChild(
      createButton('↓', () => commitNotebook(moveCell(notebook, index, index + 1)), {
        className: 'nb-btn-xs',
        title: 'Move cell down',
        disabled: index === notebook.cells.length - 1
      })
    )
  }

  const copyBtn = createButton(
    'Copy',
    () => {
      if (navigator.clipboard) {
        void navigator.clipboard.writeText(sourceText)
      }
    },
    { className: 'nb-btn-xs', title: 'Copy cell source' }
  )
  actions.appendChild(copyBtn)

  if (!session.readOnly) {
    if (
      cell.cell_type === 'code' &&
      ((Array.isArray(cell.outputs) && cell.outputs.length > 0) || cell.execution_count !== null)
    ) {
      actions.appendChild(
        createButton('Clear output', () => commitNotebook(clearCellOutputs(notebook, index)), {
          className: 'nb-btn-xs'
        })
      )
    }
    actions.appendChild(
      createButton(
        'Delete',
        () => {
          if (editingCellId === cellId) editingCellId = null
          commitNotebook(deleteCell(notebook, index))
        },
        { className: 'nb-btn-xs nb-btn-danger', title: 'Delete cell' }
      )
    )
  }

  header.append(meta, actions)
  main.appendChild(header)

  // Cell body (source editor or rendered view)
  if (isEditing) {
    const box = document.createElement('div')
    box.className = 'nb-source-box'
    const textarea = document.createElement('textarea')
    textarea.className = 'nb-textarea'
    textarea.spellcheck = false
    textarea.value = sourceText

    textarea.addEventListener('input', () => {
      autoSizeTextarea(textarea)
      if (currentDoc.kind === 'ok') {
        commitNotebook(updateCellSource(currentDoc.notebook, index, textarea.value), {
          recordHistory: false,
          rerender: false
        })
      }
    })

    textarea.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        editingCellId = null
        render()
        return
      }
      if (e.key === 'Enter' && e.shiftKey) {
        e.preventDefault()
        const nextCell = notebook.cells[index + 1]
        editingCellId = nextCell ? getCellId(nextCell, index + 1) : null
        render()
        return
      }
      if (e.key === 'Tab') {
        e.preventDefault()
        const start = textarea.selectionStart
        const end = textarea.selectionEnd
        const val = textarea.value
        if (e.shiftKey) {
          // Outdent current line by up to 2 spaces
          const lineStart = val.lastIndexOf('\n', start - 1) + 1
          if (val.slice(lineStart, lineStart + 2) === '  ') {
            textarea.value = val.slice(0, lineStart) + val.slice(lineStart + 2)
            textarea.selectionStart = Math.max(lineStart, start - 2)
            textarea.selectionEnd = Math.max(lineStart, end - 2)
            textarea.dispatchEvent(new Event('input'))
          }
        } else {
          textarea.value = val.slice(0, start) + '  ' + val.slice(end)
          textarea.selectionStart = textarea.selectionEnd = start + 2
          textarea.dispatchEvent(new Event('input'))
        }
      }
    })

    box.appendChild(textarea)
    main.appendChild(box)
    queueMicrotask(() => {
      autoSizeTextarea(textarea)
      textarea.focus()
    })
  } else if (cell.cell_type === 'markdown') {
    if (sourceText.trim().length === 0) {
      const empty = document.createElement('div')
      empty.className = 'nb-markdown-empty'
      empty.textContent = session.readOnly
        ? 'Empty markdown cell'
        : 'Empty markdown cell — double-click to edit'
      if (!session.readOnly) {
        empty.addEventListener('dblclick', () => {
          editingCellId = cellId
          render()
        })
      }
      main.appendChild(empty)
    } else {
      const md = document.createElement('div')
      md.className = 'nb-markdown-view md-body'
      md.innerHTML = renderMarkdownToHtml(sourceText, cell.attachments)
      if (!session.readOnly) {
        md.title = 'Double-click to edit markdown'
        md.addEventListener('dblclick', (e) => {
          if ((e.target as HTMLElement | null)?.closest('a')) return
          editingCellId = cellId
          render()
        })
      }
      main.appendChild(md)
    }
  } else {
    const box = document.createElement('div')
    box.className = 'nb-source-box'
    const pre = document.createElement('pre')
    pre.className = 'nb-code-view'
    if (sourceText.length === 0) {
      pre.innerHTML = '<span class="nb-code-empty">Empty cell</span>'
    } else if (cell.cell_type === 'code') {
      pre.innerHTML = highlightCode(sourceText, lang)
    } else {
      pre.textContent = sourceText
    }
    if (!session.readOnly) {
      pre.title = 'Click to edit'
      pre.addEventListener('click', () => {
        const sel = window.getSelection()
        if (sel && sel.toString().length > 0) return
        editingCellId = cellId
        render()
      })
    }
    box.appendChild(pre)
    main.appendChild(box)
  }

  // Outputs
  if (cell.cell_type === 'code' && Array.isArray(cell.outputs) && cell.outputs.length > 0) {
    const outList = document.createElement('div')
    outList.className = 'nb-outputs'
    for (const out of cell.outputs) {
      outList.appendChild(renderOutputElement(out, collapseAllOutputs))
    }
    main.appendChild(outList)
  }

  card.append(gutter, main)
  return card
}

function renderToolbar(notebook: NotebookFile): HTMLElement {
  const bar = document.createElement('header')
  bar.className = 'nb-toolbar'

  const left = document.createElement('div')
  left.className = 'nb-toolbar-left'

  const ks = notebook.metadata?.kernelspec as Record<string, unknown> | undefined
  const kernelLabel =
    (typeof ks?.display_name === 'string' && ks.display_name) ||
    getNotebookLanguage(notebook)
  const kernelBadge = document.createElement('span')
  kernelBadge.className = 'nb-badge nb-badge-accent'
  kernelBadge.textContent = kernelLabel
  left.appendChild(kernelBadge)

  const colab = notebook.metadata?.colab as Record<string, unknown> | undefined
  const gpuType = typeof colab?.gpuType === 'string' ? colab.gpuType : null
  const accel = typeof notebook.metadata?.accelerator === 'string' ? notebook.metadata.accelerator : null
  if (colab || accel) {
    const colabBadge = document.createElement('span')
    colabBadge.className = 'nb-badge'
    colabBadge.textContent = gpuType ? `Colab · ${gpuType}` : accel ? `Colab · ${accel}` : 'Colab'
    left.appendChild(colabBadge)
  }

  const totalOutputs = notebook.cells.reduce(
    (sum, c) => sum + (Array.isArray(c.outputs) ? c.outputs.length : 0),
    0
  )
  const statsBadge = document.createElement('span')
  statsBadge.className = 'nb-badge'
  statsBadge.textContent = `${notebook.cells.length} cell${notebook.cells.length === 1 ? '' : 's'} · ${totalOutputs} output${totalOutputs === 1 ? '' : 's'}`
  left.appendChild(statsBadge)

  if (session.readOnly) {
    const roBadge = document.createElement('span')
    roBadge.className = 'nb-badge nb-badge-warn'
    roBadge.textContent = 'Read-only'
    left.appendChild(roBadge)
  }

  const right = document.createElement('div')
  right.className = 'nb-toolbar-right'

  const search = document.createElement('input')
  search.type = 'search'
  search.className = 'nb-search'
  search.placeholder = 'Filter cells...'
  search.value = searchQuery
  search.addEventListener('input', () => {
    searchQuery = search.value
    renderCellsOnly()
  })
  right.appendChild(search)

  if (!session.readOnly) {
    right.appendChild(
      createButton('+ Code', () => {
        const cell = createCell(notebook, 'code')
        editingCellId = getCellId(cell, notebook.cells.length)
        commitNotebook(insertCell(notebook, notebook.cells.length, cell))
      })
    )
    right.appendChild(
      createButton('+ Markdown', () => {
        const cell = createCell(notebook, 'markdown')
        editingCellId = getCellId(cell, notebook.cells.length)
        commitNotebook(insertCell(notebook, notebook.cells.length, cell))
      })
    )
  }

  if (totalOutputs > 0) {
    right.appendChild(
      createButton(collapseAllOutputs ? 'Expand Outputs' : 'Collapse Outputs', () => {
        collapseAllOutputs = !collapseAllOutputs
        renderCellsOnly()
      })
    )
    if (!session.readOnly) {
      right.appendChild(
        createButton(
          'Clear Outputs',
          () => {
            commitNotebook(clearAllOutputs(notebook))
          },
          { className: 'nb-btn-danger' }
        )
      )
    }
  }

  bar.append(left, right)
  return bar
}

let cellsContainer: HTMLElement | null = null

function renderCellsOnly() {
  if (!cellsContainer || currentDoc.kind !== 'ok') return
  const notebook = currentDoc.notebook
  const lang = getNotebookLanguage(notebook)
  cellsContainer.innerHTML = ''

  if (notebook.cells.length === 0) {
    const empty = document.createElement('div')
    empty.className = 'nb-empty-state'
    empty.textContent = 'This notebook has no cells.'
    if (!session.readOnly) {
      const actions = document.createElement('div')
      actions.className = 'nb-empty-actions'
      actions.appendChild(
        createButton('+ Add Code Cell', () => {
          const cell = createCell(notebook, 'code')
          editingCellId = getCellId(cell, 0)
          commitNotebook(insertCell(notebook, 0, cell))
        })
      )
      actions.appendChild(
        createButton('+ Add Markdown Cell', () => {
          const cell = createCell(notebook, 'markdown')
          editingCellId = getCellId(cell, 0)
          commitNotebook(insertCell(notebook, 0, cell))
        })
      )
      empty.appendChild(actions)
    }
    cellsContainer.appendChild(empty)
    return
  }

  let visibleCount = 0
  if (!searchQuery) {
    cellsContainer.appendChild(renderInsertRow(notebook, 0, false))
  }
  for (let i = 0; i < notebook.cells.length; i++) {
    const cell = notebook.cells[i]
    if (!cellMatchesFilter(cell, searchQuery)) {
      continue
    }
    visibleCount++
    cellsContainer.appendChild(renderCell(notebook, cell, i, lang))
    if (!searchQuery) {
      cellsContainer.appendChild(
        renderInsertRow(notebook, i + 1, i === notebook.cells.length - 1)
      )
    }
  }

  if (visibleCount === 0) {
    const noMatch = document.createElement('div')
    noMatch.className = 'nb-empty-state'
    noMatch.textContent = `No cells match "${searchQuery}".`
    cellsContainer.appendChild(noMatch)
  }
}

function render() {
  const scrollTop = window.scrollY
  root.innerHTML = ''

  if (currentDoc.kind === 'invalid') {
    cellsContainer = null
    const box = document.createElement('div')
    box.className = 'nb-invalid'
    const title = document.createElement('h2')
    title.textContent = 'Unable to parse Jupyter Notebook (.ipynb)'
    const msg = document.createElement('p')
    msg.textContent = `${currentDoc.error} Switch to the Source tab to inspect or fix the raw JSON.`
    const pre = document.createElement('pre')
    pre.className = 'output-pre'
    pre.textContent =
      currentDoc.rawText.length > 4000
        ? `${currentDoc.rawText.slice(0, 4000)}\n...`
        : currentDoc.rawText
    box.append(title, msg, pre)
    root.appendChild(box)
    return
  }

  const toolbar = renderToolbar(currentDoc.notebook)
  cellsContainer = document.createElement('main')
  cellsContainer.className = 'nb-cells'
  root.append(toolbar, cellsContainer)
  renderCellsOnly()
  window.scrollTo(0, scrollTop)
}

session.onReplace((nextDoc) => {
  currentDoc = nextDoc
  if (nextDoc.kind === 'ok' && editingCellId) {
    const stillExists = nextDoc.notebook.cells.some(
      (c, idx) => getCellId(c, idx) === editingCellId
    )
    if (!stillExists) {
      editingCellId = null
    }
  } else {
    editingCellId = null
  }
  render()
})

render()
