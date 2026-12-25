export type Vrstica = {
  id: string
  opis: string
  oznaka: string
  stanje: string
  zacetek: number
}

export type Val = {
  zacetek: number
  ids: string[]
  zaprt: boolean
}

// STANJE SEJE (neobvezno): ena vrstica iz kazala (spremenljivka okolja NAPREDEK_KAZALO) za to sejo
export type StanjeSeje = {
  seja: string
  ime: string
  caka: number
  zivo: number
  agentov: number
  html: string
}

export type Posnetek = {
  cas: number
  vrstice: Vrstica[]
  val: Val | null
  pricakovano: number
  semafor?: Vrstica[]
  // null = seja še ni v registru; undefined = še ni prebrano (stari posnetek)
  stanje?: StanjeSeje | null
  // napaka pri branju kazala (ločeno od »seja ni v registru«)
  stanjeNapaka?: string
  // kdaj je generator zadnjič napisal kazalo (ms) in ura HH:MM za opozorilo
  stanjeCas?: number
  stanjeUra?: string
  // ali je stanje seje vklopljeno (NAPREDEK_KAZALO nastavljen) in pot do strani vseh sej
  stanjeVklop?: boolean
  kazaloHtml?: string
}

declare module 'claude-code' {
  interface PluginState {
    napredek: { posnetek: Posnetek | null }
  }
}
