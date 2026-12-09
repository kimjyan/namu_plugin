export type Doc = { title: string; url: string; body: string; sections?: { ids: string[]; offset: number }[] }

export type View = {
  /** Titles visited before the current one, oldest first. */
  history: string[]
  doc?: Doc
  /** What to show instead of a document: an error or a missing article. */
  message?: string
  page: number
  isLoading: boolean
  showLinks: boolean
}

declare module 'claude-code' {
  interface PluginState {
    namu: { view: Shaped<View> }
  }
}
