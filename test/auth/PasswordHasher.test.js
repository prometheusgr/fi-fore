const { expect } = require("chai");
const {
  hashPassword,
  verifyPassword,
} = require("../../dist/auth/PasswordHasher");

/**
 * Password hashing for #107 (login/session). Uses Node's built-in
 * crypto.scrypt rather than an added dependency — no new native module for
 * something the standard library already does to OWASP's recommendation.
 */
describe("PasswordHasher", () => {
  it("verifies a password against its own hash", async () => {
    const hash = await hashPassword("correct horse battery staple");

    expect(await verifyPassword("correct horse battery staple", hash)).to.equal(
      true,
    );
  });

  it("rejects the wrong password", async () => {
    const hash = await hashPassword("correct horse battery staple");

    expect(await verifyPassword("wrong password", hash)).to.equal(false);
  });

  it("salts each hash independently, so the same password hashes differently twice", async () => {
    const first = await hashPassword("same password");
    const second = await hashPassword("same password");

    expect(first).to.not.equal(second);
    expect(await verifyPassword("same password", first)).to.equal(true);
    expect(await verifyPassword("same password", second)).to.equal(true);
  });

  it("embeds the cost parameters in the stored hash string", async () => {
    const hash = await hashPassword("whatever");

    // scrypt$N$r$p$salt$hash — self-describing so verification does not
    // assume today's cost constants if they are ever tightened.
    expect(hash).to.match(/^scrypt\$\d+\$\d+\$\d+\$[0-9a-f]+\$[0-9a-f]+$/);
  });

  it("rejects a malformed stored hash instead of throwing", async () => {
    expect(await verifyPassword("whatever", "not-a-real-hash")).to.equal(
      false,
    );
  });
});
