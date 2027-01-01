import { spawnSync } from 'node:child_process'
import { resolveOxlintInvocation } from '../../tool-invocation/oxlint-cli-invocation.mjs'
import { threadArguments } from '../../tool-invocation/few-files-threads.mjs'

// Leave room for the executable, flags, and quoting within Windows' command-line limit.
const MAX_PATH_ARGUMENT_CHARS = 24_000

export function fitsCommandLine(files) {
  return files.reduce((total, file) => total + file.length + 3, 0) <= MAX_PATH_ARGUMENT_CHARS
}

export function chunkForCommandLine(
  files,
  limit = MAX_PATH_ARGUMENT_CHARS,
  measure = (file) => file.length + 3
) {
  /** @type {string[][]} */
  const chunks = []
  let length = 0
  for (const file of files) {
    const added = measure(file)
    if (added > limit) {
      throw new Error(`Test file path exceeds the command-line budget: ${file}`)
    }
    if (chunks.length === 0 || length + added > limit) {
      chunks.push([])
      length = 0
    }
    chunks.at(-1).push(file)
    length += added
  }
  return chunks
}

export function runBatchedOxlint(root, scan, files, { cwd, env, parseOutput }) {
  const { command, prefixArgs } = resolveOxlintInvocation(root)
  return chunkForCommandLine(files).flatMap((batch) => {
    const args = [
      ...prefixArgs,
      ...scan.args,
      ...threadArguments(batch.length),
      '--format',
      'json',
      ...batch
    ]
    const result = spawnSync(command, args, {
      cwd,
      env,
      encoding: 'utf8',
      maxBuffer: 128 * 1024 * 1024,
      windowsHide: true
    })
    if (result.error) {
      throw result.error
    }
    if (!result.stdout.trim()) {
      process.stderr.write(result.stderr)
      throw new Error(`${scan.label} failed before producing diagnostics.`)
    }
    return parseOutput(result.stdout, scan.label).diagnostics ?? []
  })
}
