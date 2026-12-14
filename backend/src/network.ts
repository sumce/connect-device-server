import { isIP } from 'node:net'

function isPrivateIpv4(address: string): boolean {
  const [a, b] = address.split('.').map(Number)
  if (a === undefined || b === undefined) return false
  if (a === 10 || a === 127) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 169 && b === 254) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  return false
}

function isPrivateIpv6(address: string): boolean {
  const normalized = address.toLowerCase()
  if (normalized === '::1') return true
  const first = normalized.split(':')[0] ?? ''
  if (first.startsWith('fc') || first.startsWith('fd')) return true
  return /^fe[89ab]/.test(first)
}

export function isPrivateAddress(address: string | undefined): boolean {
  if (address === undefined || address === '') return false

  if (address.startsWith('::ffff:')) {
    const mapped = address.slice('::ffff:'.length)
    if (isIP(mapped) === 4) return isPrivateIpv4(mapped)
  }

  const family = isIP(address)
  if (family === 4) return isPrivateIpv4(address)
  if (family === 6) return isPrivateIpv6(address)
  return false
}
