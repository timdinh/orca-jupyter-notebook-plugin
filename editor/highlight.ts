import { escapeHtml } from './ansi'

const PYTHON_KEYWORDS = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break',
  'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally',
  'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal',
  'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
  'match', 'case'
])

const PYTHON_BUILTINS = new Set([
  'print', 'len', 'range', 'enumerate', 'zip', 'map', 'filter', 'sum', 'min',
  'max', 'abs', 'round', 'sorted', 'reversed', 'list', 'dict', 'set', 'tuple',
  'str', 'int', 'float', 'bool', 'bytes', 'type', 'isinstance', 'hasattr',
  'getattr', 'setattr', 'open', 'super', 'Exception', 'ValueError', 'TypeError',
  'KeyError', 'RuntimeError', 'OSError'
])

const JS_KEYWORDS = new Set([
  'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue',
  'debugger', 'default', 'delete', 'do', 'else', 'export', 'extends', 'false',
  'finally', 'for', 'from', 'function', 'if', 'import', 'in', 'instanceof',
  'let', 'new', 'null', 'of', 'return', 'static', 'super', 'switch', 'this',
  'throw', 'true', 'try', 'typeof', 'undefined', 'var', 'void', 'while',
  'with', 'yield', 'interface', 'type', 'enum', 'implements'
])

const SQL_KEYWORDS = new Set([
  'select', 'from', 'where', 'join', 'inner', 'left', 'right', 'outer', 'on',
  'group', 'by', 'order', 'asc', 'desc', 'limit', 'offset', 'having', 'as',
  'and', 'or', 'not', 'in', 'is', 'null', 'true', 'false', 'insert', 'into',
  'values', 'update', 'set', 'delete', 'create', 'table', 'drop', 'alter',
  'distinct', 'union', 'all', 'case', 'when', 'then', 'else', 'end', 'count',
  'sum', 'avg', 'min', 'max'
])

const BASH_KEYWORDS = new Set([
  'if', 'then', 'else', 'elif', 'fi', 'for', 'in', 'do', 'done', 'while',
  'until', 'case', 'esac', 'function', 'return', 'export', 'local', 'readonly',
  'set', 'unset', 'shift', 'exit', 'echo', 'cd', 'ls', 'mkdir', 'rm', 'cp',
  'mv', 'grep', 'sed', 'awk', 'curl', 'wget', 'git', 'pip', 'python', 'npm'
])

function span(cls: string, text: string): string {
  return `<span class="${cls}">${escapeHtml(text)}</span>`
}

function normalizeLang(lang: string): 'python' | 'json' | 'js' | 'bash' | 'sql' | 'plain' {
  const l = lang.trim().toLowerCase()
  if (!l || l === 'python' || l === 'python3' || l === 'py' || l === 'ipython') return 'python'
  if (l === 'json' || l === 'ipynb') return 'json'
  if (l === 'js' || l === 'javascript' || l === 'ts' || l === 'typescript' || l === 'jsx' || l === 'tsx') return 'js'
  if (l === 'sh' || l === 'bash' || l === 'zsh' || l === 'shell') return 'bash'
  if (l === 'sql' || l === 'sqlite' || l === 'postgres' || l === 'mysql') return 'sql'
  return 'plain'
}

function highlightPythonLine(line: string): string {
  // Handle IPython / Colab line magics & shell escapes cleanly
  const trimmed = line.trimStart()
  if (trimmed.startsWith('%%') || trimmed.startsWith('%') || trimmed.startsWith('!')) {
    const indent = line.slice(0, line.length - trimmed.length)
    const tokenMatch = /^([%!]{1,2}[a-zA-Z0-9_-]*)(.*)$/.exec(trimmed)
    if (tokenMatch) {
      return (
        escapeHtml(indent) +
        span('tok-magic', tokenMatch[1]) +
        highlightPythonTokens(tokenMatch[2])
      )
    }
  }
  return highlightPythonTokens(line)
}

