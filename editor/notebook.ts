export type CellType = 'code' | 'markdown' | 'raw'

export type JsonRecord = Record<string, unknown>

export type StreamOutput = {
  output_type: 'stream'
  name?: 'stdout' | 'stderr' | string
  text: string | string[]
  [key: string]: unknown
}

export type MimeBundle = Record<string, string | string[] | unknown>

export type RichOutput = {
  output_type: 'execute_result' | 'display_data'
  data?: MimeBundle
  metadata?: JsonRecord
  execution_count?: number | null
  [key: string]: unknown
}

export type ErrorOutput = {
  output_type: 'error'
  ename?: string
  evalue?: string
  traceback?: string[]
  [key: string]: unknown
}

export type NotebookOutput = StreamOutput | RichOutput | ErrorOutput | (JsonRecord & { output_type: string })

export type NotebookCell = {
  cell_type: CellType | string
  id?: string
  source: string | string[]
  metadata: JsonRecord
  execution_count?: number | null
  outputs?: NotebookOutput[]
  attachments?: Record<string, Record<string, unknown>>
  [key: string]: unknown
}

export type NotebookFile = {
  nbformat: number
  nbformat_minor: number
  metadata: JsonRecord
  cells: NotebookCell[]
  [key: string]: unknown
}

export type NotebookFormatting = {
  indent: string | number
  trailingNewline: boolean
}

export type NotebookDoc =
  | {
      kind: 'ok'
      notebook: NotebookFile
      formatting: NotebookFormatting
    }
  | {
      kind: 'invalid'
      rawText: string
      error: string
    }

/** Joins an nbformat string-or-line-array source field into a single string. */
export function joinSource(source: string | string[] | undefined): string {
  if (typeof source === 'string') {
    return source
  }
  if (Array.isArray(source)) {
    return source.join('')
  }
  return ''
}

/** Splits text into the standard nbformat line array (each line except the last ends with `\n`). */
export function splitSource(text: string): string[] {
  if (text.length === 0) {
    return []
  }
  const lines = text.split('\n')
  const result: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const isLast = i === lines.length - 1
    if (isLast && lines[i] === '') {
      continue
    }
    result.push(isLast ? lines[i] : `${lines[i]}\n`)
  }
  // Preserve trailing newline on the previous line when text ended with `\n`
  if (text.endsWith('\n') && result.length === 0) {
    return ['\n']
  }
  return result
}

/** Detects JSON indentation and trailing newline style from an existing notebook file. */
export function detectFormatting(rawText: string): NotebookFormatting {
  const trailingNewline = rawText.endsWith('\n')
  const trimmed = rawText.trim()
  if (trimmed.length === 0) {
    return { indent: 2, trailingNewline: true }
  }
  const firstNewline = trimmed.indexOf('\n')
  if (firstNewline === -1) {
    return { indent: 0, trailingNewline }
  }
  const rest = trimmed.slice(firstNewline + 1)
  const match = /^([ \t]+)"/.exec(rest)
  if (!match) {
    return { indent: 2, trailingNewline }
  }
  const ws = match[1]
  if (ws.startsWith('\t')) {
    return { indent: '\t', trailingNewline }
  }
  return { indent: ws.length, trailingNewline }
}

function emptyNotebook(): NotebookFile {
  return {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {
      kernelspec: {
        display_name: 'Python 3',
        language: 'python',
        name: 'python3'
      },
      language_info: {
        name: 'python'
      }
    },
    cells: []
  }
}

