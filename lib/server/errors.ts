/**
 * Plain-language messages for the stable error codes raised by database functions
 * (`QD:<code>`). Text may use label placeholders; screens format it with `t()`.
 */
export const ERROR_MESSAGES: Record<string, string> = {
  not_signed_in: "Your session has ended. Sign in again.",
  forbidden: "Your role does not allow this.",
  location_forbidden: "You do not have access to that {location}.",
  scope_forbidden: "You do not have access to that record.",
  not_found: "That record no longer exists.",
  invalid_setting: "That value is not allowed here.",
  setting_level_not_allowed: "This setting cannot be changed at this level.",
  needs_connection: "Connect an SMS or WhatsApp account first.",
  unknown_setting: "That setting does not exist.",
  unknown_label: "That word does not exist.",
  invalid_label: "Enter 1 to 40 characters for each form.",
  invalid_username: "Use 3 to 30 lowercase letters, digits, _ or -.",
  username_taken: "That username is taken.",
  invalid_email: "Enter a valid email address.",
  email_taken: "That email is already used by another account.",
  invalid_phone: "Enter the number with its country code, for example +91 98765 43210.",
  invalid_name: "Enter a name.",
  invalid_role: "Choose a role.",
  location_required: "Choose at least one {location}.",
  cannot_grant_more_than_own: "You cannot give permissions you do not hold yourself.",
  super_admin_role_locked: "The super admin role cannot be changed.",
  role_in_use: "Move the {user_plural} on this role to another role first.",
  last_super_admin: "The organisation needs at least one active super admin.",
  cannot_change_self: "You cannot change your own status.",
  invalid_status: "That status is not allowed.",
  invalid_location_code: "That ID does not match the organisation's {location} ID format.",
  location_code_taken: "Another {location} already uses that ID.",
  location_id_format_locked: "The {location} ID format is locked once a {location} exists.",
  invalid_time_zone: "Choose a time zone from the list.",
  invalid_slug: "Use 1 to 40 lowercase letters, digits or -.",
  slug_taken: "That address is taken.",
  invalid_plan: "Choose an active plan.",
  reason_required: "Give a reason of at least 5 characters.",
  unknown_permission: "One of the permissions does not exist.",
  client_event_id_reused: "Something went wrong. Refresh and try again.",
};

export function messageFor(code: string): string {
  return ERROR_MESSAGES[code] ?? "Something went wrong. Refresh and try again.";
}
