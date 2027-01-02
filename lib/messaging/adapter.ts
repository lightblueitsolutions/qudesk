/**
 * One adapter interface (03 §14 Integrations): exactly one SMS provider (MSG91 flows,
 * which carry the DLT template) and Meta's WhatsApp Cloud API. A test provider exists
 * only where QD_MESSAGING_TEST_PROVIDER=1, for previews and the phase checks.
 */
export type Channel = "sms" | "whatsapp";
export type ProviderKey = "msg91" | "whatsapp_cloud" | "test";

export interface OutgoingMessage {
  to: string; // E.164
  /** The filled text, for providers that take free text and for the test provider. */
  text: string;
  /** DLT flow id (MSG91) or approved template name (WhatsApp). */
  templateId: string | null;
  /** WhatsApp: the language the template was approved in, such as en_US. Null means en or ml. */
  templateLanguage: string | null;
  /** Values in the order the template's {{fields}} appear. */
  variables: string[];
  language: "en" | "ml";
  /** A one-time code. WhatsApp takes those only in a template with a button that copies the code. */
  code?: string;
}

export type SendResult = { ok: true; id: string | null } | { ok: false; error: string; retry: boolean };

export interface MessagingAdapter {
  send(message: OutgoingMessage): Promise<SendResult>;
}

export const PROVIDER_FIELDS: Record<ProviderKey, { key: string; secret: boolean; optional?: boolean }[]> = {
  msg91: [{ key: "authkey", secret: true }],
  whatsapp_cloud: [{ key: "access_token", secret: true }, { key: "phone_number_id", secret: false },
    // Meta signs the replies it hands on with this one. Without it no reply is believed (D-0443).
    { key: "app_secret", secret: true, optional: true }],
  test: [{ key: "token", secret: true }],
};

export const CHANNEL_PROVIDER: Record<Channel, ProviderKey> = { sms: "msg91", whatsapp: "whatsapp_cloud" };

export const testProviderAllowed = () => process.env.QD_MESSAGING_TEST_PROVIDER === "1";

type Fetch = typeof fetch;
const TIMEOUT_MS = 10_000;

function failure(status: number, error: string): SendResult {
  // 4xx other than rate limits will fail again; 5xx and 429 are retried.
  return { ok: false, error: error.slice(0, 200), retry: status === 429 || status >= 500 };
}

/** These say that the message never left. After any other silence it may have arrived. */
const NEVER_LEFT = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT"]);

/**
 * No answer. Sent again only if it never left, or if it is a code: somebody waits for that one, and a second copy does no
 * harm. Neither provider takes a key against repeats, so any other message would come twice (D-0440).
 */
function silence(name: string, m: OutgoingMessage, e?: unknown): SendResult {
  const cause = (e as { cause?: { code?: string } } | undefined)?.cause?.code;
  if (cause && NEVER_LEFT.has(cause)) return { ok: false, error: `${name}_network`, retry: true };
  return { ok: false, error: `${name}_no_answer`, retry: !!m.code };
}
/** A gateway that got no answer from the provider behind it. */
const isSilence = (status: number) => status === 502 || status === 504 || status === 520 || status === 524;

export function msg91Adapter(keys: Record<string, string>, sender: string | null, f: Fetch = fetch): MessagingAdapter {
  return {
    async send(m) {
      if (!m.templateId) return { ok: false, error: "template_id_missing", retry: false };
      const recipient: Record<string, string> = { mobiles: m.to.replace(/\D/g, "") };
      m.variables.forEach((v, i) => (recipient[`VAR${i + 1}`] = v));
      try {
        const res = await f("https://control.msg91.com/api/v5/flow/", {
          method: "POST",
          headers: { authkey: keys.authkey ?? "", "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ flow_id: m.templateId, sender: sender ?? undefined, unicode: m.language === "ml" ? 1 : 0, recipients: [recipient] }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const body = (await res.json().catch(() => null)) as { type?: string; message?: string } | null;
        if (isSilence(res.status) || (res.ok && !body)) return silence("msg91", m);
        if (res.ok && body?.type === "success") return { ok: true, id: body.message ?? null };
        return failure(res.status, `msg91_${res.status}`);
      } catch (e) {
        return silence("msg91", m, e);
      }
    },
  };
}

/** Meta's own codes for "too fast" and "not now". It answers some of them with 400, like a message it will never take. */
const META_LATER = new Set([1, 2, 4, 80007, 130429, 131000, 131016, 131056, 131057, 133004]);

export function whatsappCloudAdapter(keys: Record<string, string>, f: Fetch = fetch): MessagingAdapter {
  return {
    async send(m) {
      if (!m.templateId) return { ok: false, error: "template_id_missing", retry: false };
      const phoneId = (keys.phone_number_id ?? "").replace(/\D/g, "");
      if (!phoneId) return { ok: false, error: "phone_number_id_missing", retry: false };
      try {
        const res = await f(`https://graph.facebook.com/v26.0/${phoneId}/messages`, {
          method: "POST",
          headers: { authorization: `Bearer ${keys.access_token ?? ""}`, "content-type": "application/json" },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: m.to,
            type: "template",
            template: {
              name: m.templateId,
              language: { code: m.templateLanguage ?? (m.language === "ml" ? "ml" : "en") },
              components: m.code
                ? [{ type: "body", parameters: [{ type: "text", text: m.code }] }, { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: m.code }] }]
                : m.variables.length ? [{ type: "body", parameters: m.variables.map((text) => ({ type: "text", text })) }] : [],
            },
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const body = (await res.json().catch(() => null)) as { messages?: { id?: string }[]; error?: { code?: number } } | null;
        if (res.ok && !body) return silence("whatsapp", m);
        if (res.ok && body?.messages?.[0]?.id) return { ok: true, id: body.messages[0].id };
        const code = body?.error?.code;
        if (typeof code !== "number" && isSilence(res.status)) return silence("whatsapp", m);
        if (typeof code !== "number") return failure(res.status, `whatsapp_${res.status}`);
        return { ok: false, error: `whatsapp_${code}`, retry: res.status === 429 || res.status >= 500 || META_LATER.has(code) };
      } catch (e) {
        return silence("whatsapp", m, e);
      }
    },
  };
}

/** Accepts everything and sends nothing. */
export const testAdapter: MessagingAdapter = {
  async send() {
    return { ok: true, id: `test-${Math.random().toString(36).slice(2, 10)}` };
  },
};

export function adapterFor(provider: string, keys: Record<string, string>, sender: string | null, f: Fetch = fetch): MessagingAdapter | null {
  if (provider === "msg91") return msg91Adapter(keys, sender, f);
  if (provider === "whatsapp_cloud") return whatsappCloudAdapter(keys, f);
  if (provider === "test" && testProviderAllowed()) return testAdapter;
  return null;
}