function isPlainObject(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Parses raw `.ipynb` text into a `NotebookDoc`, keeping invalid JSON safe for Source view. */
export function parseNotebook(rawText: string): NotebookDoc {
  const formatting = detectFormatting(rawText)
  if (rawText.trim().length === 0) {
    return {
      kind: 'ok',
      notebook: emptyNotebook(),
      formatting: { indent: 2, trailingNewline: true }
    }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(rawText)
  } catch (err) {
    return {
      kind: 'invalid',
      rawText,
      error: err instanceof Error ? err.message : String(err)
    }
  }
  if (!isPlainObject(parsed)) {
    return {
      kind: 'invalid',
      rawText,
      error: 'Notebook root must be a JSON object.'
    }
  }
  if (!Array.isArray(parsed.cells)) {
    return {
      kind: 'invalid',
      rawText,
      error: 'Notebook JSON is missing a "cells" array.'
    }
  }

  const cells: NotebookCell[] = []
  for (const rawCell of parsed.cells) {
    if (!isPlainObject(rawCell)) {
      return {
        kind: 'invalid',
        rawText,
        error: 'Each entry in "cells" must be a JSON object.'
      }
    }
    const cellType = typeof rawCell.cell_type === 'string' ? rawCell.cell_type : 'code'
    const metadata = isPlainObject(rawCell.metadata) ? { ...rawCell.metadata } : {}
    const source =
      typeof rawCell.source === 'string' || Array.isArray(rawCell.source)
        ? rawCell.source
        : []
    const cell: NotebookCell = {
      ...rawCell,
      cell_type: cellType,
      metadata,
      source
    }
    if (cellType === 'code') {
      if (cell.execution_count === undefined) {
        cell.execution_count = null
      }
      if (!Array.isArray(cell.outputs)) {
        cell.outputs = []
      }
    }
    cells.push(cell)
  }

  const notebook: NotebookFile = {
    ...parsed,
    nbformat: typeof parsed.nbformat === 'number' ? parsed.nbformat : 4,
    nbformat_minor: typeof parsed.nbformat_minor === 'number' ? parsed.nbformat_minor : 0,
    metadata: isPlainObject(parsed.metadata) ? { ...parsed.metadata } : {},
    cells
  }

  return { kind: 'ok', notebook, formatting }
}

/** Serializes a `NotebookDoc` back into UTF-8 text while preserving original formatting. */
export function serializeNotebook(doc: NotebookDoc): string {
  if (doc.kind === 'invalid') {
    return doc.rawText
  }
  const indent = doc.formatting.indent === 0 ? undefined : doc.formatting.indent
  const json = JSON.stringify(doc.notebook, null, indent)
  return doc.formatting.trailingNewline ? `${json}\n` : json
}

/** Returns the stable cell ID (nbformat 4.5 `cell.id` or Colab `cell.metadata.id`). */
export function getCellId(cell: NotebookCell, fallbackIndex?: number): string {
  if (typeof cell.id === 'string' && cell.id.length > 0) {
    return cell.id
  }
  const metaId = cell.metadata?.id
  if (typeof metaId === 'string' && metaId.length > 0) {
    return metaId
  }
  return `__idx_${fallbackIndex ?? 0}`
}

/** Generates a random nbformat-compliant cell ID that does not collide with existing cells. */
export function generateCellId(existing: readonly NotebookCell[]): string {
  const used = new Set(existing.map((c, idx) => getCellId(c, idx)))
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  for (let attempt = 0; attempt < 32; attempt++) {
    let id = 'cell-'
    for (let i = 0; i < 8; i++) {
      id += chars[Math.floor(Math.random() * chars.length)]
    }
    if (!used.has(id)) {
      return id
    }
  }
  return `cell-${Date.now().toString(36)}-${existing.length}`
}

/** Creates a new cell matching the notebook's nbformat minor version conventions. */
export function createCell(
  notebook: NotebookFile,
  type: CellType,
  initialSource = ''
): NotebookCell {
  const id = generateCellId(notebook.cells)
  const useTopLevelId = (notebook.nbformat_minor ?? 0) >= 5
  const base: NotebookCell = {
    cell_type: type,
    metadata: useTopLevelId ? {} : { id },
    source: splitSource(initialSource)
  }
  if (useTopLevelId) {
    base.id = id
  }
  if (type === 'code') {
    base.execution_count = null
    base.outputs = []
  }
  return base
}

export function updateCellSource(
  notebook: NotebookFile,
  index: number,
  nextSource: string
): NotebookFile {
  const cells = notebook.cells.map((cell, i) =>
    i === index ? { ...cell, source: splitSource(nextSource) } : cell
  )
  return { ...notebook, cells }
}

export function changeCellType(
  notebook: NotebookFile,
  index: number,
  nextType: CellType
): NotebookFile {
  const cells = notebook.cells.map((cell, i) => {
    if (i !== index || cell.cell_type === nextType) {
      return cell
    }
    const next: NotebookCell = { ...cell, cell_type: nextType }
    if (nextType === 'code') {
      if (next.execution_count === undefined) {
        next.execution_count = null
      }
      if (!Array.isArray(next.outputs)) {
        next.outputs = []
      }
    } else {
      delete next.execution_count
      delete next.outputs
    }
    return next
  })
  return { ...notebook, cells }
}

export function insertCell(
  notebook: NotebookFile,
  index: number,
  cell: NotebookCell
): NotebookFile {
  const clamped = Math.max(0, Math.min(index, notebook.cells.length))
  const cells = [
    ...notebook.cells.slice(0, clamped),
    cell,
    ...notebook.cells.slice(clamped)
  ]
  return { ...notebook, cells }
}

export function deleteCell(notebook: NotebookFile, index: number): NotebookFile {
  if (index < 0 || index >= notebook.cells.length) {
    return notebook
  }
  const cells = notebook.cells.filter((_, i) => i !== index)
  return { ...notebook, cells }
}

export function moveCell(
  notebook: NotebookFile,
  fromIndex: number,
  toIndex: number
): NotebookFile {
  if (
    fromIndex < 0 ||
    fromIndex >= notebook.cells.length ||
    toIndex < 0 ||
    toIndex >= notebook.cells.length ||
    fromIndex === toIndex
  ) {
    return notebook
  }
  const cells = [...notebook.cells]
  const [moved] = cells.splice(fromIndex, 1)
  cells.splice(toIndex, 0, moved)
  return { ...notebook, cells }
}

export function clearCellOutputs(notebook: NotebookFile, index: number): NotebookFile {
  const cells = notebook.cells.map((cell, i) => {
    if (i !== index || cell.cell_type !== 'code') {
      return cell
    }
    return { ...cell, execution_count: null, outputs: [] }
  })
  return { ...notebook, cells }
}

export function clearAllOutputs(notebook: NotebookFile): NotebookFile {
  const cells = notebook.cells.map((cell) =>
    cell.cell_type === 'code'
      ? { ...cell, execution_count: null, outputs: [] }
      : cell
  )
  return { ...notebook, cells }
}

/** Detects the primary programming language for code cells from notebook metadata. */
export function getNotebookLanguage(notebook: NotebookFile): string {
  const meta = notebook.metadata
  const ks = isPlainObject(meta.kernelspec) ? meta.kernelspec : undefined
  if (ks && typeof ks.language === 'string' && ks.language.trim()) {
    return ks.language.trim().toLowerCase()
  }
  const li = isPlainObject(meta.language_info) ? meta.language_info : undefined
  if (li && typeof li.name === 'string' && li.name.trim()) {
    return li.name.trim().toLowerCase()
  }
  if (ks && typeof ks.name === 'string' && ks.name.trim()) {
    const name = ks.name.trim().toLowerCase()
    if (name.startsWith('python')) return 'python'
    return name
  }
  return 'python'
}

function stableStringify(value: unknown): string {
  return JSON.stringify(value) ?? 'undefined'
}

function mergeRecord(
  base: JsonRecord | undefined,
  outside: JsonRecord | undefined,
  mine: JsonRecord | undefined
): JsonRecord {
  const b = base ?? {}
  const o = outside ?? {}
  const m = mine ?? {}
  const keys = new Set([...Object.keys(b), ...Object.keys(o), ...Object.keys(m)])
  const out: JsonRecord = {}
  for (const key of keys) {
    const bv = stableStringify(b[key])
    const ov = stableStringify(o[key])
    const mv = stableStringify(m[key])
    if (mv === bv) {
      if (key in o) out[key] = o[key]
    } else if (ov === bv) {
      if (key in m) out[key] = m[key]
    } else {
      // Both changed: prefer mine unless both are plain objects we can recurse into
      if (isPlainObject(b[key]) && isPlainObject(o[key]) && isPlainObject(m[key])) {
        out[key] = mergeRecord(b[key], o[key], m[key])
      } else if (key in m) {
        out[key] = m[key]
      }
    }
  }
  return out
}

function mergeCell(
  baseCell: NotebookCell | undefined,
  outsideCell: NotebookCell,
  mineCell: NotebookCell
): NotebookCell {
  if (!baseCell) {
    return mineCell
  }
  const bSource = joinSource(baseCell.source)
  const oSource = joinSource(outsideCell.source)
  const mSource = joinSource(mineCell.source)

  const bType = baseCell.cell_type
  const oType = outsideCell.cell_type
  const mType = mineCell.cell_type

  const bOutputs = stableStringify(baseCell.outputs ?? [])
  const oOutputs = stableStringify(outsideCell.outputs ?? [])

  const bExec = baseCell.execution_count ?? null
  const oExec = outsideCell.execution_count ?? null

  const merged: NotebookCell = {
    ...mergeRecord(baseCell, outsideCell, mineCell),
    cell_type: mType !== bType ? mType : oType,
    source:
      mSource !== bSource
        ? mineCell.source
        : oSource !== bSource
          ? outsideCell.source
          : mineCell.source,
    metadata: mergeRecord(baseCell.metadata, outsideCell.metadata, mineCell.metadata)
  }

  if (merged.cell_type === 'code') {
    merged.outputs = oOutputs !== bOutputs ? outsideCell.outputs ?? [] : mineCell.outputs ?? []
    merged.execution_count =
      oExec !== bExec ? outsideCell.execution_count ?? null : mineCell.execution_count ?? null
  } else {
    delete merged.outputs
    delete merged.execution_count
  }

  return merged
}

/**
 * Three-way merge for notebooks keyed by stable cell ID (never array position).
 * Combines non-conflicting edits across cells and even source vs output edits on the same cell.
 */
export function mergeNotebooks(
  base: NotebookDoc,
  outside: NotebookDoc,
  mine: NotebookDoc
): NotebookDoc {
  const baseText = serializeNotebook(base)
  const mineText = serializeNotebook(mine)
  const outsideText = serializeNotebook(outside)

  if (mineText === baseText) {
    return outside
  }
  if (outsideText === baseText) {
    return mine
  }

  if (base.kind !== 'ok' || outside.kind !== 'ok' || mine.kind !== 'ok') {
    // When either side is invalid JSON, prefer valid user edits if user changed away from base
    return mine
  }

  const baseMap = new Map<string, NotebookCell>()
  base.notebook.cells.forEach((c, idx) => baseMap.set(getCellId(c, idx), c))

  const outsideMap = new Map<string, NotebookCell>()
  outside.notebook.cells.forEach((c, idx) => outsideMap.set(getCellId(c, idx), c))

  const mineMap = new Map<string, NotebookCell>()
  mine.notebook.cells.forEach((c, idx) => mineMap.set(getCellId(c, idx), c))

  const mergedCells: NotebookCell[] = []
  const placedIds = new Set<string>()

  // 1. Walk outside's cells in order, merging matches from mine and dropping deletions
  for (let i = 0; i < outside.notebook.cells.length; i++) {
    const oCell = outside.notebook.cells[i]
    const id = getCellId(oCell, i)
    const bCell = baseMap.get(id)
    const mCell = mineMap.get(id)

    if (mCell) {
      mergedCells.push(mergeCell(bCell, oCell, mCell))
      placedIds.add(id)
    } else if (!bCell) {
      // Newly added by outside
      mergedCells.push(oCell)
      placedIds.add(id)
    } else {
      // Deleted by mine; keep only if outside modified its source
      if (joinSource(oCell.source) !== joinSource(bCell.source)) {
        mergedCells.push(oCell)
        placedIds.add(id)
      }
    }
  }

  // 2. Insert cells newly added by mine relative to their preceding anchor cell
  for (let i = 0; i < mine.notebook.cells.length; i++) {
    const mCell = mine.notebook.cells[i]
    const id = getCellId(mCell, i)
    if (placedIds.has(id) || baseMap.has(id) || outsideMap.has(id)) {
      continue
    }
    let insertAt = 0
    for (let p = i - 1; p >= 0; p--) {
      const prevId = getCellId(mine.notebook.cells[p], p)
      const pos = mergedCells.findIndex((c, idx) => getCellId(c, idx) === prevId)
      if (pos !== -1) {
        insertAt = pos + 1
        break
      }
    }
    mergedCells.splice(insertAt, 0, mCell)
    placedIds.add(id)
  }

  const mergedNotebook: NotebookFile = {
    ...mergeRecord(base.notebook, outside.notebook, mine.notebook),
    nbformat: outside.notebook.nbformat,
    nbformat_minor: Math.max(outside.notebook.nbformat_minor, mine.notebook.nbformat_minor),
    metadata: mergeRecord(
      base.notebook.metadata,
      outside.notebook.metadata,
      mine.notebook.metadata
    ),
    cells: mergedCells
  }

  return {
    kind: 'ok',
    notebook: mergedNotebook,
    formatting: outside.formatting
  }
}
