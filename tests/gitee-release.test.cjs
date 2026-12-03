const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const yaml = require('js-yaml')
const { publishGitee } = require('../scripts/gitee-release.cjs')
const { parseManifest } = require('../dist/gitee-provider')

test('Gitee 附件全部回读验证后才发布，失败时不标记为正式版本', async () => {
  const previous = { token:process.env.GITEE_TOKEN, version:process.env.DESKTOP_RELEASE_VERSION }
  process.env.GITEE_TOKEN = 'test-credential'; process.env.DESKTOP_RELEASE_VERSION = '0.2.9'
  try {
    for (const corrupt of [false, true]) {
      const payload = Buffer.from('installer fixture')
      const filenames = ['nexus-north-0.2.9-x64-setup.exe','nexus-north-0.2.9-mac-arm64.zip','nexus-north-0.2.9-mac-arm64.dmg','nexus-north-0.2.9-mac-x64.zip','nexus-north-0.2.9-mac-x64.dmg']
      const file = name => ({ url:`https://github.com/Chen-ET/nexus-north-releases/releases/download/v0.2.9/${name}`,size:payload.length,sha512:crypto.createHash('sha512').update(payload).digest('base64') })
      const documents = { 'latest.yml':{version:'0.2.9',files:[file(filenames[0])]},'latest-mac.yml':{version:'0.2.9',macSigned:false,files:filenames.slice(1).map(file)} }
      const assets = [...filenames,...Object.keys(documents)].map(name => ({name,size:payload.length,browser_download_url:`https://github.com/Chen-ET/nexus-north-releases/releases/download/v0.2.9/${name}`}))
      let published
      const fetcher = async (input, options={}) => {
        const url = new URL(input)
        if (url.hostname === 'api.github.com') return Response.json({tag_name:'v0.2.9',draft:false,prerelease:false,assets})
        if (url.hostname === 'github.com') {
          assert.equal(options.headers?.Authorization, undefined)
          const name=url.pathname.split('/').pop()
          return new Response(documents[name]?yaml.dump(documents[name]):payload)
        }
        if (url.pathname.includes('/releases/download/')) {
          assert.equal(url.searchParams.has('access_token'),false)
          return new Response(corrupt ? 'damaged' : payload)
        }
        if (url.pathname.endsWith('/nexus-north-releases')) return Response.json({private:false,default_branch:'master'})
        if (url.pathname.includes('/releases/tags/')) return new Response('',{status:404})
        if (url.pathname.endsWith('/releases') && options.method==='POST') {
          assert.equal(options.body.get('prerelease'),'true')
          return Response.json({id:12})
        }
        if (url.pathname.endsWith('/attach_files') && options.method==='GET') return Response.json([])
        if (url.pathname.endsWith('/attach_files') && options.method==='POST') {
          const blob = options.body.get('file')
          assert.equal(Buffer.from(await blob.arrayBuffer()).toString(),payload.toString())
          return Response.json({name:blob.name,size:blob.size,browser_download_url:`https://gitee.com/topdust/nexus-north-releases/releases/download/v0.2.9/${blob.name}`})
        }
        if (options.method==='PATCH') { published=Object.fromEntries(options.body); return Response.json({id:12}) }
        throw Error(`Unexpected request: ${url.pathname}`)
      }
      if (corrupt) { await assert.rejects(publishGitee({fetcher}),/回读校验失败/); assert.equal(published,undefined) }
      else {
        await publishGitee({fetcher})
        assert.equal(published.prerelease,'false')
        const manifest=parseManifest(published.body)
        assert.equal(manifest.version,'0.2.9')
        assert.equal(manifest.mac.macSigned,false)
        assert.ok(manifest.windows.files[0].url.startsWith('https://gitee.com/'))
      }
    }
  } finally {
    if (previous.token===undefined) delete process.env.GITEE_TOKEN; else process.env.GITEE_TOKEN=previous.token
    if (previous.version===undefined) delete process.env.DESKTOP_RELEASE_VERSION; else process.env.DESKTOP_RELEASE_VERSION=previous.version
  }
})
