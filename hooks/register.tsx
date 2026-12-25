import type { AgentInfo, EngineInterface, Register, Timer } from 'claude-code'

import type { Posnetek, StanjeSeje, Val, Vrstica } from '../types'

const PANE = 'napredek'
const NASLOV = 'Napredek'
const KLJUC_TRAJANJA = 'napredek.trajanja'
const PRIVZETO_MS = 15 * 60 * 1000
const URA_MS = 5000
// posnetek, starejši od tega, je zastarel: ura ne teče (plošča to pove na glas)
const ZASTARELO_MS = 20000
const TEKOCI = new Set(['pending', 'running'])
// agent, ki ga je engine že pozabil (izginil iz $.agent.list()), a smo ga videli
const IZGINIL = 'koncan'

const REF = { plugin: 'napredek', key: 'posnetek' } as const

// STANJE SEJE (neobvezno): če je nastavljena spremenljivka okolja NAPREDEK_KAZALO
// (pot do JSON kazala, ki ga piše zunanji generator), plošča pokaže »Čaka tebe: N«
// te seje in povezavo na njeno stran. Brez spremenljivke tega dela ni.
// Oblika kazala: { cas, cas_ms, kazalo: <pot do strani vseh sej>,
//   po_cli: { <session id>: { seja, ime, caka, zivo, agentov, html } } }
const STANJE_MS = 30000
// kazalo starejše od tega = zanka stanje_sej.py ne teče (npr. po ponovnem zagonu računalnika)
const STANJE_STARO_MS = 5 * 60 * 1000

function datotekaUrl(pot: string): string {
  return 'file:///' + pot.replace(/\\/g, '/')
}

function povezaveStanja(st: StanjeSeje | null, kazaloHtml: string): string {
  const deli: string[] = []
  if (st !== null && st.html !== '') {
    const ime = st.ime.replace(/[\[\]()]/g, '')
    deli.push(`[Odpri stanje seje ${ime}](${datotekaUrl(st.html)})`)
  }
  if (kazaloHtml !== '') deli.push(`[Vse seje](${datotekaUrl(kazaloHtml)})`)
  return deli.join(' · ')
}

function steviloAli0(x: unknown): number {
  return typeof x === 'number' && Number.isFinite(x) ? x : 0
}

function mediana(xs: number[]): number {
  if (xs.length === 0) return PRIVZETO_MS
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)] ?? PRIVZETO_MS
}

function min(ms: number): string {
  const m = Math.round(ms / 60000)
  if (m < 1) return '<1 min'
  if (m < 60) return `${m} min`
  return `${Math.floor(m / 60)} h ${m % 60} min`
}

function prvaVrstica(t: string, n: number): string {
  const v = ((t || '').split('\n')[0] ?? '').trim()
  return v.length > n ? v.slice(0, n - 1) + '…' : v
}

function vVrstico(a: AgentInfo): Vrstica {
  return {
    id: a.id,
    opis: a.description || a.name || a.type,
    oznaka: a.label && a.label !== a.description ? a.label : '',
    stanje: a.taskStatus,
    zacetek: a.startTime,
  }
}

// --- spomin modula (ob reloadu se začne znova; semafor se obnovi iz $.state) ---
// id -> zacetek za agente, ki smo jih videli teci (samo te stejemo v trajanja)
const videnTeci = new Map<string, number>()
// vsi agenti, ki smo jih videli v tej seji; engine končane čez čas pozabi
const znani = new Map<string, Vrstica>()
let val: Val | null = null
let trajanja: number[] = []
let ura: Timer | null = null
let tece = false
// zadnje prebrano stanje seje; undefined = še ni prebrano
let stanjeSeje: StanjeSeje | null | undefined = undefined
let stanjeBrano = 0
let stanjeNapaka = ''
let stanjeCas = 0
let stanjeUra = ''
let stanjeVklop = false
let kazaloHtml = ''

async function beriStanjeSeje($: EngineInterface, zdaj: number): Promise<void> {
  if (stanjeSeje !== undefined && zdaj - stanjeBrano < STANJE_MS) return
  stanjeBrano = zdaj
  // branje okolja ne sme ustaviti plošče agentov
  const pot = await $.env.get('NAPREDEK_KAZALO').catch(() => undefined)
  stanjeVklop = typeof pot === 'string' && pot.trim() !== ''
  if (!stanjeVklop) {
    stanjeSeje = null
    stanjeNapaka = ''
    kazaloHtml = ''
    return
  }
  try {
    const id = await $.session.id()
    const k = JSON.parse(String(await $.fs.read(String(pot).trim()))) as {
      po_cli?: Record<string, Record<string, unknown>>
      cas?: unknown
      cas_ms?: unknown
      kazalo?: unknown
    }
    stanjeNapaka = ''
    kazaloHtml = typeof k.kazalo === 'string' ? k.kazalo : ''
    stanjeCas = steviloAli0(k.cas_ms)
    stanjeUra = typeof k.cas === 'string' ? k.cas.slice(11, 16) : ''
    const v = k.po_cli?.[id]
    stanjeSeje =
      v && typeof v.seja === 'string'
        ? {
            seja: v.seja,
            ime: typeof v.ime === 'string' ? v.ime : v.seja,
            caka: steviloAli0(v.caka),
            zivo: steviloAli0(v.zivo),
            agentov: steviloAli0(v.agentov),
            html: typeof v.html === 'string' ? v.html : '',
          }
        : null
  } catch {
    // kazala ni ali ga ni mogoče prebrati: plošča agentov dela naprej, stanje seje izpusti
    stanjeSeje = null
    stanjeNapaka = 'kazala stanja sej ni mogoče prebrati'
  }
}

