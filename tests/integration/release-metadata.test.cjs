const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createVersion, mergeMetadata } = require('../../scripts/release-metadata.cjs')
test('每次 workflow 使用更高的稳定版本，拒绝无效版本与空版本', () => {
  assert.equal(createVersion('0.1.7', 5, ''), '0.1.12')
  assert.equal(createVersion('0.1.7', 6, ''), '0.1.13')
  assert.equal(createVersion('0.1.7', 6, '0.2.0'), '0.2.0')
  assert.throws(() => createVersion('0.1.7', 6, 'bad'))
})
test('合并 Mac 更新元数据并固定到不可变版本下载地址', () => {
  const metadata = arch => ({ version: '0.1.12', files: [{ url: `nexus-north-0.1.12-mac-${arch}.zip`, sha512: 'hash', size: 100 }], path: `nexus-north-0.1.12-mac-${arch}.zip`, sha512: 'hash' })
  const merged = mergeMetadata([metadata('arm64'), metadata('x64')], '0.1.12', 'Chen-ET/nexus-north-releases')
  assert.equal(merged.files.length, 2)
  assert.ok(merged.files.every(file => file.url.startsWith('https://github.com/Chen-ET/nexus-north-releases/releases/download/v0.1.12/')))
  assert.ok(merged.path.includes('x64'))
  assert.throws(() => mergeMetadata([{ ...metadata('arm64'), version: '0.1.11' }], '0.1.12', 'Chen-ET/nexus-north-releases'))
  assert.throws(() => mergeMetadata([{ version: '0.1.12', files: [{ url: '../escape.zip', sha512: 'x', size: 1 }] }], '0.1.12', 'Chen-ET/nexus-north-releases'))
})

