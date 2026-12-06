const {test}=require('node:test')
const assert=require('node:assert/strict')
const {confirmUpdateInstall}=require('../../dist/main/updates/update-install')
test('下载完成后直接询问安装，稍后和关闭不安装，确认后调用安装',async()=>{
  let installs=0
  for(const response of [0,-1,1]){
    const installed=await confirmUpdateInstall({appName:'Nexus North',isQuitting:()=>false,ask:async options=>{
      assert.deepEqual(options.buttons,['稍后','立即安装']);assert.equal(options.cancelId,0);assert.match(options.message,/下载完成/);return{response}
    },install:()=>{installs++}})
    assert.equal(installed,response===1)
  }
  assert.equal(installs,1)
  await confirmUpdateInstall({appName:'Nexus North',isQuitting:()=>true,ask:async()=>({response:1}),install:()=>{installs++}})
  assert.equal(installs,1)
})