async function osvezi($: EngineInterface): Promise<void> {
  // dva hkratna klica (ura + dogodek) bi dvakrat štela isti konec
  if (tece) return
  tece = true
  try {
    await osveziZares($)
  } catch (err) {
    // brez tega tiha napaka zamrzne ploščo na zadnjem posnetku
    const sporocilo = err instanceof Error ? err.message : String(err)
    $.ui.status(`Napredek: napaka pri branju agentov (${prvaVrstica(sporocilo, 60)})`)
  } finally {
    tece = false
  }
}

async function osveziZares($: EngineInterface): Promise<void> {
  const zdaj = await $.clock.now()
  const vsi = await $.agent.list()
  const agenti = vsi.filter(a => a.kind === 'local_agent' || a.kind === 'in_process_teammate')
  const vSeznamu = new Set(agenti.map(a => a.id))

  // prvi krog po reloadu: semafor iz prejšnjega posnetka, da končani ne izginejo
  if (znani.size === 0) {
    const prej = (await $.state.get(REF)).value
    for (const v of prej?.semafor ?? []) znani.set(v.id, v)
  }

  const tecejo = agenti.filter(a => TEKOCI.has(a.taskStatus))
  for (const a of tecejo) videnTeci.set(a.id, a.startTime)
  for (const a of agenti) znani.set(a.id, vVrstico(a))

  // končani, ki smo jih videli teči -> trajanje v spomin + toast
  let novaTrajanja = false
  const koncaj = (id: string, zacetek: number, stanje: string, opis: string) => {
    trajanja = [...trajanja, Math.max(0, zdaj - zacetek)].slice(-40)
    videnTeci.delete(id)
    novaTrajanja = true
    const luc = stanje === 'completed' || stanje === IZGINIL ? '🟢 Končano' : '🔴 Ni uspelo'
    $.ui.toast(`${luc}: ${prvaVrstica(opis, 60)}`, { timeoutMs: 15000 })
  }
  for (const a of agenti) {
    if (!TEKOCI.has(a.taskStatus) && videnTeci.has(a.id)) {
      koncaj(a.id, a.startTime, a.taskStatus, a.description || a.name || '')
    }
  }
  // engine je agenta pozabil, preden smo ga videli končanega
  for (const [id, zacetek] of [...videnTeci]) {
    if (vSeznamu.has(id)) continue
    const v = znani.get(id)
    if (v) znani.set(id, { ...v, stanje: IZGINIL })
    koncaj(id, zacetek, IZGINIL, v?.opis ?? '')
  }
  // pozabljen agent, ki je v semaforju ostal »teče«, je končan
  for (const [id, v] of znani) {
    if (!vSeznamu.has(id) && TEKOCI.has(v.stanje)) znani.set(id, { ...v, stanje: IZGINIL })
  }
  if (novaTrajanja) await $.store.set(KLJUC_TRAJANJA, trajanja)

  // val = zadnja naloga: od trenutka, ko je zacel teci prvi agent po mirovanju
  if (tecejo.length > 0 && (val === null || val.zaprt)) {
    const start = Math.min(...tecejo.map(a => a.startTime))
    val = { zacetek: start, ids: [], zaprt: false }
  }
  if (val !== null) {
    const v: Val = val
    const ids = [...znani.values()].filter(a => a.zacetek >= v.zacetek).map(a => a.id)
    val = { ...v, ids, zaprt: tecejo.length === 0 }
  }

  // znani ne raste brez meje
  if (znani.size > 50) {
    const obdrzi = new Set(
      [...znani.values()].sort((a, b) => b.zacetek - a.zacetek).slice(0, 50).map(a => a.id),
    )
    for (const id of [...znani.keys()]) if (!obdrzi.has(id)) znani.delete(id)
  }

  const vrstice: Vrstica[] = [...znani.values()]
    .filter(a => TEKOCI.has(a.stanje) || (val !== null && val.ids.includes(a.id)))
    .sort((a, b) => a.zacetek - b.zacetek)

  const semafor: Vrstica[] = [...znani.values()]
    .sort((a, b) => b.zacetek - a.zacetek)
    .slice(0, 10)
    .map(a => ({ ...a, oznaka: '' }))

  await beriStanjeSeje($, zdaj)
  const p: Posnetek = {
    cas: zdaj,
    vrstice,
    val,
    pricakovano: mediana(trajanja),
    semafor,
    stanje: stanjeSeje ?? null,
    stanjeNapaka,
    stanjeCas,
    stanjeUra,
    stanjeVklop,
    kazaloHtml,
  }
  await $.state.set(REF, p)
}