function highlightPythonTokens(text: string): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === '#') {
      out += span('tok-comment', text.slice(i))
      break
    }
    // f/r/b/u prefix before quote
    if (
      (ch === 'f' || ch === 'r' || ch === 'b' || ch === 'u' ||
        ch === 'F' || ch === 'R' || ch === 'B' || ch === 'U') &&
      (text[i + 1] === '"' || text[i + 1] === "'")
    ) {
      const q = text[i + 1]
      const end = scanQuoted(text, i + 1, q)
      out += span('tok-string', text.slice(i, end))
      i = end
      continue
    }
    if (ch === '"' || ch === "'") {
      const end = scanQuoted(text, i, ch)
      out += span('tok-string', text.slice(i, end))
      i = end
      continue
    }
    if (ch === '@' && (i === 0 || /\s/.test(text[i - 1]))) {
      const m = /^@[a-zA-Z_][a-zA-Z0-9_.]*/.exec(text.slice(i))
      if (m) {
        out += span('tok-decorator', m[0])
        i += m[0].length
        continue
      }
    }
    if (ch >= '0' && ch <= '9') {
      const m = /^(?:0[xXbBoO][0-9a-fA-F_]+|\d[\d_]*(?:\.[\d_]*)?(?:[eE][+-]?\d+)?j?)/.exec(text.slice(i))
      if (m) {
        out += span('tok-number', m[0])
        i += m[0].length
        continue
      }
    }
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
      const m = /^[a-zA-Z_][a-zA-Z0-9_]*/.exec(text.slice(i))
      if (m) {
        const word = m[0]
        if (PYTHON_KEYWORDS.has(word)) {
          out += span('tok-keyword', word)
        } else if (PYTHON_BUILTINS.has(word)) {
          out += span('tok-builtin', word)
        } else if (text[i + word.length] === '(') {
          out += span('tok-function', word)
        } else {
          out += escapeHtml(word)
        }
        i += word.length
        continue
      }
    }
    out += escapeHtml(ch)
    i++
  }
  return out
}

function scanQuoted(text: string, start: number, quote: string): number {
  if (text.slice(start, start + 3) === quote.repeat(3)) {
    const end = text.indexOf(quote.repeat(3), start + 3)
    return end === -1 ? text.length : end + 3
  }
  let i = start + 1
  while (i < text.length) {
    if (text[i] === '\\') {
      i += 2
      continue
    }
    if (text[i] === quote) {
      return i + 1
    }
    i++
  }
  return text.length
}

function highlightJson(code: string): string {
  const tokenRe = /("(?:\\.|[^"\\])*")(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g
  let out = ''
  let last = 0
  let match: RegExpExecArray | null
  while ((match = tokenRe.exec(code)) !== null) {
    if (match.index > last) {
      out += escapeHtml(code.slice(last, match.index))
    }
    const full = match[0]
    if (match[1]) {
      if (match[2]) {
        out += span('tok-property', match[1]) + escapeHtml(match[2])
      } else {
        out += span('tok-string', match[1])
      }
    } else if (full === 'true' || full === 'false' || full === 'null') {
      out += span('tok-keyword', full)
    } else {
      out += span('tok-number', full)
    }
    last = match.index + full.length
  }
  if (last < code.length) {
    out += escapeHtml(code.slice(last))
  }
  return out
}

function highlightGeneric(
  code: string,
  keywords: Set<string>,
  lineComment: string,
  caseInsensitive = false
): string {
  const lines = code.split('\n')
  return lines
    .map((line) => {
      let out = ''
      let i = 0
      while (i < line.length) {
        if (lineComment && line.startsWith(lineComment, i)) {
          out += span('tok-comment', line.slice(i))
          break
        }
        const ch = line[i]
        if (ch === '"' || ch === "'" || ch === '`') {
          const end = scanQuoted(line, i, ch)
          out += span('tok-string', line.slice(i, end))
          i = end
          continue
        }
        if (ch >= '0' && ch <= '9') {
          const m = /^(?:0x[0-9a-fA-F]+|\d+(?:\.\d+)?)/.exec(line.slice(i))
          if (m) {
            out += span('tok-number', m[0])
            i += m[0].length
            continue
          }
        }
        if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
          const m = /^[a-zA-Z_][a-zA-Z0-9_-]*/.exec(line.slice(i))
          if (m) {
            const word = m[0]
            const key = caseInsensitive ? word.toLowerCase() : word
            if (keywords.has(key)) {
              out += span('tok-keyword', word)
            } else {
              out += escapeHtml(word)
            }
            i += word.length
            continue
          }
        }
        out += escapeHtml(ch)
        i++
      }
      return out
    })
    .join('\n')
}

/** Highlights code into safe HTML `<span class="tok-...">` tokens. */
export function highlightCode(code: string, language = 'python'): string {
  const lang = normalizeLang(language)
  if (lang === 'python') {
    return code.split('\n').map(highlightPythonLine).join('\n')
  }
  if (lang === 'json') {
    return highlightJson(code)
  }
  if (lang === 'js') {
    return highlightGeneric(code, JS_KEYWORDS, '//')
  }
  if (lang === 'bash') {
    return highlightGeneric(code, BASH_KEYWORDS, '#')
  }
  if (lang === 'sql') {
    return highlightGeneric(code, SQL_KEYWORDS, '--', true)
  }
  return escapeHtml(code)
}
