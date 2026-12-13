import { assert, test } from 'orca/testing'
import { renderMarkdownToHtml } from './markdown'

test('renders headings, lists, emphasis, code fences, and tables', () => {
  const md = [
    '# Heading 1',
    '',
    'Hello **bold** and *italic* and `inline()`.',
    '',
    '- [x] Done item',
    '- [ ] Open item',
    '',
    '| Col A | Col B |',
    '| --- | --- |',
    '| 1 | 2 |',
    '',
    '```python',
    'def run():',
    '  return 42',
    '```'
  ].join('\n')

  const html = renderMarkdownToHtml(md)
  assert.ok(html.includes('<h1 class="md-h md-h1">Heading 1</h1>'))
  assert.ok(html.includes('<strong>bold</strong>'))
  assert.ok(html.includes('<em>italic</em>'))
  assert.ok(html.includes('<code class="md-inline-code">inline()</code>'))
  assert.ok(html.includes('checked'))
  assert.ok(html.includes('<table class="md-table">'))
  assert.ok(html.includes('<span class="tok-keyword">def</span>'))
})

test('neutralizes raw HTML and unsafe link protocols while preserving external links', () => {
  const md = [
    '<script>alert(1)</script>',
    '[Click](https://example.com)',
    '[Bad](javascript:alert(1))'
  ].join('\n\n')

  const html = renderMarkdownToHtml(md)
  assert.equal(html.includes('<script>'), false)
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
  assert.ok(html.includes('data-external-href="https://example.com"'))
  assert.equal(html.includes('javascript:'), false)
})

test('resolves attachment: images from cell attachments and blocks remote image fetches', () => {
  const md = '![chart](attachment:plot.png) ![remote](https://example.com/a.png)'
  const html = renderMarkdownToHtml(md, {
    'plot.png': { 'image/png': 'iVBORw0KGgo=' }
  })
  assert.ok(html.includes('src="data:image/png;base64,iVBORw0KGgo="'))
  assert.ok(html.includes('[Image: remote]'))
  assert.equal(html.includes('https://example.com/a.png'), false)
})
