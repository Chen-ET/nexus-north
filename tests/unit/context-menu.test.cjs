const { test } = require('node:test')
const assert = require('node:assert/strict')
const { buildPageContextMenu } = require('../../dist/main/features/context-menu.js')

const base = { isEditable: false, selectionText: '', linkURL: '', mediaType: 'none', srcURL: '', pageURL: '' }
// 业务站点页面：地址会随 SPA 路由变化。
const workbench = { ...base, pageURL: 'https://yibei.yibeishipinkeji.xyz:30443/#/order/allorders' }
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

test('业务页面始终提供复制当前网页链接和在外部浏览器打开', () => {
  const pageActions = ['copy-page-url', 'open-external', 'reload']
  assert.deepEqual(actions(buildPageContextMenu(workbench)), pageActions)
  assert.deepEqual(actions(buildPageContextMenu({ ...workbench, isEditable: true })),
    ['cut', 'copy', 'paste', 'select-all', ...pageActions])
  assert.deepEqual(actions(buildPageContextMenu({ ...workbench, linkURL: 'https://example.test/page' })),
    ['open-link', 'copy-link', ...pageActions])
  assert.deepEqual(actions(buildPageContextMenu({ ...workbench, selectionText: '已选中的文字' })),
    ['copy', ...pageActions])
  const labels = buildPageContextMenu(workbench)
    .filter(item => item.action === 'copy-page-url' || item.action === 'open-external')
    .map(item => item.label)
  assert.deepEqual(labels, ['复制当前网页链接', '在外部浏览器打开'])
})

test('图片上的链接会合并两组操作，空白区域只提供刷新', () => {
  const combined = actions(buildPageContextMenu({ ...base, mediaType: 'image', srcURL: 'https://cdn.test/a.png', linkURL: 'https://example.test/page' }))
  assert.deepEqual(combined, ['open-image', 'save-image', 'copy-image', 'copy-image-link', 'open-link', 'copy-link', 'reload'])
  const combinedPage = actions(buildPageContextMenu({ ...workbench, mediaType: 'image', srcURL: 'https://cdn.test/a.png', linkURL: 'https://example.test/page' }))
  assert.deepEqual(combinedPage, ['open-image', 'save-image', 'copy-image', 'copy-image-link', 'open-link', 'copy-link', 'copy-page-url', 'open-external', 'reload'])
  assert.deepEqual(actions(buildPageContextMenu(base)), ['reload'])
})

test('desktop:// 本地页不提供页面链接操作', () => {
  for (const pageURL of ['desktop://home/', 'desktop://media/?url=https%3A%2F%2Fcdn.test%2Fa.png', 'desktop://offline/', 'about:blank']) {
    assert.deepEqual(actions(buildPageContextMenu({ ...base, pageURL })), ['reload'])
  }
})

test('菜单位置合法：分隔项不放在首位，也不重复结尾', () => {
  for (const context of [
    base,
    workbench,
    { ...base, mediaType: 'image', srcURL: 'https://cdn.test/a.png' },
    { ...workbench, mediaType: 'image', srcURL: 'https://cdn.test/a.png' },
    { ...base, isEditable: true },
    { ...workbench, isEditable: true },
    { ...base, linkURL: 'https://example.test/' },
    { ...workbench, linkURL: 'https://example.test/' },
    { ...base, selectionText: 'x' },
    { ...workbench, selectionText: 'x' }
  ]) {
    const items = buildPageContextMenu(context)
    assert.ok(!items[0].separator, '首项不能是分隔线')
    assert.ok(!items[items.length - 1].separator, '末项不能是分隔线')
    for (let index = 1; index < items.length; index++) assert.ok(!(items[index].separator && items[index - 1].separator), '不能连续分隔线')
  }
})