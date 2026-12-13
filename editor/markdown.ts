import { escapeHtml } from './ansi'
import { highlightCode } from './highlight'

export type MarkdownAttachments = Record<string, Record<string, unknown>>

function isSafeExternalUrl(url: string): boolean {
  const lower = url.trim().toLowerCase()
  return lower.startsWith('https://') || lower.startsWith('http://') || lower.startsWith('mailto:')
}

function resolveAttachmentUri(name: string, attachments?: MarkdownAttachments): string | null {
  if (!attachments) return null
  const entry = attachments[name]
  if (!entry || typeof entry !== 'object') return null
  const allowedMimes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml']
  for (const mime of allowedMimes) {
    const raw = entry[mime]
    if (typeof raw === 'string' && raw.trim().length > 0) {
      return `data:${mime};base64,${raw.replace(/\s+/g, '')}`
    }
    if (Array.isArray(raw)) {
      return `data:${mime};base64,${raw.join('').replace(/\s+/g, '')}`
    }
  }
  return null
}

function isSafeDataImage(url: string): boolean {
  return /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[a-zA-Z0-9+/=\s]+$/i.test(url.trim())
}

function renderInline(raw: string, attachments?: MarkdownAttachments): string {
  // Stash inline code spans first so formatting inside backticks is untouched
  const codePlaceholders: string[] = []
  let text = raw.replace(/`([^`\n]+)`/g, (_m, code: string) => {
    const idx = codePlaceholders.length
    codePlaceholders.push(`<code class="md-inline-code">${escapeHtml(code)}</code>`)
    return `\u0000CODE${idx}\u0000`
  })

  // Stash images and links before escaping the rest of the text
  const linkPlaceholders: string[] = []
  text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_m, alt: string, src: string) => {
    const idx = linkPlaceholders.length
    const safeAlt = escapeHtml(alt)
    if (src.startsWith('attachment:')) {
      const dataUri = resolveAttachmentUri(src.slice('attachment:'.length), attachments)
      if (dataUri) {
        linkPlaceholders.push(`<img class="md-image" src="${escapeHtml(dataUri)}" alt="${safeAlt}" />`)
        return `\u0000LINK${idx}\u0000`
      }
    } else if (isSafeDataImage(src)) {
      linkPlaceholders.push(`<img class="md-image" src="${escapeHtml(src.trim())}" alt="${safeAlt}" />`)
      return `\u0000LINK${idx}\u0000`
    }
    const label = alt ? `Image: ${safeAlt}` : 'External image'
    linkPlaceholders.push(`<span class="md-blocked-img">[${label}]</span>`)
    return `\u0000LINK${idx}\u0000`
  })

  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_m, label: string, href: string) => {
    const idx = linkPlaceholders.length
    const safeLabel = escapeHtml(label)
    if (isSafeExternalUrl(href)) {
      const safeHref = escapeHtml(href.trim())
      linkPlaceholders.push(
        `<a href="#" class="md-link" data-external-href="${safeHref}" title="${safeHref}">${safeLabel}</a>`
      )
    } else {
      linkPlaceholders.push(`<span class="md-link-disabled">${safeLabel}</span>`)
    }
    return `\u0000LINK${idx}\u0000`
  })

  // Escape raw HTML in the remaining text
  let escaped = escapeHtml(text)

  // Bold, italic, strikethrough
  escaped = escaped.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  escaped = escaped.replace(/__([^_]+)__/g, '<strong>$1</strong>')
  escaped = escaped.replace(/~~([^~]+)~~/g, '<del>$1</del>')
  escaped = escaped.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>')
  escaped = escaped.replace(/(?<!\w)_([^_\n]+)_(?!\w)/g, '<em>$1</em>')

  // Restore placeholders
  escaped = escaped.replace(/\u0000LINK(\d+)\u0000/g, (_m, idx: string) => linkPlaceholders[Number(idx)] ?? '')
  escaped = escaped.replace(/\u0000CODE(\d+)\u0000/g, (_m, idx: string) => codePlaceholders[Number(idx)] ?? '')

  return escaped
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed.includes('|')) return false
  const cells = trimmed.replace(/^\|/, '').replace(/\|$/, '').split('|')
  return cells.length > 0 && cells.every((c) => /^\s*:?-{3,}:?\s*$/.test(c))
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim())
}

/** Renders Markdown text into sanitized HTML suitable for untrusted notebooks. */
export function renderMarkdownToHtml(source: string, attachments?: MarkdownAttachments): string {
  const lines = source.replace(/\r\n/g, '\n').split('\n')
  const html: string[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()

    if (trimmed === '') {
      i++
      continue
    }

    // Fenced code block
    const fenceMatch = /^(`{3,}|~{3,})\s*([a-zA-Z0-9_+-]*)\s*$/.exec(trimmed)
    if (fenceMatch) {
      const fence = fenceMatch[1]
      const lang = fenceMatch[2] || 'plain'
      const codeLines: string[] = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith(fence[0].repeat(fence.length))) {
        codeLines.push(lines[i])
        i++
      }
      if (i < lines.length) i++
      const highlighted = highlightCode(codeLines.join('\n'), lang)
      html.push(
        `<pre class="md-pre"><code class="md-code" data-lang="${escapeHtml(lang)}">${highlighted}</code></pre>`
      )
      continue
    }

    // Horizontal rule
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      html.push('<hr class="md-hr" />')
      i++
      continue
    }

    // Heading
    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(trimmed)
    if (headingMatch) {
      const level = headingMatch[1].length
      const content = renderInline(headingMatch[2].replace(/\s+#+\s*$/, ''), attachments)
      html.push(`<h${level} class="md-h md-h${level}">${content}</h${level}>`)
      i++
      continue
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = []
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''))
        i++
      }
      html.push(
        `<blockquote class="md-blockquote">${renderMarkdownToHtml(quoteLines.join('\n'), attachments)}</blockquote>`
      )
      continue
    }

    // Table
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]))
        i++
      }
      const headHtml = headers
        .map((h) => `<th>${renderInline(h, attachments)}</th>`)
        .join('')
      const bodyHtml = rows
        .map(
          (row) =>
            `<tr>${headers
              .map((_, colIdx) => `<td>${renderInline(row[colIdx] ?? '', attachments)}</td>`)
              .join('')}</tr>`
        )
        .join('')
      html.push(
        `<div class="md-table-wrap"><table class="md-table"><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></div>`
      )
      continue
    }

    // Unordered or ordered list
    const ulMatch = /^\s*[-*+]\s+(.*)$/.exec(line)
    const olMatch = /^\s*\d+[.)]\s+(.*)$/.exec(line)
    if (ulMatch || olMatch) {
      const isOrdered = Boolean(olMatch)
      const tag = isOrdered ? 'ol' : 'ul'
      const items: string[] = []
      while (i < lines.length) {
        const cur = lines[i]
        const m = isOrdered
          ? /^\s*\d+[.)]\s+(.*)$/.exec(cur)
          : /^\s*[-*+]\s+(.*)$/.exec(cur)
        if (!m) break
        let body = m[1]
        const taskMatch = /^\[( |x|X)\]\s+(.*)$/.exec(body)
        if (taskMatch && !isOrdered) {
          const checked = taskMatch[1].toLowerCase() === 'x'
          body = taskMatch[2]
          items.push(
            `<li class="md-task-item"><input type="checkbox" disabled ${checked ? 'checked' : ''} /> <span>${renderInline(body, attachments)}</span></li>`
          )
        } else {
          items.push(`<li>${renderInline(body, attachments)}</li>`)
        }
        i++
      }
      html.push(`<${tag} class="md-list md-${tag}">${items.join('')}</${tag}>`)
      continue
    }

    // Paragraph (collect contiguous plain lines)
    const paraLines: string[] = []
    while (i < lines.length) {
      const cur = lines[i]
      const curTrim = cur.trim()
      if (
        curTrim === '' ||
        curTrim.startsWith('#') ||
        curTrim.startsWith('>') ||
        /^(`{3,}|~{3,})/.test(curTrim) ||
        /^(?:-{3,}|\*{3,}|_{3,})$/.test(curTrim) ||
        /^\s*[-*+]\s+/.test(cur) ||
        /^\s*\d+[.)]\s+/.test(cur)
      ) {
        break
      }
      paraLines.push(curTrim)
      i++
    }
    if (paraLines.length > 0) {
      html.push(`<p class="md-p">${renderInline(paraLines.join(' '), attachments)}</p>`)
    } else {
      i++
    }
  }

  return html.join('\n')
}
