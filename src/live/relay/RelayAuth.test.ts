/**
 * @jest-environment node
 */
import { RelayAuth } from "./RelayAuth";
import { createMemoryStorage, Invite } from "./storage";

const secret = "a-relay-secret-for-tests";
const { invites } = createMemoryStorage();
const auth = new RelayAuth({ secret, invites });

async function makeInvite(id: string, prefix: string, expires: number | null = null) {
  const invite: Invite = { id, name: id, prefix, created: Date.now(), expires };
  await invites.put(invite);
  return auth.inviteToken(id);
}

describe("RelayAuth", () => {
  it("knows the secret and invites that cover a room", async () => {
    expect(await auth.identify("demo", { secret })).toMatchObject({ type: "secret" });
    const invite = await makeInvite("alice", "demo");
    expect(await auth.identify("demo-1", { invite })).toEqual({ type: "invite", id: "alice" });
  });

  it("refuses anything else", async () => {
    const other = await makeInvite("carol", "other-");
    const expired = await makeInvite("bob", "", Date.now() - 1);
    const deleted = await makeInvite("dave", "");
    await invites.delete("dave");
    await makeInvite("eve", "");
    const forged = await new RelayAuth({ secret: "a-different-secret-123" }).inviteToken("eve");
    for (const credential of [
      undefined,
      "text",
      {},
      { secret: "not-the-relay-secret" },
      { secret: null, invite: "eve" },
      { invite: other },
      { invite: expired },
      { invite: deleted },
      { invite: forged },
    ]) {
      expect(await auth.identify("demo", credential)).toBeNull();
    }
  });

  it("needs a secret unless the relay is open", () => {
    expect(() => new RelayAuth({ secret: null })).toThrow();
    expect(() => new RelayAuth({ secret: "short" })).toThrow();
    expect(() => new RelayAuth({ secret: null, open: true })).not.toThrow();
  });
});
