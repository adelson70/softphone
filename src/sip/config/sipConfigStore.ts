import type { SipCredentials, SipTransportProtocol } from '../types'
import { getStorage, setStorage, deleteStorage } from '../../services/servicoArmazenamento'

export interface SipConfig {
  username: string
  password: string
  server: string
  status: 'online' | 'offline'
  port?: number
  protocol?: SipTransportProtocol
  /** Identificação do PBX vinda do QR: não muda quando o endereço dele muda. */
  pbxId?: string
  /** TLS: certificado fixado do PBX (SHA-256, hex), vindo do QR. */
  tlsFp?: string
  /** Transporte achado pelo modo automático (TLS, UDP, TCP), não escolhido pela pessoa. */
  autoTransport?: boolean
}

/** Conta salva no aparelho. */
export type SavedAccount = SipConfig & { id: string }

const ACCOUNTS_KEY = 'sip_accounts'
const ACTIVE_KEY = 'sip_active'
const LEGACY_KEY = 'sip'

export function accountId(cfg: Pick<SipConfig, 'username' | 'server'>): string {
  return `${cfg.username.trim()}@${cfg.server.trim()}`
}

export function toCredentials(a: SavedAccount): SipCredentials {
  return { id: a.id, username: a.username, password: a.password, server: a.server, port: a.port, protocol: a.protocol, tlsFp: a.tlsFp }
}

function valid(cfg: unknown): cfg is SipConfig {
  return !!cfg && typeof cfg === 'object' && 'username' in cfg && 'password' in cfg && 'server' in cfg
}

export async function loadAccounts(): Promise<SavedAccount[]> {
  try {
    const list = await getStorage<SavedAccount[]>(ACCOUNTS_KEY)
    if (Array.isArray(list)) return list.filter(valid)
    // Migra a conta única das versões anteriores.
    const legacy = await getStorage<SipConfig>(LEGACY_KEY)
    if (valid(legacy)) {
      const migrated = [{ ...legacy, id: accountId(legacy) }]
      await setStorage(ACCOUNTS_KEY, migrated)
      await deleteStorage(LEGACY_KEY)
      return migrated
    }
  } catch {
    /* armazenamento indisponível */
  }
  return []
}

export async function loadActiveId(): Promise<string | null> {
  return (await getStorage<string>(ACTIVE_KEY).catch(() => null)) ?? null
}

export async function saveActiveId(id: string): Promise<void> {
  await setStorage(ACTIVE_KEY, id)
}

/** Insere ou atualiza (mesmo id) uma conta. */
export async function saveAccount(cfg: SipConfig, makeActive = false): Promise<SavedAccount> {
  const acc: SavedAccount = { ...cfg, id: accountId(cfg) }
  const list = await loadAccounts()
  const i = list.findIndex((a) => a.id === acc.id)
  // login manual na mesma conta não apaga a identificação que veio do QR
  if (i >= 0) list[i] = { ...acc, pbxId: acc.pbxId ?? list[i].pbxId, tlsFp: acc.tlsFp ?? list[i].tlsFp }
  else list.push(acc)
  await setStorage(ACCOUNTS_KEY, list)
  if (makeActive || list.length === 1) await saveActiveId(acc.id)
  return acc
}

/** O mesmo ramal do mesmo PBX salvo com outro endereço (o PBX mudou de IP). */
export async function staleCopies(acc: SavedAccount): Promise<SavedAccount[]> {
  if (!acc.pbxId) return []
  return (await loadAccounts()).filter((a) => a.id !== acc.id && a.pbxId === acc.pbxId && a.username === acc.username)
}

export async function removeAccount(id: string): Promise<void> {
  const list = (await loadAccounts()).filter((a) => a.id !== id)
  await setStorage(ACCOUNTS_KEY, list)
  if ((await loadActiveId()) === id) {
    if (list[0]) await saveActiveId(list[0].id)
    else await deleteStorage(ACTIVE_KEY)
  }
}

/** Conta ativa (ou a primeira). */
export async function loadSipConfig(): Promise<SavedAccount | null> {
  const list = await loadAccounts()
  const active = await loadActiveId()
  return list.find((a) => a.id === active) ?? list[0] ?? null
}

export async function saveSipConfig(next: SipConfig): Promise<void> {
  await saveAccount(next, true)
}

/** Remove todas as contas do aparelho. */
export async function clearSipConfig(): Promise<void> {
  await deleteStorage(ACCOUNTS_KEY)
  await deleteStorage(ACTIVE_KEY)
  await deleteStorage(LEGACY_KEY)
}
