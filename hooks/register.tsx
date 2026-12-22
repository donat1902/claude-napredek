import type { Register } from 'claude-code'

import type { Posnetek, Val, Vrstica } from '../types'

const PANE = 'napredek'
const NASLOV = 'Napredek'
const KLJUC_TRAJANJA = 'napredek.trajanja'
const PRIVZETO_MS = 15 * 60 * 1000
const TEKOCI = new Set(['pending', 'running'])

const REF = { plugin: 'napredek', key: 'posnetek' } as const

function mediana(xs: number[]): number {
  if (xs.length === 0) return PRIVZETO_MS
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

function min(ms: number): string {
  const m = Math.round(ms / 60000)
  if (m < 1) return '<1 min'
  if (m < 60) return `${m} min`
  return `${Math.floor(m / 60)} h ${m % 60} min`
}

function prvaVrstica(t: string, n: number): string {
  const v = (t || '').split('\n')[0].trim()
  return v.length > n ? v.slice(0, n - 1) + '…' : v
}

// id -> zacetek za agente, ki smo jih videli teci (samo te stejemo v trajanja)
const videnTeci = new Map<string, number>()
let val: Val | null = null
let trajanja: number[] = []
let ura: (() => void) | null = null

async function osvezi($: any) {
  const zdaj: number = await $.clock.now()
  const vsi: any[] = await $.agent.list()
  const agenti = vsi.filter(a => a.kind === 'local_agent')

  const tecejo = agenti.filter(a => TEKOCI.has(a.taskStatus))
  for (const a of tecejo) videnTeci.set(a.id, a.startTime)

  // koncani, ki smo jih videli teci -> trajanje v spomin
  let novaTrajanja = false
  for (const a of agenti) {
    if (!TEKOCI.has(a.taskStatus) && videnTeci.has(a.id)) {
      trajanja = [...trajanja, Math.max(0, zdaj - a.startTime)].slice(-40)
      videnTeci.delete(a.id)
      novaTrajanja = true
      const luc = a.taskStatus === 'completed' ? '🟢 Končano' : '🔴 Ni uspelo'
      $.ui.toast(`${luc}: ${prvaVrstica(a.description || a.name || '', 60)}`, { timeoutMs: 15000 })
    }
  }
  if (novaTrajanja) await $.store.set(KLJUC_TRAJANJA, trajanja)

  // val = zadnja naloga: od trenutka, ko je zacel teci prvi agent po mirovanju
  if (tecejo.length > 0 && (val === null || val.zaprt)) {
    const start = Math.min(...tecejo.map(a => a.startTime))
    val = { zacetek: start, ids: [], zaprt: false }
  }
  if (val !== null) {
    const v: Val = val
    const ids = agenti.filter(a => a.startTime >= v.zacetek).map(a => a.id)
    val = { ...v, ids, zaprt: tecejo.length === 0 }
  }

  const vrstice: Vrstica[] = agenti
    .filter(a => TEKOCI.has(a.taskStatus) || (val !== null && val.ids.includes(a.id)))
    .map(a => ({
      id: a.id,
      opis: a.description || a.name || a.type,
      oznaka: a.label && a.label !== a.description ? a.label : '',
      stanje: a.taskStatus,
      zacetek: a.startTime,
    }))

  const semafor: Vrstica[] = [...agenti]
    .sort((a, b) => b.startTime - a.startTime)
    .slice(0, 10)
    .map(a => ({ id: a.id, opis: a.description || a.name || a.type, oznaka: '', stanje: a.taskStatus, zacetek: a.startTime }))

  const p: Posnetek = { cas: zdaj, vrstice, val, pricakovano: mediana(trajanja), semafor }
  await $.state.set(REF, p)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const shranjeno = await $.store.get(KLJUC_TRAJANJA)
    if (Array.isArray(shranjeno)) trajanja = shranjeno.filter((x: unknown) => typeof x === 'number')
    await $.command.register({
      name: 'napredek',
      description: 'Odpri ploščo Napredek (agenti, odstotek, preostali čas)',
    })
    if (ura) ura()
    ura = $.clock.every(5000, () => {
      void osvezi($)
    })
    void osvezi($)
    void $.ui.open({ id: PANE, title: NASLOV })
    return next(e)
  })

  on('command.run', { command: 'napredek' }, async $ => {
    await $.ui.open({ id: PANE, title: NASLOV })
    return { text: 'Plošča Napredek je odprta.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Progress } = $.ui.resolve(e)
    const held = await $.state.get(REF)
    const p = (held.value ?? null) as Posnetek | null

    if (p === null) {
      return (
        <Box flexDirection="column">
          <Text dimColor>Berem agente …</Text>
        </Box>
      )
    }

    const tecejo = p.vrstice.filter(v => TEKOCI.has(v.stanje))
    const koncani = p.vrstice.filter(v => !TEKOCI.has(v.stanje))
    const vSkupaj = p.val ? p.val.ids.length : 0
    const vKoncanih = p.val ? p.vrstice.filter(v => p.val!.ids.includes(v.id) && !TEKOCI.has(v.stanje)).length : 0

    const ostanek = (v: Vrstica) => {
      const pretek = p.cas - v.zacetek
      const prič = Math.max(p.pricakovano, 60000)
      return { pretek, se: prič - pretek, delez: Math.min(0.95, pretek / prič) }
    }
    const maxSe = tecejo.reduce((m, v) => Math.max(m, ostanek(v).se), 0)

    // napredek vala: koncani steti kot 1, tekoci po deležu pričakovanega časa
    const delVala =
      vSkupaj === 0
        ? 0
        : (vKoncanih + tecejo.reduce((s, v) => s + ostanek(v).delez, 0)) / vSkupaj

    const luc = (st: string) =>
      st === 'completed' ? '🟢' : TEKOCI.has(st) || st === 'paused' ? '🟡' : '🔴'
    const semafor = p.semafor ?? []

    return (
      <Box flexDirection="column" gap="md">
        {semafor.length > 0 && (
          <Box flexDirection="column" gap="sm">
            <Text bold>Semafor</Text>
            {semafor.map(v => (
              <Text key={'s' + v.id}>
                {luc(v.stanje)} {prvaVrstica(v.opis, 60)}
              </Text>
            ))}
            <Text dimColor>🟢 končano · 🟡 dela · 🔴 ustavljeno/napaka</Text>
          </Box>
        )}
        <Box flexDirection="column" gap="sm">
          <Text bold>
            {tecejo.length === 0 ? 'Noben agent ne dela' : `Dela agentov: ${tecejo.length}`}
          </Text>
          {vSkupaj > 0 && (
            <Progress
              label="Zadnja naloga"
              value={tecejo.length === 0 ? 1 : delVala}
              max={1}
              valueText={
                tecejo.length === 0
                  ? `končano · ${vKoncanih} od ${vSkupaj} agentov`
                  : `${Math.round(delVala * 100)} % · ${vKoncanih} od ${vSkupaj} končanih · ${
                      maxSe > 0 ? `še ~${min(maxSe)}` : 'čez pričakovani čas'
                    }`
              }
            />
          )}
          <Text dimColor>
            Pričakovani čas agenta: ~{min(p.pricakovano)} (mediana zadnjih končanih)
          </Text>
        </Box>

        {tecejo.length > 0 && (
          <Box flexDirection="column" gap="sm">
            <Text bold>V teku</Text>
            {tecejo.map(v => {
              const o = ostanek(v)
              return (
                <Box key={v.id} flexDirection="column">
                  <Progress
                    label={prvaVrstica(v.opis, 60)}
                    value={o.delez}
                    max={1}
                    valueText={`${min(o.pretek)} · ${o.se > 0 ? `še ~${min(o.se)}` : 'čez pričakovano'}`}
                  />
                  {v.oznaka !== '' && <Text dimColor>{prvaVrstica(v.oznaka, 90)}</Text>}
                </Box>
              )
            })}
          </Box>
        )}

        {koncani.length > 0 && (
          <Box flexDirection="column" gap="sm">
            <Text bold>Končani v tej nalogi</Text>
            {koncani.slice(-8).map(v => (
              <Text key={v.id} dimColor>
                {v.stanje === 'completed' ? '✓' : '✗'} {prvaVrstica(v.opis, 60)}
              </Text>
            ))}
          </Box>
        )}
      </Box>
    )
  })
}
