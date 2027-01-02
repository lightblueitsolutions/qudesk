/**
 * What every signed-in page needs from the offline store, for signing out. Loaded in one piece just after the page (speed budget,
 * D-0170): a second piece could be missing at the moment the internet is.
 */
export const offlineAtHand = () => import("./leaving");
