import { renderAnsiToHtml } from './ansi'
import { highlightCode } from './highlight'
import { renderMarkdownToHtml } from './markdown'
import { joinSource, type ErrorOutput, type MimeBundle, type NotebookOutput, type RichOutput, type StreamOutput } from './notebook'

const COLLAPSE_LINE_THRESHOLD = 20

const SAFE_HTML_TAGS = new Set([
  'a', 'b', 'blockquote', 'br', 'caption', 'code', 'dd', 'del', 'details',
  'div', 'dl', 'dt', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i',
  'img', 'li', 'ol', 'p', 'pre', 's', 'small', 'span', 'strong', 'sub',
  'summary', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul'
])

const DROP_ENTIRELY_TAGS = new Set(['script', 'style', 'iframe', 'object', 'embed', 'svg', 'noscript'])

const SAFE_ATTRS = new Set(['colspan', 'rowspan', 'align', 'title', 'alt', 'start', 'open'])

function asText(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map((v) => String(v)).join('')
  if (value === null || value === undefined) return ''
  return JSON.stringify(value, null, 2)
}

function sanitizeHtmlToFragment(rawHtml: string): DocumentFragment {
  const doc = new DOMParser().parseFromString(rawHtml, 'text/html')
  const out = document.createDocumentFragment()

  function walk(node: Node, target: Node) {
    if (node.nodeType === Node.TEXT_NODE) {
      target.appendChild(document.createTextNode(node.textContent ?? ''))
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return
    }
    const el = node as Element
    const tag = el.tagName.toLowerCase()
    if (DROP_ENTIRELY_TAGS.has(tag)) {
      return
    }
    if (!SAFE_HTML_TAGS.has(tag)) {
      for (const child of Array.from(el.childNodes)) {
        walk(child, target)
      }
      return
    }
    const clean = document.createElement(tag)
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase()
      const val = attr.value.trim()
      if (name === 'href' && tag === 'a') {
        const lower = val.toLowerCase()
        if (lower.startsWith('https://') || lower.startsWith('http://') || lower.startsWith('mailto:')) {
          clean.setAttribute('href', '#')
          clean.setAttribute('data-external-href', val)
          clean.classList.add('md-link')
        }
        continue
      }
      if (name === 'src' && tag === 'img') {
        if (/^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[a-zA-Z0-9+/=\s]+$/i.test(val)) {
          clean.setAttribute('src', val)
        }
        continue
      }
      if (SAFE_ATTRS.has(name)) {
        clean.setAttribute(name, val)
      }
    }
    for (const child of Array.from(el.childNodes)) {
      walk(child, clean)
    }
    target.appendChild(clean)
  }

  for (const child of Array.from(doc.body.childNodes)) {
    walk(child, out)
  }
  return out
}

function createCollapsibleTextBlock(
  htmlContent: string,
  lineCount: number,
  extraClass: string,
  startCollapsed: boolean
): HTMLElement {
  const wrap = document.createElement('div')
  wrap.className = `output-text-wrap ${extraClass}`

  const pre = document.createElement('pre')
  pre.className = 'output-pre'
  pre.innerHTML = htmlContent

  if (lineCount > COLLAPSE_LINE_THRESHOLD) {
    let collapsed = startCollapsed
    const bar = document.createElement('div')
    bar.className = 'output-collapse-bar'

    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'output-collapse-btn'

    const sync = () => {
      pre.classList.toggle('is-collapsed', collapsed)
      btn.textContent = collapsed
        ? `Show full output (${lineCount} lines)`
        : `Collapse output (${lineCount} lines)`
    }
    btn.addEventListener('click', () => {
      collapsed = !collapsed
      sync()
    })
    sync()
    bar.appendChild(btn)
    wrap.appendChild(pre)
    wrap.appendChild(bar)
  } else {
    wrap.appendChild(pre)
  }

  return wrap
}

function encodeBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str)
  let bin = ''
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i])
  }
  return btoa(bin)
}

