import type { Ctx } from "./context";
import { CSS, SCRIPT } from "./page-assets";
import { html, Html, t, type Part } from "./html";

export function page(c: Pick<Ctx, "nonce" | "me">, title: string, body: Html): string {
  const me = c.me;
  return "<!doctype html>" + html`<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>${title} - Admin console</title><style nonce="${c.nonce}">${new Html(CSS)}</style></head>
<body><header><strong>Admin console</strong><span>QuDesk</span>${me && html`<span>Product ID <span class="key">${me.product_id}</span></span>
<form method="post" action="/sign-out"><button>Sign out</button></form>`}</header>
${me && html`<nav aria-label="Pages"><a href="/">${t("{Organisation_plural}")}</a><a href="/plans">Plans</a><a href="/activity">Console activity</a><a href="/me">My sign-in</a></nav>`}
<main><h1>${title}</h1>${body}</main><script nonce="${c.nonce}">${new Html(SCRIPT)}</script></body></html>`.text;
}

export const error = (text: string | null | undefined) => (text ? html`<p class="bad" role="alert">${text}</p>` : null);
export const said = (text: string | null | undefined) => (text ? html`<p class="said" role="status">${text}</p>` : null);

export interface FieldOptions { value?: string; type?: string; hint?: Part; required?: boolean; attrs?: Part; id?: string }
export const input = (name: string, label: string, o: FieldOptions = {}) => html`<label for="${o.id ?? name}">${label}</label>
<input id="${o.id ?? name}" name="${name}" type="${o.type ?? "text"}" value="${o.value ?? ""}"${o.required === false ? "" : html` required`}${o.hint ? html` aria-describedby="${o.id ?? name}-hint"` : ""} ${o.attrs ?? ""}>${o.hint ? html`<p class="hint" id="${o.id ?? name}-hint">${o.hint}</p>` : ""}`;

export const password = (name: string, label: string, autocomplete: "current-password" | "new-password", hint?: string) => html`<label for="${name}">${label}</label>
<div class="with"><input id="${name}" name="${name}" type="password" required autocomplete="${autocomplete}" maxlength="72"${hint ? html` aria-describedby="${name}-hint"` : ""}>
<button type="button" data-show="${name}" aria-pressed="false" aria-label="Show or hide ${label.toLowerCase()}">Show</button></div>${hint ? html`<p class="hint" id="${name}-hint">${hint}</p>` : ""}`;

/** A code of 6 digits, or a backup code where one may stand in. */
export const codeField = (name: string, label: string, hint?: string, id?: string) =>
  input(name, label, { hint, id, attrs: html`autocomplete="one-time-code" maxlength="20" autocapitalize="none" spellcheck="false"` });

/** Every change asks for the second step again when the last one is older than 5 minutes (D-0365). */
export const freshStep = (c: Pick<Ctx, "me">, id?: string) =>
  c.me?.confirmed ? null : codeField("step_code", "Code from your authenticator app", "Or one of your backup codes. Asked again when the last code is older than 5 minutes.", id);

export const copyButton = (text: string, what: string) => html`<button type="button" data-copy="${text}" aria-label="Copy ${what}">Copy</button>`;
