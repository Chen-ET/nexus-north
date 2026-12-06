const brand = require('./config/branding.json')
const updates = require('./config/update-source.json')
module.exports = {
  appId: brand.appId,
  productName: brand.name,
  executableName: brand.name,
  asar: true,
  compression: 'maximum',
  electronLanguages: ['zh-CN', 'en-US'],
  directories: { output: 'release', buildResources: 'build' },
  files: ['dist/**/*', 'src/renderer/**/*', 'build/assets/app.png', 'build/assets/app.ico', 'build/assets/app.icns', 'build/assets/tray.png', 'build/assets/trayTemplate*.png', 'config/branding.json', 'config/update-source.json', 'package.json'],
  extraResources: [
    { from: 'config/desktop.json', to: 'desktop.json' },
    // 窗口图标必须是真实文件路径（asar 内的 png 在 Windows 任务栏会回退成 Electron 图标）。
    { from: 'build/assets/app.png', to: 'app.png' },
    { from: 'build/assets/app.ico', to: 'app.ico' }
  ],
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
    entitlements: 'build/installer/entitlements.mac.plist',
    entitlementsInherit: 'build/installer/entitlements.mac.plist',
    extendInfo: {
      NSCameraUsageDescription: '允许 Nexus North 在会议或业务操作中使用摄像头。',
      NSMicrophoneUsageDescription: '允许 Nexus North 在会议或业务操作中使用麦克风。',
      NSUserNotificationAlertStyle: 'alert'
    }
  },
  dmg: {
    background: 'build/assets/dmg-background.png',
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
    installerHeader: 'build/assets/installer-header.bmp',
    installerSidebar: 'build/assets/installer-sidebar.bmp',
    uninstallerSidebar: 'build/assets/installer-sidebar.bmp',
    include: 'build/installer/branding.nsh',
    installerLanguages: ['zh_CN'],
    language: '2052',
    displayLanguageSelector: false
  }
}
