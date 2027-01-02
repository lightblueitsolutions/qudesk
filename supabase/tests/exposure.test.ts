/**
 * Function exposure and policy audit (07 §6): anon can run only the gated sign-in
 * helpers; no policy calls a function per row; every function pins search_path.
 */
import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, db } from "./helpers";

afterAll(closeDb);

// Each of these checks the server secret first. Later phases add the display-device and
// booking-link functions here, each with its own test.
const ANON_ALLOWED = [
  "ai_connection_open", "auth_authenticator_save", "auth_backup_code_use", "auth_code_deliver", "auth_device_trusted", "auth_invite_accept", "auth_invite_info", "auth_login_lookup", "auth_login_result", "auth_mobile_way", "auth_otp_can_try", "auth_otp_request",
  "auth_otp_result", "auth_record_sign_in", "auth_resolve_identifier", "auth_second_step_done", "auth_session_check", "auth_session_complete", "auth_totp_enrol", "auth_totp_get", "auth_totp_result", "auth_trust_device", "auth_try_done", "auth_two_factor_state",
  "auth_username_available",
  "console_activity", "console_add_term", "console_admins", "console_app_done", "console_app_try", "console_cancel_term", "console_change_password", "console_change_plan", "console_confirm_done", "console_confirm_try", "console_create_organisation", "console_delete_organisation", "console_deletion", "console_details_done", "console_details_try", "console_email_again", "console_email_done", "console_mails_due", "console_mails_sent", "console_new_backup_codes", "console_organisation", "console_organisation_use", "console_organisations", "console_plans", "console_record_payment", "console_refresh_demo", "console_replace_app", "console_rescue_super_admin", "console_reset_admin", "console_reverse_payment", "console_save_plan", "console_session", "console_set_status", "console_set_up_finish", "console_set_up_open", "console_set_up_save", "console_set_up_state", "console_sign_out", "console_support_view",
  "display_feed", "display_heartbeat", "display_pair_start",
  "job_kick_ok", "link_confirm", "link_day", "link_meta", "link_request_code", "link_verify_code", "messaging_inbound", "messaging_keys", "messaging_reply", "messaging_test_result", "outbox_done", "outbox_take",
  "qr_open", "qr_register", "staff_email_sent",
];

describe("function exposure", () => {
  it("anon can execute only the allow-listed public functions", async () => {
    const r = await (await db()).query(`
      select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute') order by 1`);
    expect(r.rows.map((x) => x.proname)).toEqual(ANON_ALLOWED);
  });

  it("anon and authenticated cannot execute any private function except the policy helpers", async () => {
    const r = await (await db()).query(`
      select p.proname, has_function_privilege('authenticated', p.oid, 'execute') as auth,
             has_function_privilege('anon', p.oid, 'execute') as anon
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' order by 1`);
    const policyHelpers = ["branch_people", "branch_providers", "current_entity_id", "has_all_locations", "has_permission", "is_product_admin", "is_super_admin", "my_location_ids", "my_permissions", "my_realtime_topics"];
    expect(r.rows.filter((x) => x.anon).map((x) => x.proname)).toEqual([]);
    expect(r.rows.filter((x) => x.auth).map((x) => x.proname).sort()).toEqual(policyHelpers);
  });

  it("job functions are callable only by the service role", async () => {
    const r = await (await db()).query(`
      select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname like 'job\\_%' and has_function_privilege('authenticated', p.oid, 'execute')`);
    expect(r.rows).toEqual([]);
  });

  it("every security definer function pins search_path", async () => {
    const r = await (await db()).query(`
      select n.nspname || '.' || p.proname as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'private') and p.prosecdef
        and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')`);
    expect(r.rows.map((x) => x.f)).toEqual([]);
  });
});

describe("policy audit", () => {
  it("no policy calls auth or a helper per row", async () => {
    const r = await (await db()).query(`select tablename, policyname, coalesce(qual, '') || ' ' || coalesce(with_check, '') as expr from pg_policies`);
    const bad = r.rows.filter((p) => {
      // Remove every scalar subquery "(SELECT ...)" and check that no function call remains.
      let e: string = p.expr;
      let prev = "";
      while (prev !== e) { prev = e; e = e.replace(/\(\s*SELECT\s[^()]*(\([^()]*\)[^()]*)*\)/gi, "(subquery)"); }
      return /\b(auth|private|public)\.[a-z_]+\(/i.test(e);
    });
    expect(bad.map((p) => `${p.tablename}.${p.policyname}: ${p.expr}`)).toEqual([]);
  });

  it("no insert, update or delete policy exists for signed-in users", async () => {
    // The scheduler's own two policies are not ours. Uploads go straight to Supabase's storage, which
    // only a real stack has (D-0268): there, and only there, four policies let a person add and
    // remove files in the folder of their own organisation (tests/stack/files-wall.test.ts).
    const files = process.env.QD_TEST_ON_SUPABASE === "1"
      ? ["brand_tenant_delete DELETE", "brand_tenant_insert INSERT", "voice_tenant_delete DELETE", "voice_tenant_insert INSERT"] : [];
    const r = await (await db()).query(`select schemaname, policyname, cmd from pg_policies where cmd <> 'SELECT' and schemaname <> 'cron' order by policyname`);
    expect(r.rows.filter((p) => p.schemaname !== "storage")).toEqual([]);
    expect(r.rows.map((p) => `${p.policyname} ${p.cmd}`)).toEqual(files);
  });

  it("signed-in users hold no write grants on public tables", async () => {
    const r = await (await db()).query(`
      select table_name, privilege_type from information_schema.role_table_grants
      where table_schema = 'public' and grantee in ('anon', 'authenticated') and privilege_type <> 'SELECT'`);
    expect(r.rows).toEqual([]);
  });

  it("every public function is in the security review", async () => {
    const review = readFileSync("docs/security-review.md", "utf8");
    const r = await (await db()).query(`
      select distinct p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prokind = 'f' order by 1`);
    const missing = r.rows.map((x) => x.proname as string).filter((n) => !review.includes(`| \`${n}\` |`));
    expect(missing).toEqual([]);
  });

  it("the security review says how many functions work without a sign-in, and each asks for the server's secret", async () => {
    const said = Number(/`anon` can execute only the (\d+) functions/.exec(readFileSync("docs/security-review.md", "utf8"))![1]);
    const r = await (await db()).query(`
      select p.proname, p.prosrc ~ 'check_server_secret|console_(admin|writer|begin)[(]' as asks from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prokind = 'f' and has_function_privilege('anon', p.oid, 'execute')
        and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')`);
    expect(r.rows.length).toBe(said);
    expect(r.rows.filter((x) => !x.asks).map((x) => x.proname)).toEqual([]);
  });
});
