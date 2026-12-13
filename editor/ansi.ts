/** Escapes HTML special characters to prevent markup injection. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

type StyleState = {
  bold: boolean
  dim: boolean
  italic: boolean
  underline: boolean
  fg: string | null
  bg: string | null
}

function emptyStyle(): StyleState {
  return { bold: false, dim: false, italic: false, underline: false, fg: null, bg: null }
}

function styleClasses(style: StyleState): string {
  const classes: string[] = []
  if (style.bold) classes.push('ansi-bold')
  if (style.dim) classes.push('ansi-dim')
  if (style.italic) classes.push('ansi-italic')
  if (style.underline) classes.push('ansi-underline')
  if (style.fg) classes.push(`ansi-fg-${style.fg}`)
  if (style.bg) classes.push(`ansi-bg-${style.bg}`)
  return classes.join(' ')
}

const FG_COLORS: Record<number, string> = {
  30: 'black',
  31: 'red',
  32: 'green',
  33: 'yellow',
  34: 'blue',
  35: 'magenta',
  36: 'cyan',
  37: 'white',
  90: 'bright-black',
  91: 'bright-red',
  92: 'bright-green',
  93: 'bright-yellow',
  94: 'bright-blue',
  95: 'bright-magenta',
  96: 'bright-cyan',
  97: 'bright-white'
}

const BG_COLORS: Record<number, string> = {
  40: 'black',
  41: 'red',
  42: 'green',
  43: 'yellow',
  44: 'blue',
  45: 'magenta',
  46: 'cyan',
  47: 'white',
  100: 'bright-black',
  101: 'bright-red',
  102: 'bright-green',
  103: 'bright-yellow',
  104: 'bright-blue',
  105: 'bright-magenta',
  106: 'bright-cyan',
  107: 'bright-white'
}

function applySgr(style: StyleState, rawParams: string): StyleState {
  const parts = rawParams === '' ? [0] : rawParams.split(';').map((p) => Number.parseInt(p || '0', 10))
  const next: StyleState = { ...style }
  for (let i = 0; i < parts.length; i++) {
    const code = Number.isFinite(parts[i]) ? parts[i] : 0
    if (code === 0) {
      next.bold = false
      next.dim = false
      next.italic = false
      next.underline = false
      next.fg = null
      next.bg = null
    } else if (code === 1) {
      next.bold = true
    } else if (code === 2) {
      next.dim = true
    } else if (code === 3) {
      next.italic = true
    } else if (code === 4) {
      next.underline = true
    } else if (code === 22) {
      next.bold = false
      next.dim = false
    } else if (code === 23) {
      next.italic = false
    } else if (code === 24) {
      next.underline = false
    } else if (code === 39) {
      next.fg = null
    } else if (code === 49) {
      next.bg = null
    } else if (code in FG_COLORS) {
      next.fg = FG_COLORS[code]
    } else if (code in BG_COLORS) {
      next.bg = BG_COLORS[code]
    }
  }
  return next
}

type StyledChar = {
  ch: string
  cls: string
}

function flushLine(line: StyledChar[]): string {
  if (line.length === 0) {
    return ''
  }
  let html = ''
  let currentCls = line[0].cls
  let chunk = ''
  for (const cell of line) {
    if (cell.cls === currentCls) {
      chunk += cell.ch
    } else {
      const escaped = escapeHtml(chunk)
      html += currentCls ? `<span class="${currentCls}">${escaped}</span>` : escaped
      currentCls = cell.cls
      chunk = cell.ch
    }
  }
  if (chunk.length > 0) {
    const escaped = escapeHtml(chunk)
    html += currentCls ? `<span class="${currentCls}">${escaped}</span>` : escaped
  }
  return html
}

/**
 * Renders terminal text with ANSI SGR colors and carriage-return/CSI line overwrites into safe HTML.
 */
export function renderAnsiToHtml(raw: string): string {
  const normalized = raw.replace(/\r\n/g, '\n')
  const outputLines: string[] = []
  let line: StyledChar[] = []
  let cursor = 0
  let style = emptyStyle()
  let currentCls = ''

  let i = 0
  while (i < normalized.length) {
    const ch = normalized[i]
    if (ch === '\n') {
      outputLines.push(flushLine(line))
      line = []
      cursor = 0
      i++
      continue
    }
    if (ch === '\r') {
      cursor = 0
      i++
      continue
    }
    if (ch === '\x1b') {
      if (normalized[i + 1] === '[') {
        // Parse CSI sequence: \x1b[ <params> <finalByte>
        let j = i + 2
        while (j < normalized.length && normalized[j] >= '0' && normalized[j] <= '?') {
          j++
        }
        const params = normalized.slice(i + 2, j)
        const finalByte = normalized[j] ?? ''
        if (finalByte === 'm') {
          style = applySgr(style, params)
          currentCls = styleClasses(style)
        } else if (finalByte === 'G') {
          const col = Number.parseInt(params || '1', 10)
          cursor = Number.isFinite(col) ? Math.max(0, col - 1) : 0
        } else if (finalByte === 'K') {
          const mode = params === '' ? 0 : Number.parseInt(params, 10)
          if (mode === 0) {
            line.length = Math.min(line.length, cursor)
          } else if (mode === 1) {
            for (let k = 0; k < Math.min(cursor, line.length); k++) {
              line[k] = { ch: ' ', cls: '' }
            }
          } else if (mode === 2) {
            line = []
            cursor = 0
          }
        }
        i = j + (finalByte ? 1 : 0)
        continue
      }
      // Skip non-CSI ESC sequence cleanly
      i += 2
      continue
    }

    // Handle surrogate pairs / full code points
    const cp = normalized.codePointAt(i)
    const glyph = cp !== undefined ? String.fromCodePoint(cp) : ch
    while (line.length < cursor) {
      line.push({ ch: ' ', cls: '' })
    }
    if (cursor < line.length) {
      line[cursor] = { ch: glyph, cls: currentCls }
    } else {
      line.push({ ch: glyph, cls: currentCls })
    }
    cursor++
    i += glyph.length
  }

  outputLines.push(flushLine(line))
  return outputLines.join('\n')
}

/** Strips ANSI and terminal control sequences into plain readable text. */
export function stripAnsi(raw: string): string {
  const html = renderAnsiToHtml(raw)
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}