function zazeniUro($: EngineInterface): void {
  // Timer je objekt s cancel(), ne funkcija: prej je bil tu ura(), ki je
  // ob drugem session.start vrgel TypeError in nove ure ni bilo
  if (ura) ura.cancel()
  ura = null
  try {
    ura = $.clock.every(URA_MS, () => {
      void osvezi($)
    })
  } catch {
    // brez ure plošča še vedno osveži ob dogodkih in pokaže »ni osvežena«
    $.ui.status('Napredek: ura ne teče – vpiši /napredek')
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const shranjeno = await $.store.get(KLJUC_TRAJANJA)
    if (Array.isArray(shranjeno)) {
      trajanja = shranjeno.filter((x: unknown): x is number => typeof x === 'number')
    }
    await $.command.register({
      name: 'napredek',
      description: 'Odpri ploščo Napredek (agenti, odstotek, preostali čas)',
    })
    zazeniUro($)
    void osvezi($)
    void $.ui.open({ id: PANE, title: NASLOV })
    return next(e)
  })

  // Ne zanašaj se samo na uro: ob zagonu agenta, ob vsaki spremembi stanja
  // seje (busy/idle) in po kompaktu osveži takoj.
  on('agent.spawn', ($, e, next) => {
    const r = next(e)
    r.then(() => osvezi($)).catch(() => undefined)
    return r
  })
  on('session.state', ($, e, next) => {
    const r = next(e)
    r.then(() => osvezi($)).catch(() => undefined)
    return r
  })
  on('session.compact', ($, e, next) => {
    const r = next(e)
    r.then(() => osvezi($)).catch(() => undefined)
    return r
  })

  on('command.run', { command: 'napredek' }, async $ => {
    // ročni /napredek je tudi zasilni ponovni zagon ure, če je zastala
    zazeniUro($)
    await osvezi($)
    await $.ui.open({ id: PANE, title: NASLOV })
    return { text: 'Plošča Napredek je odprta.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Progress, Markdown } = $.ui.resolve(e)
    const held = await $.state.get(REF)
    const p = (held.value ?? null) as Posnetek | null

    if (p === null) {
      return (
        <Box flexDirection="column">
          <Text dimColor>Berem agente …</Text>
        </Box>
      )
    }

    const zdaj = await $.clock.now()
    const zastarel = zdaj - p.cas > ZASTARELO_MS

    const tecejo = p.vrstice.filter(v => TEKOCI.has(v.stanje))
    const koncani = p.vrstice.filter(v => !TEKOCI.has(v.stanje))
    const vSkupaj = p.val ? p.val.ids.length : 0
    const vKoncanih = p.val
      ? p.vrstice.filter(v => p.val!.ids.includes(v.id) && !TEKOCI.has(v.stanje)).length
      : 0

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

    const koncan = (st: string) => st === 'completed' || st === IZGINIL
    const luc = (st: string) =>
      koncan(st) ? '🟢' : TEKOCI.has(st) || st === 'paused' ? '🟡' : '🔴'
    const semafor = p.semafor ?? []
    const st = p.stanje ?? null
    const stanjeStaro = (p.stanjeCas ?? 0) > 0 && zdaj - (p.stanjeCas ?? 0) > STANJE_STARO_MS

    return (
      <Box flexDirection="column" gap="md">
        {p.stanjeVklop === true && (
        <Box flexDirection="column" gap="sm">
          {st !== null ? (
            <Text bold>
              {st.caka > 0 ? '🔴' : '🟢'} Čaka tebe: {st.caka} · v živo danes: {st.zivo}
            </Text>
          ) : p.stanjeNapaka ? (
            <Text dimColor>Stanje seje: {p.stanjeNapaka}</Text>
          ) : (
            <Text dimColor>Stanje seje: seja še ni v kazalu</Text>
          )}
          {stanjeStaro && (
            <Text color="warning">
              ⚠ Stanje sej ni osveženo od {p.stanjeUra || min(zdaj - (p.stanjeCas ?? 0)) + ' nazaj'} – generator kazala ne teče
            </Text>
          )}
          {/* desktop pošlje Link samo za https:, Markdown pa nariše tudi file: povezave */}
          {povezaveStanja(st, p.kazaloHtml ?? '') !== '' && (
            <Markdown text={povezaveStanja(st, p.kazaloHtml ?? '')} />
          )}
        </Box>
        )}
        {zastarel && (
          <Text color="warning">⚠ Plošča ni osvežena že {min(zdaj - p.cas)} – vpiši /napredek</Text>
        )}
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
                {koncan(v.stanje) ? '✓' : '✗'} {prvaVrstica(v.opis, 60)}
              </Text>
            ))}
          </Box>
        )}
      </Box>
    )
  })
}
