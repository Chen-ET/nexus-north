const { test } = require('node:test')
const assert = require('node:assert/strict')
const { isPreviewableMediaUrl } = require('../../dist/main/features/media-preview.js')

test('附件图片链接直接用应用内预览，包括其他域名的 OSS 地址', () => {
  assert.equal(isPreviewableMediaUrl('https://oss.yibeishipinkeji.xyz:16009/20261206/a.jpg'), true)
  assert.equal(isPreviewableMediaUrl('https://cdn.test/a.png?x=1&y=2'), true)
  assert.equal(isPreviewableMediaUrl('https://cdn.test/a.webp'), true)
  assert.equal(isPreviewableMediaUrl('https://cdn.test/a.svg'), true)
  assert.equal(isPreviewableMediaUrl('http://192.168.1.10/a.JPEG'), true)
})

test('普通页面、下载链接和非图片地址仍按外部链接处理', () => {
  for (const url of [
    'https://example.test/page',
    'https://example.test/index.html',
    'https://example.test/file.zip',
    'mailto:a@b.c',
    'file:///C:/secret.png',
    'javascript:alert(1)',
    'https://user:pass@cdn.test/a.png',
    '',
    'not a url'
  ]) assert.equal(isPreviewableMediaUrl(url), false, url)
})

test('data 图片地址受长度限制，避免把超大内容塞进窗口', () => {
  assert.equal(isPreviewableMediaUrl('data:image/png;base64,iVBORw0KGgo='), true)
  assert.equal(isPreviewableMediaUrl('data:text/html;base64,PHNjcmlwdD4='), false)
  assert.equal(isPreviewableMediaUrl(`data:image/png;base64,${'A'.repeat(2_000_001)}`), false)
})