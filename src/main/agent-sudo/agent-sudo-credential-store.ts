import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { getSecretStore } from '../../shared/secure-storage/secret-store'
import { writeSecureFileAsync } from '../../shared/secure-storage/secure-file-async-write'
import {
  DEFAULT_AGENT_SUDO_MODE,
  isAgentSudoMode,
  isValidAgentSudoPassword,
  type AgentSudoMode
} from '../../shared/agent-sudo-types'

type StoredAgentSudoCredential = {
  version: 1
  mode: AgentSudoMode
  sealedPasswordBase64?: string
}

export type AgentSudoCredentialStore = {
  hasPassword: () => boolean
  readPassword: () => string | null
  savePassword: (password: string) => Promise<void>
  clearPassword: () => Promise<void>
  readMode: () => AgentSudoMode
  saveMode: (mode: AgentSudoMode) => Promise<void>
  protectionGap: () => string | null
}

const EMPTY: StoredAgentSudoCredential = { version: 1, mode: DEFAULT_AGENT_SUDO_MODE }

function parseStored(raw: string): StoredAgentSudoCredential {
  const parsed: unknown = JSON.parse(raw)
  if (!parsed || typeof parsed !== 'object') {
    return EMPTY
  }
  const mode =
    'mode' in parsed && isAgentSudoMode(parsed.mode) ? parsed.mode : DEFAULT_AGENT_SUDO_MODE
  const sealed =
    'sealedPasswordBase64' in parsed && typeof parsed.sealedPasswordBase64 === 'string'
      ? parsed.sealedPasswordBase64
      : undefined
  return { version: 1, mode, ...(sealed ? { sealedPasswordBase64: sealed } : {}) }
}

/** Loads once; reads answer from memory because every terminal spawn asks. */
export async function createAgentSudoCredentialStore(
  directory: string
): Promise<AgentSudoCredentialStore> {
  const filePath = join(directory, 'credential.json')
  let stored: StoredAgentSudoCredential = EMPTY
  try {
    stored = parseStored(await readFile(filePath, 'utf8'))
  } catch {
    // Absent or unreadable: nothing saved.
  }
  let cachedPassword: string | null = null

  async function writeStored(next: StoredAgentSudoCredential): Promise<void> {
    await writeSecureFileAsync(filePath, `${JSON.stringify(next)}\n`, { durable: true })
    stored = next
  }

  return {
    hasPassword: () => stored.sealedPasswordBase64 !== undefined,
    readPassword: () => {
      if (cachedPassword !== null) {
        return cachedPassword
      }
      const sealed = stored.sealedPasswordBase64
      if (!sealed) {
        return null
      }
      const store = getSecretStore()
      if (!store.isEncryptionAvailable()) {
        return null
      }
      try {
        cachedPassword = store.decryptString(Buffer.from(sealed, 'base64'))
        return cachedPassword
      } catch (error) {
        console.warn('[agent-sudo] saved sudo password could not be decrypted', error)
        return null
      }
    },
    savePassword: async (password) => {
      if (!isValidAgentSudoPassword(password)) {
        throw new Error('Invalid sudo password')
      }
      const store = getSecretStore()
      // Why: a root credential must not fall back to plaintext, nor to basic_text's built-in key.
      if (!store.isEncryptionAvailable() || store.describeProtectionGap() !== null) {
        throw new Error('Encrypted storage is unavailable on this system')
      }
      const sealed = store.encryptString(password).toString('base64')
      await writeStored({ ...stored, sealedPasswordBase64: sealed })
      cachedPassword = password
    },
    clearPassword: async () => {
      cachedPassword = null
      const { mode } = stored
      if (mode === DEFAULT_AGENT_SUDO_MODE) {
        await rm(filePath, { force: true })
        stored = EMPTY
        return
      }
      await writeStored({ version: 1, mode })
    },
    readMode: () => stored.mode,
    saveMode: async (mode) => {
      const { sealedPasswordBase64 } = stored
      await writeStored({
        version: 1,
        mode,
        ...(sealedPasswordBase64 ? { sealedPasswordBase64 } : {})
      })
    },
    protectionGap: () => getSecretStore().describeProtectionGap()
  }
}
