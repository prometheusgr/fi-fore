/**
 * Authentication and session management for server-mode login (#107).
 *
 * Sits directly on `HouseholdRegistry` (#106) — not the per-household
 * `ServiceContainer` — because everything this class does happens *before*
 * a household database is chosen:
 *
 *   request -> session -> member -> household id -> DatabaseManager -> ServiceContainer
 *              ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
 *              this class
 *
 * Owns the `member_credentials` and `sessions` tables (registry migration
 * 002) via `HouseholdRegistry.getRawDatabase()`. Both are auth-scheme
 * concerns layered onto the household/member identity model, not part of it
 * — see the "Where the password hash lives" decision in
 * docs/HOUSEHOLD_MEMBER_MODEL.md.
 */

import * as crypto from "node:crypto";
import { HouseholdRegistry, HouseholdMember } from "../database/HouseholdRegistry";
import { DatabaseManager } from "../database/DatabaseManager";
import { hashPassword, verifyPassword } from "./PasswordHasher";

export interface BootstrapHouseholdInput {
  householdName: string;
  displayName: string;
  email: string;
  password: string;
}

export interface AuthenticatedMember {
  member: HouseholdMember;
  householdId: string;
}

export interface Session {
  id: string;
  memberId: number;
  householdId: string;
  expiresAt: string;
}

/** Length, in bytes, of a minted session id before hex-encoding */
const SESSION_ID_BYTES = 32;

/**
 * Session lifetime. A deliberate fixed constant for v1, not a user-facing
 * setting — "how long should I stay logged in" is a real preference in
 * general, but v1 has no settings surface for it yet and 30 days matches
 * common practice for a household finance app that isn't handling payment
 * credentials. Revisit if a user-facing session-length preference is ever
 * requested; tracked as a possible follow-up rather than built speculatively
 * now (Simplicity over Complexity).
 *
 * Exported so routes/auth.ts's cookie Max-Age derives from this single
 * value instead of duplicating the number — a cookie that outlived its
 * session would merely mean a stale request hits a 401 sooner, but there is
 * no reason to let the two drift when one can just import the other.
 */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export class AuthService {
  constructor(private registry: HouseholdRegistry) {}

  /**
   * Set (or replace) a member's password credential.
   *
   * Separate from member creation: a member can exist with no credentials
   * yet (invited but not activated — the state #108's invite flow needs),
   * and `authenticate()` treats that the same as a wrong password rather than
   * a distinct case, so a login attempt cannot be used to probe which
   * invited emails exist.
   */
  public async setPassword(memberId: number, password: string): Promise<void> {
    if (!password) {
      throw new Error("Password is required.");
    }
    const hash = await hashPassword(password);
    this.registry
      .getRawDatabase()
      .prepare(
        `INSERT INTO member_credentials (member_id, password_hash, updated_at)
         VALUES (?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(member_id) DO UPDATE SET
           password_hash = excluded.password_hash,
           updated_at = CURRENT_TIMESTAMP`,
      )
      .run(memberId, hash);
  }

  /**
   * Authenticate an email/password pair.
   *
   * Returns null uniformly for "no such member", "member has no credentials
   * yet", and "wrong password" — the login form must not distinguish these,
   * or it becomes an oracle for which emails are registered.
   */
  public async authenticate(
    email: string,
    password: string,
  ): Promise<AuthenticatedMember | null> {
    const member = this.registry.findMemberByEmail(email);
    if (!member) return null;

    const credentialRow = this.registry
      .getRawDatabase()
      .prepare(
        "SELECT password_hash FROM member_credentials WHERE member_id = ?",
      )
      .get(member.id) as { password_hash: string } | undefined;
    if (!credentialRow) return null;

    const valid = await verifyPassword(password, credentialRow.password_hash);
    if (!valid) return null;

    return { member, householdId: member.householdId };
  }

  /** Mint a new session for an already-authenticated member */
  public async createSession(
    memberId: number,
    householdId: string,
  ): Promise<Session> {
    const id = crypto.randomBytes(SESSION_ID_BYTES).toString("hex");
    // eslint-disable-next-line no-restricted-syntax -- stored instant; the ISO zone marker keeps expiry unambiguous
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();

    this.registry
      .getRawDatabase()
      .prepare(
        "INSERT INTO sessions (id, member_id, household_id, expires_at) VALUES (?, ?, ?, ?)",
      )
      .run(id, memberId, householdId, expiresAt);

    return { id, memberId, householdId, expiresAt };
  }

  /**
   * Resolve a session id to the member/household it belongs to.
   *
   * Returns null for both "no such session" and "expired session" — the same
   * uniform-null policy as authenticate(), and the right one here too: an
   * expired session is functionally identical to a revoked one from the
   * caller's perspective (middleware sends 401 either way).
   */
  public async getSession(sessionId: string): Promise<Session | null> {
    if (!sessionId) return null;

    const row = this.registry
      .getRawDatabase()
      .prepare(
        "SELECT id, member_id, household_id, expires_at FROM sessions WHERE id = ?",
      )
      .get(sessionId) as
      | { id: string; member_id: number; household_id: string; expires_at: string }
      | undefined;

    if (!row) return null;
    if (new Date(row.expires_at).getTime() <= Date.now()) return null;

    return {
      id: row.id,
      memberId: row.member_id,
      householdId: row.household_id,
      expiresAt: row.expires_at,
    };
  }

  /** Destroy a session (logout). A no-op, not an error, if it is already gone. */
  public async destroySession(sessionId: string): Promise<void> {
    this.registry
      .getRawDatabase()
      .prepare("DELETE FROM sessions WHERE id = ?")
      .run(sessionId);
  }

  /**
   * Create the first household, its first member, and that member's
   * password credential, in one all-or-nothing step (#204's first-run
   * `/setup`). The one place that knows this create-then-provision sequence
   * and its rollback order: `routes/setup.ts` is deliberately thin, so a
   * future caller (a CLI bootstrap script, an admin invite flow) reuses this
   * instead of re-deriving the ordering invariant that
   * `removeHouseholdOnDisk()` must run before `registry.deleteHousehold()`
   * on rollback — deleting only the registry row leaks the data directory
   * and cached instance `provisionHouseholdDatabase()` may have already
   * created before failing.
   *
   * Does not check "is the registry already provisioned" itself — the
   * caller's own 404 gate is what keeps this from ever running as a
   * second-household signup path; this method just does the work once
   * asked.
   */
  public async bootstrapFirstHousehold(
    input: BootstrapHouseholdInput,
  ): Promise<HouseholdMember> {
    let householdId: string | undefined;
    try {
      const household = this.registry.createHousehold({
        name: input.householdName,
      });
      householdId = household.id;
      const member = this.registry.addMember(household.id, {
        email: input.email,
        displayName: input.displayName,
      });
      await this.setPassword(member.id, input.password);
      await this.registry.provisionHouseholdDatabase(household.id);
      return member;
    } catch (err) {
      if (householdId) {
        DatabaseManager.removeHouseholdOnDisk(householdId);
        this.registry.deleteHousehold(householdId);
      }
      throw err;
    }
  }
}
