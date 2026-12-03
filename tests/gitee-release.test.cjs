const {test}=require('node:test')
const assert=require('node:assert/strict')
const crypto=require('node:crypto')
const fs=require('node:fs')
const path=require('node:path')
const yaml=require('js-yaml')
const {publishWindows,uploadWindows,parseManifest}=require('../scripts/gitee-release.cjs')
const {parseManifest:parseClientManifest}=require('../dist/gitee-provider')
const payload=Buffer.from('windows installer fixture')
const sha=crypto.createHash('sha512').update(payload).digest('base64')
const version='9.9.9'
const name=`nexus-north-${version}-x64-setup.exe`
const releaseFile=path.resolve(__dirname,'../release/latest.yml')
let previousMetadata
function fixture(){
  const attachments=[]
  let published
  const fetcher=async(input,options={})=>{
    const url=new URL(input)
    if(url.pathname.endsWith('/nexus-north-releases'))return Response.json({private:false,default_branch:'master'})
    if(url.pathname.includes('/releases/tags/'))return Response.json({id:22,tag_name:`v${version}`,prerelease:true,body:'上传中'})
    if(url.pathname.endsWith('/attach_files')&&(!options.method||options.method==='GET'))return Response.json(attachments)
    if(url.pathname.endsWith('/attach_files')&&options.method==='POST'){
      const file=options.body.get('file')
      attachments.push({id:attachments.length+1,name:file.name,size:file.size,browser_download_url:`https://gitee.com/topdust/nexus-north-releases/releases/download/v${version}/${file.name}`})
      return Response.json(attachments.at(-1))
    }
    if(url.pathname.endsWith('/releases/22')&&options.method==='PATCH'){published=Object.fromEntries(options.body);return Response.json({id:22})}
    throw Error(`Unexpected ${options.method||'GET'} ${url.pathname}`)
  }
  return{attachments,get published(){return published},fetcher}
}
test('Windows 只在 Gitee 构建发布，发布清单仅包含 Gitee 安装包',async()=>{
  const previousToken=process.env.GITEE_TOKEN;process.env.GITEE_TOKEN='test-credential'
  if(fs.existsSync(releaseFile))previousMetadata=fs.readFileSync(releaseFile)
  fs.mkdirSync(path.dirname(releaseFile),{recursive:true})
  fs.writeFileSync(path.join(path.dirname(releaseFile),name),payload)
  fs.writeFileSync(releaseFile,yaml.dump({version,files:[{url:name,size:payload.length,sha512:sha}],path:name,sha512:sha,releaseDate:new Date().toISOString()}))
  try{
    const state=fixture()
    await uploadWindows(version,state.fetcher)
    assert.equal(state.attachments.length,1)
    await publishWindows(version,state.fetcher)
    assert.equal(state.published.prerelease,'false')
    const manifest=parseManifest(state.published.body)
    assert.equal(manifest.version,version)
    assert.equal(manifest.windows.files.length,1)
    assert.match(manifest.windows.files[0].url,/^https:\/\/gitee\.com\/topdust\/nexus-north-releases\/releases\/download\//)
    assert.equal(manifest.mac,undefined)
    assert.deepEqual(parseClientManifest(state.published.body),manifest)
    assert.match(state.published.body,/macOS 由 GitHub 独立发布/)
  }finally{
    fs.rmSync(path.join(path.dirname(releaseFile),name),{force:true})
    if(previousMetadata)fs.writeFileSync(releaseFile,previousMetadata);else fs.rmSync(releaseFile,{force:true})
    if(previousToken===undefined)delete process.env.GITEE_TOKEN;else process.env.GITEE_TOKEN=previousToken
  }
})
test('Gitee 清单拒绝非 Gitee 地址和 macOS 内容',()=>{
  const encode=value=>`<!-- nexus-update-v1:${Buffer.from(JSON.stringify(value)).toString('base64')} -->`
  const windows={version,files:[{url:`https://gitee.com/topdust/nexus-north-releases/releases/download/v${version}/${name}`,size:payload.length,sha512:sha}]}
  assert.equal(parseManifest(encode({version,windows})).version,version)
  assert.throws(()=>parseManifest(encode({version,windows:{...windows,files:[{...windows.files[0],url:'https://evil.example/file.exe'}]}})),/地址无效/)
  assert.throws(()=>parseManifest(encode({version})),/格式错误/)
})