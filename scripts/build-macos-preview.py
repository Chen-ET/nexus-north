"""Create explicitly unsigned Mac preview ZIPs without extracting POSIX symlinks on Windows.
Formal DMG/signing/notarization uses the native macOS workflow instead.
Requires a current electron-builder app.asar in release/win-unpacked/resources.
"""
import argparse
import copy
import hashlib
import json
import plistlib
import stat
import struct
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser()
parser.add_argument('--arch', choices=['arm64', 'x64'], required=True)
args = parser.parse_args()
package = json.loads((root/'package.json').read_text(encoding='utf-8'))
brand = json.loads((root/'config/branding.json').read_text(encoding='utf-8'))
version = package['version']
electron_version = package['devDependencies']['electron']
filename = f'electron-v{electron_version}-darwin-{args.arch}.zip'
runtime = root/'.tools/electron-mac'/filename
checksums = json.loads((root/'node_modules/electron/checksums.json').read_text(encoding='utf-8'))
assert hashlib.sha256(runtime.read_bytes()).hexdigest() == checksums[filename], 'Official runtime checksum mismatch'
asar = root/'release/win-unpacked/resources/app.asar'
with asar.open('rb') as stream:
    prelude = stream.read(16)
    header_size = struct.unpack_from('<I', prelude, 4)[0]
    string_length = struct.unpack_from('<I', prelude, 12)[0]
    header_bytes = stream.read(string_length)
    header = json.loads(header_bytes)
    entry = header['files']['package.json']
    stream.seek(8 + header_size + int(entry['offset']))
    embedded_package = json.loads(stream.read(entry['size']))
    assert embedded_package['version'] == version, 'Build app.asar for this version first'
header_hash = hashlib.sha256(header_bytes).hexdigest()
product = brand['name']
app_root = f'{product}.app/'
output = root/'release/macos-preview'/f'nexus-north-{version}-mac-{args.arch}-unsigned.zip'
output.parent.mkdir(parents=True, exist_ok=True)

def renamed(name):
    if name.startswith('Electron.app/'):
        name = app_root + name[len('Electron.app/'):]
    name = name.replace('/Electron Helper', f'/{product} Helper').replace('/Electron Login Helper', f'/{product} Login Helper')
    if name == f'{app_root}Contents/MacOS/Electron':
        name = f'{app_root}Contents/MacOS/{product}'
    return name

def add_file(archive, name, data, mode=0o644):
    info = zipfile.ZipInfo(name)
    info.create_system = 3
    info.external_attr = (stat.S_IFREG | mode) << 16
    info.compress_type = zipfile.ZIP_DEFLATED
    archive.writestr(info, data)

