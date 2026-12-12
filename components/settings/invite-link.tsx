"use client";

import { useState } from "react";
import { CopyButton } from "./copy-button";
import { PasswordFields } from "./password-fields";

/** The invite link once made (D-0149): shown only now, never again. Share it privately. */
export function InviteLinkPanel({ link, name }: { link: string; name?: string }) {
  const text = encodeURIComponent(`${name ? `${name}, here` : "Here"} is your link to set your password. It works once, for 3 days: ${link}`);
  return (
    <div className="flex flex-col gap-2 rounded-panel border border-ok bg-ok-bg/40 p-4" data-testid="invite-link">
      <p className="text-table font-semibold text-ink">Invite link ready</p>
      <p className="text-caption text-ink-2">Send it to them privately. It works once, for 3 days, and is shown only now. Making a new link cancels this one.</p>
      <div className="flex flex-wrap items-center gap-2">
        <input readOnly value={link} className="qd-input min-w-0 flex-1 font-mono text-caption" aria-label="Invite link" onFocus={(e) => e.currentTarget.select()} />
        <CopyButton value={link} label="Copy the invite link" />
        <a className="qd-btn qd-btn--secondary qd-btn--sm" href={`https://wa.me/?text=${text}`} target="_blank" rel="noreferrer">Share on WhatsApp</a>
      </div>
    </div>
  );
}

/** How a new user gets their first password (v4.1 §5.2): an invite link (default) or typed by the admin. */
export function FirstPassword({ error, noAdminSet = false, lockForce = false }: { error?: string; noAdminSet?: boolean; lockForce?: boolean }) {
  const [route, setRoute] = useState<"invite" | "set">("invite");
  // v6.1 §5.2: a role limited to invite links gets only the link, nothing to choose.
  if (noAdminSet) return <input type="hidden" name="first_password" value="invite" />;
  return (
    <div className="flex flex-col gap-3">
      <div role="radiogroup" aria-label="First password" className="flex flex-col gap-2">
        <label className="flex items-start gap-2 text-table">
          <input type="radio" name="first_password" value="invite" checked={route === "invite"} onChange={() => setRoute("invite")} className="mt-1" />
          <span>Send an invite link <span className="qd-help block">They set their own password from a link that works once, for 3 days. You copy or share the link after saving.</span></span>
        </label>
        <label className="flex items-start gap-2 text-table">
          <input type="radio" name="first_password" value="set" checked={route === "set"} onChange={() => setRoute("set")} className="mt-1" />
          <span>Set the password myself <span className="qd-help block">Type it twice and give it to them privately.</span></span>
        </label>
      </div>
      {route === "set" ? <PasswordFields error={error} lockForce={lockForce} /> : null}
    </div>
  );
}
