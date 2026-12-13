import { assert, test } from 'orca/testing'
import { renderAnsiToHtml, stripAnsi } from './ansi'

test('renders SGR color codes and resets safely', () => {
  const raw = '\u001b[32m[INFO]\u001b[0m Starting <server> & "ui"'
  const html = renderAnsiToHtml(raw)
  assert.equal(
    html,
    '<span class="ansi-fg-green">[INFO]</span> Starting &lt;server&gt; &amp; &quot;ui&quot;'
  )
})

test('handles Colab spinner carriage return and CSI G/K line overwrites', () => {
  const raw =
    '⠙\u001b[1G\u001b[0K⠹\u001b[1G\u001b[0K⠸\u001b[1G\u001b[0K\nadded 22 packages in 2s\n'
  const plain = stripAnsi(raw)
  assert.equal(plain, '\nadded 22 packages in 2s\n')
})

test('handles carriage return overwrite on progress lines', () => {
  const raw = 'downloading 10%\rdownloading 100%\ndone'
  assert.equal(stripAnsi(raw), 'downloading 100%\ndone')
})

test('escapes injected script tags in ANSI stream', () => {
  const raw = '\u001b[31m<script>alert(1)</script>\u001b[0m'
  const html = renderAnsiToHtml(raw)
  assert.equal(html.includes('<script>'), false)
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
})
