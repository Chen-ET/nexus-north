const {test}=require('node:test')
const assert=require('node:assert/strict')
const {GiteeProvider,MANIFEST_START}=require('../dist/gitee-provider')
const sha=Buffer.alloc(64,5).toString('base64')
const windows=version=>({version,files:[{url:`https://gitee.com/topdust/nexus-north-releases/releases/download/v${version}/nexus-north-${version}-x64-setup.exe`,size:100,sha512:sha}]})
test('Gitee 只向 Windows 提供已完成正式版本',async()=>{
  const body=version=>`${MANIFEST_START}${Buffer.from(JSON.stringify({version,windows:windows(version)})).toString('base64')} -->`
  const provider=new GiteeProvider({repository:'topdust/nexus-north-releases'}, {}, {platform:'win32',isUseMultipleRangeRequest:false,executor:{}})
  provider.httpRequest=async()=>JSON.stringify([
    {tag_name:'v0.3.0',body:'上传中',prerelease:false},
    {tag_name:'v0.2.9',body:body('0.2.9'),prerelease:false},
    {tag_name:'v0.4.0',body:body('0.4.0'),prerelease:true}
  ])
  const info=await provider.getLatestVersion()
  assert.equal(info.version,'0.2.9')
  assert.equal(provider.resolveFiles(info)[0].url.hostname,'gitee.com')
  const mac=new GiteeProvider({repository:'topdust/nexus-north-releases'}, {}, {platform:'darwin',isUseMultipleRangeRequest:false,executor:{}})
  mac.httpRequest=provider.httpRequest
  await assert.rejects(mac.getLatestVersion(),/仅用于 Windows/)
})