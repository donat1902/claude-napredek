import type { AgentInfo, On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  plugin: 'napredek',
  component: 'Pane',
  requestId: 'napredek',
  surface: 'desktop',
  props: {
    title: 'Napredek',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

type Agent = {
  id: string
  description: string
  type: string
  kind: 'local_agent'
  taskStatus: string
  status: string
  label: string
  startTime: number
  cwd: string
  tokenCount: number
  tokenSamples: number[]
}

function agent(id: string, description: string, taskStatus: string, startTime: number): Agent {
  return {
    id,
    description,
    type: 'general-purpose',
    kind: 'local_agent',
    taskStatus,
    status: taskStatus === 'running' ? 'running' : 'completed',
    label: description,
    startTime,
    cwd: 'C:\\projekt',
    tokenCount: 0,
    tokenSamples: [],
  }
}

// engine pod pluginom: seznam agentov, ki ga test spreminja
function svet(on: On, zacetek: number) {
  const ura = mock.clock(on, { now: zacetek })
  mock.store(on)
  const stanje = { agenti: [] as Agent[] }
  on('agent.list', () => ({ value: stanje.agenti as unknown as AgentInfo[] }))
  on('command.register', () => ({ value: { command: 'napredek' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  return { ura, stanje }
}

async function besedilo($: any): Promise<string> {
  const ui = await $.ui.mount(PANE)
  const vse = await ui.findAll({ type: 'Text' })
  await ui.unmount()
  return vse.map((t: { text: string }) => t.text).join('\n')
}

const T0 = 1_797_000_000_000

test('agent v ozadju je viden kot »Dela agentov: 1«', async ($, on) => {
  const { ura, stanje } = svet(on, T0)
  await $.session.start({ cwd: 'C:\\projekt', surface: 'desktop', isInteractive: true })
  stanje.agenti = [agent('a1', 'Gradnja knjige blagajne (test)', 'running', T0)]
  await ura.advance(5000)
  const t = await besedilo($)
  expect(t).toContain('Dela agentov: 1')
  expect(t).toContain('Gradnja knjige blagajne')
})

test('drugi session.start (po kompaktu/ponovnem zagonu) ne zlomi ure', async ($, on) => {
  const { ura, stanje } = svet(on, T0)
  await $.session.start({ cwd: 'C:\\projekt', surface: 'desktop', isInteractive: true })
  await ura.advance(5000)
  // isti modul dobi session.start še enkrat: stara koda je tu klicala ura() in padla
  await $.session.start({ cwd: 'C:\\projekt', surface: 'desktop', isInteractive: true })
  stanje.agenti = [agent('a2', 'Agent po kompaktu', 'running', T0 + 60_000)]
  await ura.advance(5000)
  const t = await besedilo($)
  expect(t).toContain('Dela agentov: 1')
  expect(t).not.toContain('ni osvežena')
})

test('končan agent, ki ga engine pozabi, ostane v semaforju kot 🟢', async ($, on) => {
  const { ura, stanje } = svet(on, T0)
  await $.session.start({ cwd: 'C:\\projekt', surface: 'desktop', isInteractive: true })
  stanje.agenti = [agent('a3', 'Pospeši izračun starosti', 'running', T0)]
  await ura.advance(5000)
  stanje.agenti = [] // engine je nalogo odvrgel, preden smo videli »completed«
  await ura.advance(5000)
  const t = await besedilo($)
  expect(t).toContain('🟢 Pospeši izračun starosti')
  expect(t).toContain('Noben agent ne dela')
})

test('zastala ura se pokaže kot opozorilo, ne kot tiho »Noben agent ne dela«', async ($, on) => {
  // ura, ki ne teče: every je zavrnjen, čas premikamo sami
  let zdaj = T0
  mock.store(on)
  const stanje = { agenti: [] as Agent[] }
  on('clock.now', () => ({ value: zdaj }))
  on('clock.every', () => ({ deny: 'ura ustavljena v testu' }))
  on('agent.list', () => ({ value: stanje.agenti as unknown as AgentInfo[] }))
  on('command.register', () => ({ value: { command: 'napredek' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: 'C:\\projekt', surface: 'desktop', isInteractive: true })
  // posnetek ob T0 (ročni /napredek počaka na osvežitev)
  await $.command.run({ command: 'napredek', args: '' } as never)
  stanje.agenti = [agent('a4', 'Nevidni agent', 'running', T0)]
  zdaj = T0 + 60_000
  const t = await besedilo($)
  expect(t).toContain('ni osvežena')
})

// STANJE SEJE (neobvezno): kazalo zunanjega generatorja, pot v NAPREDEK_KAZALO
const KAZALO = JSON.stringify({
  cas: '2026-12-23T21:30:00',
  cas_ms: T0,
  kazalo: 'C:\\stanje\\vse_seje.html',
  po_cli: {
    'cli-razvoj': {
      seja: 'razvoj',
      ime: 'Razvoj',
      caka: 3,
      zivo: 5,
      agentov: 1,
      html: 'C:\\stanje\\seje\\razvoj.html',
    },
  },
})

async function drevo($: any): Promise<{ besedila: string; povezave: string[] }> {
  const ui = await $.ui.mount(PANE)
  const vse = await ui.findAll({ type: 'Text' })
  const md = await ui.findAll({ type: 'Markdown' })
  await ui.unmount()
  const mdBesedilo = md.map((m: { text?: string; props?: { text?: string } }) => m.text ?? m.props?.text ?? '').join('\n')
  return {
    besedila: vse.map((t: { text: string }) => t.text).join('\n'),
    povezave: [...mdBesedilo.matchAll(/\]\(([^)]+)\)/g)].map(m => m[1] ?? ''),
  }
}

test('stanje seje: »Čaka tebe: N« in povezava na ploščo seje', async ($, on) => {
  const { ura } = svet(on, T0)
  on('session.id', () => ({ value: 'cli-razvoj' }))
  on('env.get', () => ({ value: 'C:\\stanje\\_kazalo.json' }))
  on('fs.read', () => ({ value: KAZALO }))
  await $.session.start({ cwd: 'C:\\projekt', surface: 'desktop', isInteractive: true })
  await ura.advance(5000)
  const d = await drevo($)
  expect(d.besedila).toContain('Čaka tebe: 3')
  expect(d.besedila).toContain('v živo danes: 5')
  expect(d.povezave).toContain('file:///C:/stanje/seje/razvoj.html')
  expect(d.povezave).toContain('file:///C:/stanje/vse_seje.html')
})

test('stanje seje: seja brez vpisa in manjkajoče kazalo ne zlomita plošče', async ($, on) => {
  const { ura, stanje } = svet(on, T0)
  on('session.id', () => ({ value: 'neznana-seja' }))
  on('env.get', () => ({ value: 'C:\\stanje\\_kazalo.json' }))
  on('fs.read', () => ({ deny: 'ni datoteke' }))
  await $.session.start({ cwd: 'C:\\projekt', surface: 'desktop', isInteractive: true })
  stanje.agenti = [agent('a5', 'Agent brez kazala', 'running', T0)]
  await ura.advance(5000)
  const d = await drevo($)
  expect(d.besedila).toContain('Dela agentov: 1')
  expect(d.besedila).toContain('kazala stanja sej ni mogoče prebrati')
  expect(d.povezave).toEqual([])
})

test('stanje seje: seja, ki je ni v kazalu, in zastarelo kazalo', async ($, on) => {
  const { ura } = svet(on, T0)
  on('session.id', () => ({ value: 'druga-seja' }))
  on('env.get', () => ({ value: 'C:\\stanje\\_kazalo.json' }))
  on('fs.read', () => ({ value: KAZALO }))
  await $.session.start({ cwd: 'C:\\projekt', surface: 'desktop', isInteractive: true })
  await ura.advance(5000)
  let d = await drevo($)
  expect(d.besedila).toContain('seja še ni v kazalu')
  expect(d.besedila).not.toContain('ni osveženo')
  // kazalo ostane ob T0, ura gre 10 min naprej: zanka ne teče
  await ura.advance(10 * 60 * 1000)
  d = await drevo($)
  expect(d.besedila).toContain('Stanje sej ni osveženo od 21:30')
})

test('brez NAPREDEK_KAZALO dela stanja seje ni, plošča agentov dela', async ($, on) => {
  const { ura, stanje } = svet(on, T0)
  on('env.get', () => ({ value: undefined }))
  on('fs.read', () => ({ value: KAZALO }))
  await $.session.start({ cwd: 'C:\\projekt', surface: 'desktop', isInteractive: true })
  stanje.agenti = [agent('a6', 'Agent brez stanja', 'running', T0)]
  await ura.advance(5000)
  const d = await drevo($)
  expect(d.besedila).toContain('Dela agentov: 1')
  expect(d.besedila).not.toContain('Stanje seje')
  expect(d.besedila).not.toContain('Čaka tebe')
  expect(d.povezave).toEqual([])
})
