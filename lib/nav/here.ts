/** True where the address is one of these, or lies under one. In a file of its own: the menu in the browser needs this, not how a menu is made. */
export const isHere = (paths: string[], path: string) => paths.some((p) => path === p || path.startsWith(`${p}/`));
