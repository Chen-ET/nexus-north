const {test}=require('node:test')
const assert=require('node:assert/strict')
const crypto=require('node:crypto')
const yaml=require('js-yaml')
const fs=require('node:fs')
const path=require('node:path')
const {publish,uploadPlatform}=require('../scripts/gitee-release.cjs')
const {parseManifest}=require('../dist/gitee-provider')
const payload=Buffer.from('installer fixture')
const sha=crypto.createHash('sha512').update(payload).digest('base64')
const names=['nexus-north-0.2.9-x64-setup.exe','nexus-north-0.2.9-mac-arm64.zip','nexus-north-0.2.9-mac-arm64.dmg','nexus-north-0.2.9-mac-x64.zip','nexus-north-0.2.9-mac-x64.dmg']
const entry=name=>({url:`https://github.com/Chen-ET/nexus-north-releases/releases/download/v0.2.9/${name}`,size:payload.length,sha512:sha})
const documents={'latest.yml':{version:'0.2.9',files:[entry(names[0])]},'latest-mac.yml':{version:'0.2.9',macSigned:false,files:names.slice(1).map(entry)}}

function fixture({missing=false}={}){
  let published
  const attachments=names.filter(name=>!(missing&&name===names[0])).map((name,index)=>({id:index+1,name,size:payload.length,browser_download_url:`https://gitee.com/topdust/nexus-north-releases/releases/download/v0.2.9/${name}`}))
  const assets=[...names,...Object.keys(documents)].map(name=>({name,size:documents[name]?1:payload.length,browser_download_url:`https://github.com/Chen-ET/nexus-north-releases/releases/download/v0.2.9/${name}`}))
  const fetcher=async(input,options={})=>{
    const url=new URL(input)
    if(url.hostname==='api.github.com')return Response.json({tag_name:'v0.2.9',draft:false,prerelease:false,assets})
    if(url.hostname==='github.com')return new Response(documents[url.pathname.split('/').pop()]?yaml.dump(documents[url.pathname.split('/').pop()]):payload)
    if(url.pathname.endsWith('/nexus-north-releases'))return Response.json({private:false,default_branch:'master'})
    if(url.pathname.includes('/releases/tags/'))return Response.json({id:12,tag_name:'v0.2.9',prerelease:true,body:'附件上传中'})
    if(url.pathname.endsWith('/attach_files')&&(!options.method||options.method==='GET'))return Response.json(attachments)
    if(url.pathname.endsWith('/attach_files')&&options.method==='POST')throw Error('本用例不应重新上传已有附件')
    if(url.pathname.endsWith('/releases/12')&&options.method==='PATCH'){published=Object.fromEntries(options.body);return Response.json({id:12})}
    throw Error(`Unexpected ${options.method||'GET'} ${url.pathname}`)
  }
  return{get published(){return published},fetcher}
}

test('Gitee 主分发只在小体积清单合并后发布，附件地址改写为 Gitee',async()=>{
  const previous={token:process.env.GITEE_TOKEN,version:process.env.DESKTOP_RELEASE_VERSION}
  process.env.GITEE_TOKEN='test-credential';process.env.DESKTOP_RELEASE_VERSION='0.2.9'
  try{
    const state=fixture();await publish(state.fetcher)
    assert.equal(state.published.prerelease,'false')
    const manifest=parseManifest(state.published.body)
    assert.equal(manifest.version,'0.2.9')
    for(const file of [...manifest.windows.files,...manifest.mac.files])assert.ok(file.url.startsWith('https://gitee.com/topdust/nexus-north-releases/releases/download/v0.2.9/'))
    assert.equal(manifest.mac.macSigned,false)
    assert.match(state.published.body,/主分发：Gitee/)
  }finally{
    if(previous.token===undefined)delete process.env.GITEE_TOKEN;else process.env.GITEE_TOKEN=previous.token
    if(previous.version===undefined)delete process.env.DESKTOP_RELEASE_VERSION;else process.env.DESKTOP_RELEASE_VERSION=previous.version
  }
})

test('Gitee 平台构建机直接上传本地产物，并拒绝无文件名的下载地址',async()=>{
  const previous={token:process.env.GITEE_TOKEN,version:process.env.DESKTOP_RELEASE_VERSION}
  process.env.GITEE_TOKEN='test-credential';process.env.DESKTOP_RELEASE_VERSION='9.9.9'
  const directory=path.resolve(__dirname,'../release/macos-arm64')
  const files=['nexus-north-9.9.9-mac-arm64.zip','nexus-north-9.9.9-mac-arm64.dmg']
  const binary=Buffer.from('small package fixture')
  fs.mkdirSync(directory,{recursive:true})
  for(const name of files)fs.writeFileSync(path.join(directory,name),binary)
  fs.writeFileSync(path.join(directory,'latest-mac.yml'),yaml.dump({version:'9.9.9',macSigned:false,files:files.map(name=>({url:name,size:binary.length,sha512:crypto.createHash('sha512').update(binary).digest('base64')}))}))
  const uploaded=[]
  const fetcher=async(input,options={})=>{
    const url=new URL(input)
    if(url.pathname.endsWith('/nexus-north-releases'))return Response.json({private:false,default_branch:'master'})
    if(url.pathname.includes('/releases/tags/'))return Response.json({id:22,prerelease:true,body:'pending'})
    if(url.pathname.endsWith('/attach_files')&&(!options.method||options.method==='GET'))return Response.json([])
    if(url.pathname.endsWith('/attach_files')&&options.method==='POST'){
      const file=options.body.get('file');uploaded.push(file.name)
      return Response.json({id:uploaded.length,name:file.name,size:file.size,browser_download_url:`https://gitee.com/topdust/nexus-north-releases/releases/download/v9.9.9/${file.name}`})
    }
    throw Error(`Unexpected ${options.method} ${url.pathname}`)
  }
  try{
    await uploadPlatform('macos-arm64',fetcher)
    assert.deepEqual(uploaded,files)
  }finally{
    fs.rmSync(directory,{recursive:true,force:true})
    if(previous.token===undefined)delete process.env.GITEE_TOKEN;else process.env.GITEE_TOKEN=previous.token
    if(previous.version===undefined)delete process.env.DESKTOP_RELEASE_VERSION;else process.env.DESKTOP_RELEASE_VERSION=previous.version
  }
})

test('Gitee 缺少附件时不能发布正式版本',async()=>{
  const previous={token:process.env.GITEE_TOKEN,version:process.env.DESKTOP_RELEASE_VERSION}
  process.env.GITEE_TOKEN='test-credential';process.env.DESKTOP_RELEASE_VERSION='0.2.9'
  try{
    const state=fixture({missing:true})
    const fetcher=async(input,options)=>{
      const url=new URL(input)
      if(url.pathname.endsWith('/attach_files')&&options.method==='POST')throw Error('upload rejected')
      return state.fetcher(input,options)
    }
    await assert.rejects(publish(fetcher),/upload rejected|长度|SHA|附件/)
    assert.equal(state.published,undefined)
  }finally{
    if(previous.token===undefined)delete process.env.GITEE_TOKEN;else process.env.GITEE_TOKEN=previous.token
    if(previous.version===undefined)delete process.env.DESKTOP_RELEASE_VERSION;else process.env.DESKTOP_RELEASE_VERSION=previous.version
  }
})