const {test}=require('node:test')
const assert=require('node:assert/strict')
const yaml=require('js-yaml')
const {MirrorProvider}=require('../../dist/main/updates/mirror-provider')
const repository='Chen-ET/nexus-north-releases'
const sha=Buffer.alloc(64,7).toString('base64')
const file=version=>({url:`https://ghfast.top/https://github.com/${repository}/releases/download/v${version}/nexus-north-${version}-x64-setup.exe`,sha512:sha,size:100})
function provider(platform,feedUrl,prefix){
  return new MirrorProvider({feedUrl,prefix},{},{platform,isUseMultipleRangeRequest:false,executor:{}})
}
test('按用户选择的镜像重写安装包地址，官方源恢复 GitHub 地址',async()=>{
  const version='0.2.27'
  const raw=yaml.dump({version,files:[file(version)]})
  const proxied=provider('win32',`https://gh-proxy.com/https://github.com/${repository}/releases/latest/download/`,'https://gh-proxy.com/')
  let requested
  proxied.httpRequest=async url=>{requested=url.href;return raw}
  const info=await proxied.getLatestVersion()
  assert.match(requested,/^https:\/\/gh-proxy\.com\/https:\/\/github\.com\//)
  assert.equal(info.files[0].url,`https://gh-proxy.com/https://github.com/${repository}/releases/download/v${version}/nexus-north-${version}-x64-setup.exe`)
  assert.equal(proxied.resolveFiles(info)[0].url.hostname,'gh-proxy.com')
  const official=provider('win32',`https://github.com/${repository}/releases/latest/download/`,'')
  official.httpRequest=async()=>raw
  const officialInfo=await official.getLatestVersion()
  assert.equal(officialInfo.files[0].url,`https://github.com/${repository}/releases/download/v${version}/nexus-north-${version}-x64-setup.exe`)
})
test('macOS 读取 latest-mac.yml，非法地址被拒绝',async()=>{
  const mac=provider('darwin','https://ghfast.top/https://github.com/x/y/releases/latest/download/','https://ghfast.top/')
  let requested
  mac.httpRequest=async url=>{requested=url.pathname;return yaml.dump({version:'1.2.3',files:[{url:'https://github.com/x/y/releases/download/v1.2.3/a.dmg',sha512:sha,size:1}]})}
  await mac.getLatestVersion()
  assert.match(requested,/latest-mac\.yml$/)
  assert.throws(()=>provider('win32','http://example.com/',''),/HTTPS/)
})
