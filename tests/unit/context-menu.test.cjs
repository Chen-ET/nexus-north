const { test } = require('node:test')
const assert = require('node:assert/strict')
const { buildPageContextMenu } = require('../../dist/main/features/context-menu.js')

const base = { isEditable: false, selectionText: '', linkURL: '', mediaType: 'none', srcURL: '' }
const actions = items => items.filter(item => item.action).map(item => item.action)

test('图片右键提供打开、另存为、复制图像和复制链接', () => {
  const items = buildPageContextMenu({ ...base, mediaType: 'image', srcURL: 'https://cdn.test/a.png' })
  assert.deepEqual(actions(items), ['open-image', 'save-image', 'copy-image', 'copy-image-link', 'reload'])
  assert.equal(items.find(item => item.action === 'save-image').label, '将图像另存为…')
})

test('链接、选中文本和可编辑区域各有对应操作', () => {
  assert.deepEqual(actions(buildPageContextMenu({ ...base, linkURL: 'https://example.test/page' })),
    ['open-link', 'copy-link', 'reload'])
  assert.deepEqual(actions(buildPageContextMenu({ ...base, selectionText: '已选中的文字' })), ['copy', 'reload'])
  assert.deepEqual(actions(buildPageContextMenu({ ...base, isEditable: true, selectionText: 'abc' })),
    ['cut', 'copy', 'paste', 'select-all', 'reload'])
})

test('图片上的链接会合并两组操作，空白区域只提供刷新', () => {
  const combined = actions(buildPageContextMenu({ ...base, mediaType: 'image', srcURL: 'https://cdn.test/a.png', linkURL: 'https://example.test/page' }))
  assert.deepEqual(combined, ['open-image', 'save-image', 'copy-image', 'copy-image-link', 'open-link', 'copy-link', 'reload'])
  assert.deepEqual(actions(buildPageContextMenu(base)), ['reload'])
})

test('菜单位置合法：分隔项不放在首位，也不重复结尾', () => {
  for (const context of [
    base,
    { ...base, mediaType: 'image', srcURL: 'https://cdn.test/a.png' },
    { ...base, isEditable: true },
    { ...base, linkURL: 'https://example.test/' },
    { ...base, selectionText: 'x' }
  ]) {
    const items = buildPageContextMenu(context)
    assert.ok(!items[0].separator, '首项不能是分隔线')
    assert.ok(!items[items.length - 1].separator, '末项不能是分隔线')
    for (let index = 1; index < items.length; index++) assert.ok(!(items[index].separator && items[index - 1].separator), '不能连续分隔线')
  }
})