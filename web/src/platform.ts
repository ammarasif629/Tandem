/** The page always runs on the same computer as Tandem. */
export const isMac = /^Mac/.test(navigator.platform)
export const system = isMac ? 'Mac' : 'Windows'
export const shortcut = (key: string) => isMac ? `⌘${key}` : `Ctrl+${key}`
