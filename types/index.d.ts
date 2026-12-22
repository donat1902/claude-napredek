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

export type Posnetek = {
  cas: number
  vrstice: Vrstica[]
  val: Val | null
  pricakovano: number
  semafor?: Vrstica[]
}

declare module 'claude-code' {
  interface PluginState {
    napredek: { posnetek: Posnetek | null }
  }
}
