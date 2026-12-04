import { fingerprintCodex, probeCodexVersion } from '../trust/hooks/codex-binary-version'

export type CodexClientInfo = { name: string; title: string; version: string }

// Codex turns clientInfo into the User-Agent prefix and originator; relays that allow only
// Codex CLI user agents reject `orca_desktop`, so report what the terminal Codex TUI reports.
const CODEX_CLIENT_NAME = 'codex-tui'
const FALLBACK_VERSION = '0.0.0'
// The version only labels the User-Agent; a slow first-run probe must not hold a launch.
const VERSION_WAIT_MS = 3_000

type ProbedVersion = { fingerprint: string | null; probe: Promise<void>; version?: string }

// Keyed by command so a handshake reads the version without touching the filesystem.
const probed = new Map<string, ProbedVersion>()
let latestVersion: string | undefined

/** Probe once per binary so later handshakes can report the real CLI version. */
export async function warmCodexClientVersion(command: string): Promise<void> {
  const fingerprint = await fingerprintCodex(command)
  let entry = probed.get(command)
  // An update or reinstall replaces the binary behind the same command; probe it again.
  if (!entry || entry.fingerprint !== fingerprint) {
    const next: ProbedVersion = { fingerprint, probe: Promise.resolve() }
    next.probe = probeCodexVersion(command)
      .then((output) => {
        const version = /^codex-cli\s+(\S+)/.exec(output ?? '')?.[1]
        if (version) {
          next.version = version
          latestVersion = version
        }
      })
      .catch(() => {})
    probed.set(command, next)
    entry = next
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, VERSION_WAIT_MS)
  })
  try {
    await Promise.race([entry.probe, deadline])
  } finally {
    clearTimeout(timer)
  }
}

/** Without a command (callers that only hold stdin), report the last probed version. */
export function codexClientInfo(command?: string): CodexClientInfo {
  const known = command === undefined ? latestVersion : probed.get(command)?.version
  return { name: CODEX_CLIENT_NAME, title: 'Orca', version: known ?? FALLBACK_VERSION }
}

/** A short-lived session's initialize: the shared client identity, plus experimental API on request. */
export function codexSessionInitializeParams(invocation: {
  command: string
  experimentalApi?: boolean
}): { clientInfo: CodexClientInfo; capabilities?: { experimentalApi: true } } {
  return {
    clientInfo: codexClientInfo(invocation.command),
    ...(invocation.experimentalApi ? { capabilities: { experimentalApi: true } } : {})
  }
}
