const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
function versionParts(value) {
  if (!stable.test(value)) throw new Error('Version must be a stable major.minor.patch value')
  const parts = value.split('.').map(Number)
  if (parts.some(part => !Number.isSafeInteger(part) || part > 65535)) throw new Error('Version component exceeds installer limits')
  return parts
}
function compareVersions(a, b) {
  const first = versionParts(a); const second = versionParts(b)
  for (let i = 0; i < 3; i++) if (first[i] !== second[i]) return Math.sign(first[i] - second[i])
  return 0
}
function createVersion(base, runNumber, requested) {
  const parts = versionParts(base)
  if (requested) { versionParts(requested); if (compareVersions(requested, base) < 0) throw new Error('Version is below source version'); return requested }
  const run = Number(runNumber)
  if (!Number.isSafeInteger(run) || run < 1) throw new Error('Invalid workflow run number')
  const version = `${parts[0]}.${parts[1]}.${parts[2] + run}`
  versionParts(version)
  return version
}
function validateRepository(repository) {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) throw new Error('Invalid release repository')
  return repository
}
function assetName(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.(exe|zip|dmg)$/.test(value)) throw new Error('Invalid update asset filename')
  return value
}
function mergeMetadata(documents, version, repository) {
  versionParts(version); validateRepository(repository)
  const files = []
  for (const document of documents) {
    if (document.version !== version || !Array.isArray(document.files) || !document.files.length) throw new Error('Update metadata version or files do not match')
    for (const file of document.files) {
      const name = assetName(file.url)
      if (!name.startsWith(`nexus-north-${version}-`) || !file.sha512 || !(file.size > 0)) throw new Error('Update metadata asset is invalid')
      if (files.some(entry => entry.name === name)) throw new Error('Duplicate update asset')
      files.push({ name, info: { ...file, url: `https://github.com/${repository}/releases/download/v${version}/${name}` } })
    }
  }
  const preferred = files.find(file => file.name.includes('-mac-x64.zip')) || files.find(file => file.name.endsWith('.exe')) || files.find(file => file.name.endsWith('.zip')) || files[0]
  return { version, files: files.map(file => file.info), path: preferred.info.url, sha512: preferred.info.sha512, releaseDate: new Date().toISOString() }
}
module.exports = { createVersion, compareVersions, validateRepository, assetName, mergeMetadata }
