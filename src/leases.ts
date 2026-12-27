import { alive, type Snapshot, type Run } from './model.ts'
import { blocked } from './bridge.ts'

type Lease = {
  profile?: string
  profileVersion?: number
  deadline?: number
  localDeadline?: number
  database: boolean
  source: string
}
export function accessList(s: Snapshot, r: Run, seen = new Set<string>()): Lease[] {
  if (seen.has(r.id)) return []
  seen.add(r.id)
  const refs: Lease[] = []
  if (r.profile)
    refs.push({
      profile: r.profile,
      profileVersion: r.profileVersion,
      deadline: r.deadline,
      localDeadline: r.localDeadline,
      database: false,
      source: r.id,
    })
  if (r.databaseProfile)
    refs.push({
      profile: r.databaseProfile,
      profileVersion: r.databaseVersion,
      deadline: r.databaseDeadline,
      localDeadline: r.databaseLocalDeadline,
      database: true,
      source: r.id,
    })
  for (const dep of r.deps) {
    const child = s.runs.find((o) => o.id === dep)
    if (child) refs.push(...accessList(s, child, seen))
  }
  return refs
}
export function priority(s: Snapshot, r: Run) {
  const refs = accessList(s, r).sort((a, b) => (a.deadline ?? Infinity) - (b.deadline ?? Infinity))
  return (r.blockedBy && refs.find((a) => a.profile === r.blockedBy)) || refs[0]
}
export function needsRenewal(s: Snapshot, r: Run) {
  const refs = accessList(s, r)
  const profiles = [r.blockedBy, ...refs.map((x) => x.profile)].map((id) =>
    s.profiles.find((p) => p.id === id),
  )
  return profiles.find((p) => p && blocked(p, s.now, s.strict))
}
export function affectedBy(s: Snapshot, lease: Lease) {
  return s.runs.filter(
    (o) =>
      o.managed &&
      (alive(o) || o.state === 'Aguardando credencial' || o.state === 'Preparando') &&
      accessList(s, o).some(
        (a) =>
          a.profile === lease.profile &&
          a.profileVersion === lease.profileVersion &&
          a.deadline === lease.deadline,
      ),
  )
}