with zipfile.ZipFile(runtime) as source, zipfile.ZipFile(output, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as target:
    for original in source.infolist():
        name = original.filename
        if not name.startswith('Electron.app/') and name not in ['LICENSE', 'LICENSES.chromium.html']:
            continue
        if '/_CodeSignature/' in name or name.endswith('/_CodeSignature/') or name.endswith('/default_app.asar'):
            continue
        data = source.read(original)
        if name == 'Electron.app/Contents/Info.plist':
            info = plistlib.loads(data)
            info.update(CFBundleIdentifier=brand['appId'], CFBundleExecutable=product,
                        CFBundleName=product, CFBundleDisplayName=product,
                        CFBundleVersion=version, CFBundleShortVersionString=version,
                        CFBundleIconFile='app.icns', LSApplicationCategoryType='public.app-category.business',
                        NSCameraUsageDescription='允许 Nexus North 在会议或业务操作中使用摄像头。',
                        NSMicrophoneUsageDescription='允许 Nexus North 在会议或业务操作中使用麦克风。')
            info['ElectronAsarIntegrity'] = {'Resources/app.asar': {'algorithm': 'SHA256', 'hash': header_hash}}
            info.setdefault('NSAppTransportSecurity', {})['NSAllowsLocalNetworking'] = True
            data = plistlib.dumps(info)
        elif name.endswith('/Info.plist') and ('/Electron Helper' in name or '/Electron Login Helper' in name):
            info = plistlib.loads(data)
            executable = info.get('CFBundleExecutable', '').replace('Electron', product, 1)
            suffix = executable[len(product):].strip()
            if suffix == 'Login Helper':
                helper_id = brand['appId'] + '.loginhelper'
            else:
                kind = suffix.removeprefix('Helper').strip().strip('()').replace(' ', '')
                helper_id = brand['appId'] + '.helper' + ('.' + kind if kind else '')
            info.update(CFBundleExecutable=executable, CFBundleName=executable, CFBundleDisplayName=executable,
                        CFBundleIdentifier=helper_id, CFBundleVersion=version,
                        CFBundleShortVersionString=version)
            data = plistlib.dumps(info)
        entry = copy.copy(original)
        entry.filename = renamed(name)
        # Keep the official archive's UNIX modes and symbolic-link payloads intact.
        if stat.S_ISLNK(original.external_attr >> 16):
            data = data.replace(b'Electron Helper', f'{product} Helper'.encode())
        target.writestr(entry, data)
    resources = app_root + 'Contents/Resources/'
    add_file(target, resources+'app.asar', asar.read_bytes())
    add_file(target, resources+'app.icns', (root/brand['macIcon']).read_bytes())
    add_file(target, resources+'desktop.json', (root/'config/desktop.json').read_bytes())
    add_file(target, resources+'entitlements.mac.plist', (root/'build/installer/entitlements.mac.plist').read_bytes())
    unpacked = asar.with_name('app.asar.unpacked')
    if unpacked.exists():
        for file in unpacked.rglob('*'):
            if file.is_file():
                add_file(target, resources+'app.asar.unpacked/'+file.relative_to(unpacked).as_posix(), file.read_bytes())
    preparation = f'''#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
APP="$PWD/{product}.app"
/usr/bin/codesign --force --deep --sign - --entitlements "$APP/Contents/Resources/entitlements.mac.plist" "$APP"
/usr/bin/codesign --verify --deep --strict --verbose=2 "$APP"
printf '\\nLocal ad-hoc signing completed. This is not a notarized release.\\n'
printf 'Move the app into Applications and follow normal macOS security prompts.\\n'
'''
    add_file(target, 'prepare-macos.command', preparation.encode(), 0o755)
    readme = f'''Nexus North {version} / macOS {args.arch}

This is an UNSIGNED cross-built preview, not a signed or notarized DMG release.
The archive preserves official Electron POSIX modes/symlinks and includes the current app.asar.
It has not been launched on a Mac in this Windows build environment.

On a test Mac, extract using Archive Utility, then run the included prepare-macos.command
(or run: bash prepare-macos.command) to apply and verify a local ad-hoc signature.
This does not install a certificate or disable Gatekeeper. macOS security policy may still
prevent opening this unnotarized preview. Use a Developer ID signed and notarized native
macOS build for distribution; the project includes native DMG build scripts and CI.

Mac compatibility: arm64 = Apple silicon; x64 = Intel.
'''
    add_file(target, 'README-macos.txt', readme.encode())

with zipfile.ZipFile(output) as archive:
    main = archive.getinfo(f'{app_root}Contents/MacOS/{product}')
    assert main.external_attr >> 16 & 0o111, 'Main executable lost its execution bit'
    executable = archive.read(main)
    magic, cpu = struct.unpack_from('<II', executable)
    assert magic == 0xfeedfacf
    assert cpu == (0x100000c if args.arch == 'arm64' else 0x1000007), 'Wrong Mach-O CPU architecture'
    info = plistlib.loads(archive.read(app_root+'Contents/Info.plist'))
    assert info['CFBundleIdentifier'] == brand['appId'] and info['CFBundleVersion'] == version
    assert hashlib.sha256(archive.read(app_root+'Contents/Resources/app.asar')).hexdigest() == hashlib.sha256(asar.read_bytes()).hexdigest()
    links = [entry for entry in archive.infolist() if stat.S_ISLNK(entry.external_attr >> 16)]
    assert links, 'Framework symlinks were lost'
    for entry in links:
        assert entry.create_system == 3
    print('MAC_PREVIEW_VERIFIED', args.arch, 'MachO=', hex(cpu), 'symlinks=', len(links), 'minimumMacOS=', info.get('LSMinimumSystemVersion'))
print(output)
print('SHA256', hashlib.sha256(output.read_bytes()).hexdigest())

