const brand = require('./branding.json')
const updates = require('./update-source.json')
module.exports = {
  appId: brand.appId,
  productName: brand.name,
  executableName: brand.name,
  asar: true,
  compression: 'maximum',
  electronLanguages: ['zh-CN', 'en-US'],
  directories: { output: 'release' },
  files: ['dist/**/*', 'home/**/*', 'assets/app.png', 'assets/app.ico', 'assets/app.icns', 'assets/tray.png', 'assets/trayTemplate*.png', 'branding.json', 'update-source.json', 'package.json'],
  extraResources: [{ from: 'config/desktop.json', to: 'desktop.json' }],
  publish: { provider: 'generic', url: updates.feedUrl },
  extraMetadata: { nexusMacSigned: process.env.NEXUS_MAC_SIGN === '1' },
  win: { target: ['nsis'], icon: brand.windowsIcon, artifactName: 'nexus-north-${version}-${arch}-setup.${ext}' },
  mac: {
    target: ['dmg', 'zip'],
    category: 'public.app-category.business',
    icon: brand.macIcon,
    artifactName: 'nexus-north-${version}-mac-${arch}.${ext}',
    identity: process.env.NEXUS_MAC_SIGN === '1' ? undefined : process.platform === 'darwin' ? '-' : null,
    hardenedRuntime: process.env.NEXUS_MAC_SIGN === '1',
    notarize: process.env.NEXUS_MAC_SIGN === '1',
    entitlements: 'installer/entitlements.mac.plist',
    entitlementsInherit: 'installer/entitlements.mac.plist',
    extendInfo: {
      NSCameraUsageDescription: '允许 Nexus North 在会议或业务操作中使用摄像头。',
      NSMicrophoneUsageDescription: '允许 Nexus North 在会议或业务操作中使用麦克风。'
    }
  },
  dmg: {
    background: 'assets/dmg-background.png',
    window: { width: 620, height: 420 },
    iconSize: 96,
    iconTextSize: 14,
    contents: [{ x: 170, y: 195 }, { x: 450, y: 195, type: 'link', path: '/Applications' }]
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: brand.name,
    uninstallDisplayName: brand.name,
    installerIcon: brand.windowsIcon,
    uninstallerIcon: brand.windowsIcon,
    installerHeader: 'assets/installer-header.bmp',
    installerSidebar: 'assets/installer-sidebar.bmp',
    uninstallerSidebar: 'assets/installer-sidebar.bmp',
    include: 'installer/branding.nsh',
    installerLanguages: ['zh_CN'],
    language: '2052',
    displayLanguageSelector: false
  }
}
