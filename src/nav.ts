export type PageId = 'correlation' | 'history' | 'items' | 'settings'

export type SettingsSection = 'account' | 'tracking' | 'correlations' | 'health' | 'data' | 'install'

/** Goes to a page; `section` deep-links into a Settings group (ignored for other pages). */
export type Navigate = (page: PageId, section?: SettingsSection) => void
