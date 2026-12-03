import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import process from 'node:process'
import { isVendoredSource } from '../repository-layout/vendored-source.mjs'

export const AST_GREP_CONFIG = 'config/sgconfig.yml'
export const AST_GREP_SCAN_PATHS = ['src', 'config', 'tests', 'mobile']

// Resolve the platform binary here: Windows .cmd shims need a shell, and temporary scan roots lack dependencies.
export function resolveAstGrepBinary() {
  const binary = createRequire(new URL('../../ast-grep-scan.mjs', import.meta.url))(
    '@ast-grep/cli/postinstall.js'
  ).resolveBinaryPath()
  if (!binary) {
    throw new Error('No @ast-grep/cli binary for this platform; run pnpm install.')
  }
  return binary
}

/** Runs `ast-grep scan` and returns its JSON matches; exit status 1 only means error findings. */
export function scanAstGrep(
  root,
  { filter, paths = AST_GREP_SCAN_PATHS, globs = [], threads } = {}
) {
  const args = ['scan', '--config', AST_GREP_CONFIG, '--json=stream', '--color', 'never']
  if (filter) {
    args.push('--filter', filter)
  }
  for (const glob of globs) {
    args.push('--globs', glob)
  }
  if (threads) {
    args.push('--threads', String(threads))
  }
  const binary = resolveAstGrepBinary()
  const matches = []
  // Windows caps a command line near 32K characters; a large diff's paths must go in batches.
  for (let start = 0; start < paths.length; start += AST_GREP_PATH_BATCH_SIZE) {
    const batch = paths.slice(start, start + AST_GREP_PATH_BATCH_SIZE)
    const result = spawnSync(binary, [...args, '--', ...batch], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      windowsHide: true
    })
    if (result.error) {
      throw result.error
    }
    if (result.status !== 0 && result.status !== 1) {
      process.stderr.write(result.stderr)
      throw new Error(`ast-grep scan failed with exit code ${result.status}.`)
    }
    for (const line of result.stdout.split('\n')) {
      if (line.trim()) {
        matches.push(JSON.parse(line))
      }
    }
  }
  return matches.filter((match) => !isVendoredSource(match.file))
}

const AST_GREP_PATH_BATCH_SIZE = 150

/** `hint` rules gate added lines and nothing else; `info` flaky-test rules are owned by their ratchet. */
export function scanAddedLineRules(root, paths) {
  return scanAstGrep(root, { paths }).filter((match) => match.severity !== 'info')
}

/** Per-language twins share one rule id with a `-tsx` suffix; report them as one rule. */
export function baseRuleId(ruleId) {
  return ruleId.replace(/-tsx$/, '')
}
