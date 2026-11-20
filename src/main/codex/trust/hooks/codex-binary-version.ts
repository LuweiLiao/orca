import { realpath as realpathCallback, realpathSync, statSync } from 'node:fs'
import { mkdtemp, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { runProcess } from '@orca/process-host'
import { removeTree } from '../../../../shared/file-write/windows-transient-lock-removal'
import { withCliRuntimeOnPathAsync } from '../../../../shared/shell/command-resolution/node-cli-command-async-resolution'

// Allow macOS first-run assessment, measured at 10–12s, off the launch path.
const VERSION_TIMEOUT_MS = 30_000
export const CODEX_VERSION_SCRATCH_PREFIX = 'orca-codex-version-'

// Match realpathSync's spelling on Windows SUBST drives so existing fingerprints still match.
const resolveFingerprintPath = promisify(realpathCallback)

// Detect binary replacement by updates/reinstalls, including equal-size atomic replacements via inode.
export async function fingerprintCodex(codexPath: string): Promise<string | null> {
  try {
    const realPath = await resolveFingerprintPath(codexPath)
    return formatFingerprint(realPath, await stat(realPath))
  } catch {
    return null
  }
}

export function fingerprintCodexSync(codexPath: string): string | null {
  try {
    const realPath = realpathSync(codexPath)
    return formatFingerprint(realPath, statSync(realPath))
  } catch {
    return null
  }
}

function formatFingerprint(
  realPath: string,
  info: { size: number; mtimeMs: number; ino: number }
): string {
  return `${realPath}:${info.size}:${info.mtimeMs}:${info.ino}`
}

export async function probeCodexVersion(codexCommand: string): Promise<string | null> {
  // Even --version creates tmp/arg0 in CODEX_HOME; isolate it from real homes.
  const scratchHome = await mkdtemp(join(tmpdir(), CODEX_VERSION_SCRATCH_PREFIX))
  try {
    const result = await runProcess({
      program: codexCommand,
      args: ['--version'],
      env: await pairProbeRuntime(codexCommand, { ...process.env, CODEX_HOME: scratchHome }),
      timeoutMs: VERSION_TIMEOUT_MS,
      // A hung Windows wrapper's Codex child would survive a root-only kill.
      terminationBarrier: true
    })
    return (result.code === 0 && result.stdout.trim()) || null
  } finally {
    await removeTree(scratchHome).catch(() => {})
  }
}

export function pairProbeRuntime(
  codexPath: string,
  env: NodeJS.ProcessEnv
): Promise<NodeJS.ProcessEnv> {
  return withCliRuntimeOnPathAsync(codexPath, env, { skipWindowsAppExecutionAliases: true })
}