function renderMimeBundle(data: MimeBundle, startCollapsed: boolean): HTMLElement {
  const container = document.createElement('div')
  container.className = 'output-rich'

  const rasterMimes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
  for (const mime of rasterMimes) {
    if (mime in data) {
      const b64 = asText(data[mime]).replace(/\s+/g, '')
      const img = document.createElement('img')
      img.className = 'output-image'
      img.src = `data:${mime};base64,${b64}`
      img.alt = 'Notebook output image'
      container.appendChild(img)
      return container
    }
  }

  if ('image/svg+xml' in data) {
    const svgText = asText(data['image/svg+xml'])
    const img = document.createElement('img')
    img.className = 'output-image'
    img.src = `data:image/svg+xml;base64,${encodeBase64Utf8(svgText)}`
    img.alt = 'Notebook SVG output'
    container.appendChild(img)
    return container
  }

  if ('text/html' in data) {
    const htmlDiv = document.createElement('div')
    htmlDiv.className = 'output-html'
    htmlDiv.appendChild(sanitizeHtmlToFragment(asText(data['text/html'])))
    container.appendChild(htmlDiv)
    return container
  }

  if ('application/json' in data) {
    const rawJson =
      typeof data['application/json'] === 'string'
        ? data['application/json']
        : JSON.stringify(data['application/json'], null, 2)
    const lines = rawJson.split('\n').length
    const block = createCollapsibleTextBlock(
      highlightCode(rawJson, 'json'),
      lines,
      'output-json',
      startCollapsed
    )
    container.appendChild(block)
    return container
  }

  if ('text/markdown' in data) {
    const mdDiv = document.createElement('div')
    mdDiv.className = 'output-markdown md-body'
    mdDiv.innerHTML = renderMarkdownToHtml(asText(data['text/markdown']))
    container.appendChild(mdDiv)
    return container
  }

  if ('text/plain' in data) {
    const text = asText(data['text/plain'])
    const html = renderAnsiToHtml(text)
    const lines = html.split('\n').length
    container.appendChild(createCollapsibleTextBlock(html, lines, 'output-plain', startCollapsed))
    return container
  }

  const keys = Object.keys(data)
  const fallback = document.createElement('div')
  fallback.className = 'output-unsupported'
  fallback.textContent = keys.length > 0 ? `Unsupported output MIME types: ${keys.join(', ')}` : 'Empty output'
  container.appendChild(fallback)
  return container
}

/** Renders one Jupyter cell output entry into a DOM element. */
export function renderOutputElement(output: NotebookOutput, startCollapsed = false): HTMLElement {
  const row = document.createElement('div')
  row.className = 'cell-output-item'

  if (output.output_type === 'stream') {
    const streamOut = output as StreamOutput
    const streamName = streamOut.name === 'stderr' ? 'stderr' : 'stdout'
    row.classList.add(`output-stream-${streamName}`)
    const rawText = joinSource(streamOut.text)
    const html = renderAnsiToHtml(rawText)
    const lines = html.split('\n').length
    row.appendChild(
      createCollapsibleTextBlock(html, lines, `output-stream-${streamName}`, startCollapsed)
    )
    return row
  }

  if (output.output_type === 'execute_result' || output.output_type === 'display_data') {
    const rich = output as RichOutput
    if (rich.data && typeof rich.data === 'object') {
      row.appendChild(renderMimeBundle(rich.data, startCollapsed))
    }
    return row
  }

  if (output.output_type === 'error') {
    const errOut = output as ErrorOutput
    row.classList.add('output-error')
    const header = document.createElement('div')
    header.className = 'output-error-header'
    header.textContent = `${errOut.ename || 'Error'}${errOut.evalue ? `: ${errOut.evalue}` : ''}`
    row.appendChild(header)

    if (Array.isArray(errOut.traceback) && errOut.traceback.length > 0) {
      const html = renderAnsiToHtml(errOut.traceback.join('\n'))
      const lines = html.split('\n').length
      row.appendChild(createCollapsibleTextBlock(html, lines, 'output-traceback', startCollapsed))
    }
    return row
  }

  const unknown = document.createElement('pre')
  unknown.className = 'output-pre'
  unknown.textContent = JSON.stringify(output, null, 2)
  row.appendChild(unknown)
  return row
}
