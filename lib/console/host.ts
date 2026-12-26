/**
 * The address of the Product Admin Console (v8.1 §24.1). On this address only the console
 * answers; on every other address the console does not exist. CONSOLE_HOST changes it for tests.
 */
export const CONSOLE_PATH = "/pac";
export const consoleHost = () => (process.env.CONSOLE_HOST || "product.admin.console.qudesk.in").toLowerCase();

/** A Host header may carry a port and a closing dot; both are the same place. */
export const isConsoleHost = (host: string | null | undefined) =>
  !!host && host.toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "") === consoleHost();
