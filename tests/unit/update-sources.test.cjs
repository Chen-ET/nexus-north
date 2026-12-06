const {test}=require('node:test')
const assert=require('node:assert/strict')
const {buildUpdateSources,fastestSource,parseUpdateVersion}=require('../../dist/main/updates/update-sources')
const {readPreferences,writePreferences}=require('../../dist/main/core/preferences')
const {mkdtempSync,rmSync}=require('node:fs')
const {tmpdir}=require('node:os')
const path=require('node:path')
const repo='Chen-ET/nexus-north-releases'
test('更新源保持镜像顺序，GitHub 官方固定最后，并解析清单版本',()=>{
  const sources=buildUpdateSources(repo,[
    {id:'ghfast',label:'ghfast',prefix:'https://ghfast.top/'},
    {id:'gh-proxy',label:'proxy',prefix:'https://gh-proxy.com/'},
    {id:'bad',label:'bad',prefix:'http://insecure/'}
  ])
  assert.deepEqual(sources.map(source=>source.id),['ghfast','gh-proxy','github'])
  assert.equal(sources.at(-1).official,true)
  assert.equal(sources[0].feed,`https://ghfast.top/https://github.com/${repo}/releases/latest/download/`)
  assert.equal(parseUpdateVersion("version: '0.2.27'\nfiles:\n"),'0.2.27')
  const fastest=fastestSource([
    {id:'a',label:'a',official:false,feed:'https://a/',ok:true,latencyMs:900},
    {id:'b',label:'b',official:false,feed:'https://b/',ok:true,latencyMs:220},
    {id:'github',label:'GitHub',official:true,feed:'https://github.com/',ok:true,latencyMs:100},
    {id:'c',label:'c',official:false,feed:'https://c/',ok:false,latencyMs:20}
  ])
  assert.equal(fastest.id,'github')
})
test('更新源模式和手动选择持久化，损坏值被忽略',()=>{
  const directory=mkdtempSync(path.join(tmpdir(),'nexus-prefs-'))
  const file=path.join(directory,'preferences.json')
  try{
    writePreferences(file,{updateSourceMode:'manual',updateSourceId:'gh-proxy'})
    assert.deepEqual(readPreferences(file),{updateSourceMode:'manual',updateSourceId:'gh-proxy'})
    writePreferences(file,{updateSourceMode:'invalid',updateSourceId:'../bad'})
    assert.deepEqual(readPreferences(file),{})
    writePreferences(file,{ignoredUpdateVersion:'0.2.64'})
    assert.equal(readPreferences(file).ignoredUpdateVersion,'0.2.64')
    writePreferences(file,{ignoredUpdateVersion:'../0.2.64'})
    assert.equal(readPreferences(file).ignoredUpdateVersion,undefined)
  }finally{rmSync(directory,{recursive:true,force:true})}
})
