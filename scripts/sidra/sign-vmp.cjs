'use strict'

/**
 * Optional CastLabs EVS production VMP signing helper modeled on Sidra 1.3.5 (build/signVmp.cjs).
 * Only signs when a CastLabs Electron (+wvcus) packaged directory and EVS credentials are supplied.
 * On Windows, run during afterSign (after PE resource edits and optional Authenticode signing) so
 * the VMP signature is not invalidated by later binary edits.
 * Note: Sidra's web player enables Lossless (ALAC 16-bit/44.1-48 kHz) with VMP signing, NOT Dolby Atmos.
 * Skips cleanly in unsigned development environments and never touches node_modules.
 *
 * Usage:
 *   EVS_ACCOUNT_NAME=... EVS_PASSWD=... node scripts/sidra/sign-vmp.cjs <appOutDir>
 */

const { execFileSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const EVS_PACKAGE = 'castlabs-evs==1.3.2'

function main() {
  const appOutDir = process.argv[2]
  if (!appOutDir || !fs.existsSync(appOutDir)) {
    console.log('EVS: Usage: node scripts/sidra/sign-vmp.cjs <existing-app-out-dir>')
    process.exit(0)
  }

  const account = process.env.EVS_ACCOUNT_NAME
  const passwd = process.env.EVS_PASSWD
  if (!account || !passwd) {
    console.log('EVS: Skipping VMP signing (EVS_ACCOUNT_NAME / EVS_PASSWD not set).')
    process.exit(0)
  }

  console.log(`EVS: Signing ${appOutDir} with ${EVS_PACKAGE}...`)
  execFileSync(
    'uvx',
    ['--from', EVS_PACKAGE, 'evs-vmp', 'sign-pkg', appOutDir],
    { stdio: 'inherit' }
  )

  const macResources = path.join(appOutDir, 'Contents', 'Resources')
  const resourcesDir = fs.existsSync(macResources) ? macResources : path.join(appOutDir, 'resources')
  const statusPath = path.join(resourcesDir, 'sidra-vmp-status.json')
  fs.mkdirSync(resourcesDir, { recursive: true })
  fs.writeFileSync(
    statusPath,
    JSON.stringify({
      signed: true,
      signedAt: new Date().toISOString(),
      evsPackage: EVS_PACKAGE
    }, null, 2),
    'utf8'
  )
  console.log(`EVS: VMP signing complete. Wrote ${statusPath}.`)
}

main()
