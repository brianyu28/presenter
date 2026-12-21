/**
 * @jest-environment node
 */
import { RelayAuth } from "./RelayAuth";
import { createMemoryStorage, Invite } from "./storage";

const secret = "a-relay-secret-for-tests";
const { invites } = createMemoryStorage();

async function makeInvite(id: string, prefix: string, expires: number | null = null) {
  const invite: Invite = { id, name: id, prefix, created: Date.now(), expires };
  await invites.put(invite);
  return auth.inviteToken(id);
}

const auth = new RelayAuth({ secret, invites });

describe("RelayAuth", () => {
  it("lets the secret, a room's key, or a covering invite hold a room", async () => {
    const key = await auth.roomKey("demo-talk");
    expect(await auth.claim("demo-talk", { secret })).toEqual({ allowed: true, key });
    expect(await auth.claim("demo-talk", { key })).toEqual({ allowed: true, key });

    const invite = await makeInvite("alice", "demo-");
    expect(await auth.claim("demo-talk", { invite })).toEqual({ allowed: true, key });
  });

  it("refuses wrong credentials", async () => {
    const key = await auth.roomKey("demo-talk");
    expect(await auth.claim("demo-talk", { secret: "not-the-relay-secret" })).toEqual({
      allowed: false,
    });
    // A key only holds its own room
    expect(await auth.claim("other-talk", { key })).toEqual({ allowed: false });

    const invite = await makeInvite("carol", "demo-");
    expect(await auth.claim("other-talk", { invite })).toEqual({ allowed: false });

    const expired = await makeInvite("bob", "", Date.now() - 1);
    expect(await auth.claim("demo-talk", { invite: expired })).toEqual({ allowed: false });

    await makeInvite("eve", "");
    const forged = await new RelayAuth({ secret: "a-different-secret-123" }).inviteToken("eve");
    expect(await auth.claim("demo-talk", { invite: forged })).toEqual({ allowed: false });

    const deleted = await makeInvite("dave", "");
    await invites.delete("dave");
    expect(await auth.claim("demo-talk", { invite: deleted })).toEqual({ allowed: false });
  });

  it("needs a secret unless the relay is open", () => {
    expect(() => new RelayAuth({ secret: null })).toThrow();
    expect(() => new RelayAuth({ secret: "short" })).toThrow();
    expect(() => new RelayAuth({ secret: null, open: true })).not.toThrow();
  });
});
