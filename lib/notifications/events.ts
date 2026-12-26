/**
 * Every notice QuDesk sends to a staff member (standard §11.3, D-0445). The database sends them (private.notify):
 * always in the app, by email when the organisation switched that on, and a security notice always by email too.
 * A test compares this list with the database.
 */
export interface NoticeEvent {
  key: string;
  /** In Settings, Messaging: what happened. {placeholders} are the organisation's own words. */
  label: string;
  /** Its email can't be switched off. */
  security: boolean;
  /** Has a text for SMS and WhatsApp (Settings, Message texts). */
  mobile?: boolean;
  subject: string;
  /** What to do, below the text of the notice. */
  advice: string;
}

const NOT_ME = "If this was not you, sign in, open My profile, change your password and sign out the other devices. Then tell your administrator.";
const NOT_ASKED = "If you did not expect this, speak to your administrator.";

export const EVENTS: readonly NoticeEvent[] = [
  { key: "display.offline", label: "{Counter_type.display} offline for 5 minutes, to managers", security: false, mobile: true, subject: "A display is offline", advice: "Check that it has power and internet." },
  { key: "users.super_admin_offered", label: "Super Admin role offered to you", security: false, subject: "You are offered the Super Admin role", advice: NOT_ASKED },
  { key: "users.super_admin_changed", label: "Super Admin role handed over", security: false, subject: "The Super Admin role changed", advice: NOT_ASKED },
  { key: "security.password_changed", label: "Password changed", security: true, subject: "Your password was changed", advice: NOT_ME },
  { key: "security.new_device", label: "Sign-in from a new device", security: true, subject: "New sign-in to your account", advice: NOT_ME },
  { key: "security.two_factor_changed", label: "Two-factor sign-in changed", security: true, subject: "Your two-factor sign-in was changed", advice: NOT_ME },
  { key: "security.code_mobile", label: "Mobile confirmed for sign-in codes", security: true, subject: "Sign-in codes can now go to your mobile",
    advice: "If this was not you, sign in, open My profile and change your password: that takes the mobile off again. Then sign out the other devices and tell your administrator." },
  { key: "security.backup_code_used", label: "Backup code used", security: true, subject: "A backup code was used", advice: NOT_ME },
  { key: "users.two_factor_required", label: "Two-factor sign-in required", security: true, subject: "Set up two-factor sign-in", advice: "Sign in and open My profile to set it up." },
  { key: "users.two_factor_reset", label: "Two-factor sign-in reset", security: true, subject: "Your two-factor sign-in was reset", advice: NOT_ASKED },
];
