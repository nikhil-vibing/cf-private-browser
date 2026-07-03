// electron-builder afterPack hook.
//
// We ship without a paid Apple Developer ID, so electron-builder (identity: null)
// leaves only the linker's per-binary ad-hoc stub on the bundle. macOS reads that
// broken/partial signature as "damaged and can't be opened", which blocks even the
// right-click -> Open escape hatch.
//
// Applying a proper, full-bundle ad-hoc signature here fixes the bundle identifier,
// binds Info.plist, and signs nested code. The app is still not notarized, so a first
// launch from a download shows "unidentified developer" — but that is recoverable via
// right-click -> Open (or `xattr -dr com.apple.quarantine`), unlike "damaged".
const { execFileSync } = require('node:child_process')
const path = require('node:path')

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return

  const appName = `${context.packager.appInfo.productFilename}.app`
  const appPath = path.join(context.appOutDir, appName)
  const identifier = context.packager.appInfo.id // com.stoic.browser

  console.log(`[afterPack] ad-hoc signing ${appName} as ${identifier}`)
  execFileSync(
    'codesign',
    ['--force', '--deep', '--sign', '-', '--identifier', identifier, appPath],
    { stdio: 'inherit' }
  )
}
