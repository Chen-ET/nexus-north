const {test}=require('node:test')
const assert=require('node:assert/strict')
const {spawnSync}=require('node:child_process')
const path=require('node:path')

test('安装器只识别目标客户端，不将同目录安装器、提权助手或其他安装算作运行中客户端', {skip:process.platform!=='win32'},()=>{
  const policy=path.resolve(__dirname,'../../build/installer/process-policy.ps1').replace(/'/g,"''")
  const command=`. '${policy}'; $target='D:\\Nexus North\\Nexus North.exe'; @('D:\\Nexus North\\Nexus North.exe','d:\\nexus north\\NEXUS NORTH.EXE','D:\\Nexus North\\nexus-north-0.2.9-x64-setup.exe','D:\\Nexus North\\resources\\elevate.exe','D:\\Nexus North Other\\Nexus North.exe') | ForEach-Object { Test-NexusInstalledProcess -Process ([pscustomobject]@{ExecutablePath=$_}) -TargetExecutable $target } | ConvertTo-Json -Compress`
  const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{encoding:'utf8'})
  assert.equal(result.status,0,result.stderr)
  assert.deepEqual(JSON.parse(result.stdout.trim()),[true,true,false,false,false])
})

test('没有实际客户端时，安装器直接确认可继续', {skip:process.platform!=='win32'},()=>{
  const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.resolve(__dirname,'../../build/installer/close-running-app.ps1'),'-InstallDirectory',path.resolve(__dirname,'../..'),'-ExecutableName','nexus-nonexistent-install-test.exe','-CheckOnly'],{encoding:'utf8'})
  assert.equal(result.status,0,result.stdout+'\n'+result.stderr)
})


