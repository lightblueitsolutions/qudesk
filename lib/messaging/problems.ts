/** Why an automatic message did not go, for the Delivery log and the connection test (03 §14, D-0443). */
const REASONS: Record<string, string> = {
  stopped: "Not sent: the {person} replied STOP.",
  no_consent: "Not sent: the {person} has not agreed to messages.",
  no_mobile: "Not sent: there is no mobile number.",
  no_connection: "Not sent: this channel has no connected account.",
  no_adapter: "Not sent: this kind of account cannot send here.",
  expired: "Not sent: it was too late to be useful.",
  no_longer_true: "Not sent: it was no longer true when its turn came.",
  sender_stopped: "It was tried three times and nobody can say if it arrived.",
  sender_error: "The account keys could not be read. Save the connection again.",
  unreadable: "Its text could not be built. Check the text and the template.",
  template_id_missing: "This text has no approved template ID yet.",
  phone_number_id_missing: "The phone number ID is missing. Save the connection again.",
  // What Meta and MSG91 refuse most, from their own lists of errors.
  whatsapp_190: "WhatsApp no longer accepts the access token. Make a new one and save the connection again.",
  whatsapp_131026: "WhatsApp could not deliver it: this mobile may not use WhatsApp.",
  whatsapp_131042: "WhatsApp refused it: there is a problem with the payment method in your Meta account.",
  whatsapp_131050: "WhatsApp refused it: this mobile has blocked marketing messages from you.",
  whatsapp_132000: "WhatsApp refused it: the approved template has a different number of fields.",
  whatsapp_132001: "WhatsApp knows no approved template with this name in this language.",
  whatsapp_132015: "WhatsApp has paused this template because of low quality.",
  whatsapp_132016: "WhatsApp has switched this template off because of low quality.",
  msg91_401: "MSG91 did not accept the auth key. Save the connection again.",
};

export function problemText(code: string): string {
  const known = REASONS[code];
  if (known) return known;
  const [, provider, rest] = /^(whatsapp|msg91)_(network|no_answer|\d+)$/.exec(code) ?? [];
  if (!provider) return "It could not be sent.";
  const name = provider === "msg91" ? "MSG91" : "WhatsApp";
  if (rest === "network") return `${name} did not answer.`;
  if (rest === "no_answer") return `${name} did not say if it was sent, so nobody can say if it arrived.`;
  return `${name} ${provider === "msg91" ? "did not take it" : "refused it"} (code ${rest}).`;
}

export const STATUS_TEXT: Record<string, string> = { pending: "Waiting", sending: "Being sent", sent: "Sent", failed: "Failed", dropped: "Not sent" };
