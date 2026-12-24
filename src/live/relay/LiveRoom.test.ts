/**
 * @jest-environment node
 */
import { LogEntry } from "../protocol/log";
import { LIVE_PROTOCOL_VERSION, ServerMessage } from "../protocol/messages";
import { LiveRoom, RelayConnection } from "./LiveRoom";
import { DEFAULT_RELAY_LIMITS } from "./Relay";
import { RelayAuth } from "./RelayAuth";
import { createMemoryStorage, RelayStorage } from "./storage";

const SECRET = "a-secret-that-is-long-enough";
const WORD = { kind: "text", id: "word", prompt: null, allowMultiple: true, maxLength: 40 };
const ASK = { kind: "questions", id: "ask", prompt: null, maxLength: 40, public: true };
const PICK = { kind: "choice", id: "pick", prompt: null, options: ["a", "b"] };

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

interface Client extends RelayConnection {
  readonly messages: ServerMessage[];
  readonly send: (text: string) => void;
  say(message: object): Promise<void>;
  last<T extends ServerMessage["type"]>(type: T): Extract<ServerMessage, { type: T }> | undefined;
}

/** A relay's room, whose storage can be shared with others to load it again. */
function makeRoom({
  storage = createMemoryStorage(),
  open = false,
  secret = SECRET as string | null,
} = {}) {
  const connections = new Set<Client>();
  const room = new LiveRoom({
    name: "demo",
    auth: new RelayAuth({ secret, open, invites: storage.invites }),
    storage: storage.room("demo"),
    limits: DEFAULT_RELAY_LIMITS,
    expireAfter: 60_000,
    connections: () => connections,
  });
  const connect = async (join: object): Promise<Client> => {
    const client: Client = {
      info: null,
      messages: [],
      send: (text) => client.messages.push(JSON.parse(text)),
      close: () => connections.delete(client),
      say: (message) => room.handleMessage(client, JSON.stringify(message)),
      last: (type) => client.messages.filter((message) => message.type === type).at(-1) as any,
    };
    connections.add(client);
    await client.say({ type: "join", protocol: LIVE_PROTOCOL_VERSION, ...join });
    return client;
  };
  const present = (join: object = { credential: { secret: SECRET } }) =>
    connect({ role: "presenter", ...join });
  const view = (participant: string) => connect({ role: "viewer", participant });
  return { room, connect, present, view, storage };
}

const audience = (...inputs: object[]) => ({
  type: "audience",
  audience: { title: null, names: "off", inputs },
});

async function invite(storage: RelayStorage, id: string) {
  await storage.invites.put({ id, name: id, prefix: "", created: 0, expires: null });
  return { invite: await new RelayAuth({ secret: SECRET }).inviteToken(id) };
}

describe("LiveRoom", () => {
  describe("ownership", () => {
    it("lets an invite open only its own rooms, until it's revoked", async () => {
      const { room, present, connect, storage } = makeRoom();
      const [alice, bob] = [await invite(storage, "alice"), await invite(storage, "bob")];
      const key = (await present({ credential: alice })).last("hello")!.key!;
      expect((await present({ credential: bob })).last("error")?.code).toBe("not-allowed");
      expect((await present({ key })).last("hello")?.key).toBe(key);
      // The secret opens any room, and remotes' links keep working
      const presenter = await present();
      expect(presenter.last("hello")?.key).toBe(key);
      const remote = await connect({ role: "remote", key });
      expect(remote.last("hello")).toBeDefined();

      await storage.invites.delete("alice");
      await room.checkOwner();
      expect(presenter.last("error")?.code).toBe("not-allowed");
      expect(remote.info).toBeNull();
      for (const join of [{ credential: alice }, { key }]) {
        expect((await present(join)).last("error")?.code).toBe("not-allowed");
      }
      expect((await present()).last("hello")?.key).not.toBe(key);
      expect((await connect({ role: "remote", key })).last("error")?.code).toBe("not-allowed");
    });

    it("doesn't give away rooms when a relay is opened or locked", async () => {
      const { present, storage } = makeRoom();
      await present();
      expect((await makeRoom({ storage, open: true }).present({})).last("error")).toBeDefined();

      const opened = makeRoom({ open: true, secret: null });
      const key = (await opened.present({})).last("hello")!.key!;
      expect((await opened.present({})).last("error")).toBeDefined();
      const locked = makeRoom({ storage: opened.storage });
      expect((await locked.present({ key })).last("error")).toBeDefined();
      expect((await locked.present()).last("hello")?.key).not.toBe(key);
    });

    it("ends rooms' keys when the relay's secret changes", async () => {
      const { present, storage } = makeRoom();
      const key = (await present()).last("hello")!.key!;
      const secret = "another-secret-that-is-long";
      const changed = makeRoom({ storage, secret });
      for (const join of [{ key }, { credential: { secret: SECRET } }]) {
        expect((await changed.present(join)).last("error")?.code).toBe("not-allowed");
      }
      const remote = await changed.connect({ role: "remote", key });
      expect(remote.last("error")?.code).toBe("not-allowed");
      const presenter = await changed.present({ credential: { secret } });
      expect(presenter.last("hello")?.key).not.toBe(key);
    });

    it("ends a deleted room's key", async () => {
      const { room, present } = makeRoom();
      const key = (await present()).last("hello")!.key!;
      await room.destroy();
      expect((await present({ key })).last("error")?.code).toBe("not-allowed");
    });
  });

  it("deletes cleared responses without reusing their numbers", async () => {
    const { present, view, storage } = makeRoom();
    const presenter = await present();
    await presenter.say(audience(WORD));
    const viewer = await view("viewer-0001");
    await viewer.say({ type: "respond", input: "word", value: "one" });
    await viewer.say({ type: "respond", input: "word", value: "two" });
    await presenter.say({ type: "clear", input: null });
    expect((await storage.room("demo").list("log:")).size).toBe(0);

    // A reloaded room carries on numbering after the cleared entries
    const reloaded = await makeRoom({ storage }).view("viewer-0001");
    await reloaded.say({ type: "respond", input: "word", value: "three" });
    const entries = Array.from((await storage.room("demo").list<LogEntry>("log:")).values());
    expect(entries.map((entry) => entry.seq)).toEqual([4]);
  });

  it("makes room in a full log by removing answers that were replaced", async () => {
    const { present, view, room } = makeRoom();
    const presenter = await present({ credential: { secret: SECRET }, maxEntries: 3 });
    await presenter.say(audience(WORD, PICK));
    const viewer = await view("viewer-0001");
    for (const value of ["a", "b", "a", "b"]) {
      await viewer.say({ type: "respond", input: "pick", value });
    }
    expect(viewer.last("error")).toBeUndefined();
    expect((await room.summary())?.entries).toBe(2);

    jest.advanceTimersByTime(1500);
    await viewer.say({ type: "respond", input: "word", value: "one" });
    await viewer.say({ type: "respond", input: "word", value: "two" });
    await viewer.say({ type: "respond", input: "word", value: "three" });
    expect(viewer.last("error")).toMatchObject({
      code: "log-full",
      about: { type: "respond", input: "word" },
    });

    // The presenter hears about it, until there's room again
    jest.advanceTimersByTime(1500);
    expect(presenter.last("presence")?.presence.isFull).toBe(true);
    await presenter.say({ type: "clear", input: "word" });
    jest.advanceTimersByTime(1500);
    expect(presenter.last("presence")?.presence.isFull).toBeUndefined();
  });

  it("opens the inputs it can, and says which it can't", async () => {
    const { present, view } = makeRoom();
    const presenter = await present();
    const options = Array.from({ length: 33 }, (_, index) => `${index}`);
    await presenter.say(audience({ kind: "later", id: "new" }, { ...PICK, options }, WORD));
    expect(presenter.last("error")).toMatchObject({
      code: "bad-message",
      about: { type: "audience" },
    });
    expect(presenter.info).not.toBeNull();
    const opened = (await view("viewer-0001")).last("audience")?.audience.inputs;
    expect(opened?.map((input) => input.id)).toEqual(["word"]);
  });

  it("takes back a lost log in parts, after what arrived since", async () => {
    const response = (seq: number, value: string) => ({
      kind: "response",
      seq,
      time: 0,
      input: "word",
      participant: "viewer-0001",
      name: null,
      value,
    });
    const { present, connect, view } = makeRoom();
    const presenter = await present();
    const remote = await connect({ role: "remote", key: presenter.last("hello")!.key });
    await presenter.say(audience(WORD));
    const viewer = await view("viewer-0002");
    await viewer.say({ type: "respond", input: "word", value: "new" });

    const reactions = { clap: { "👏": 3 } };
    const first = { type: "restore", entries: [response(4, "one")], done: false };
    const last = { type: "restore", entries: [response(9, "two")], reactions, done: true };
    for (const part of [first, last, first, last]) {
      await presenter.say(part);
    }
    for (const client of [presenter, remote]) {
      const log = client.last("log");
      expect(log?.reset).toBe(true);
      expect(log?.entries.map((entry) => [entry.seq, (entry as any).value])).toEqual([
        [4, "one"],
        [9, "two"],
        [10, "new"],
      ]);
      expect(client.last("reaction-totals")?.totals).toEqual(reactions);
    }
  });

  it("sends viewers what changed in a list of questions", async () => {
    const { present, view } = makeRoom();
    const presenter = await present();
    await presenter.say(audience(ASK));
    const first = await view("viewer-0001");
    await first.say({ type: "respond", input: "ask", value: "Why?" });
    jest.advanceTimersByTime(300);
    expect(first.last("board")).toMatchObject({ total: 1, items: [{ id: 1, text: "Why?" }] });

    // Someone who joins between updates sees what the next one changes
    await first.say({ type: "respond", input: "ask", value: "How?" });
    const second = await view("viewer-0002");
    await presenter.say({ type: "review", entry: 1, approved: false });
    await presenter.say({ type: "review", entry: 2, approved: false });
    expect(second.last("board")).toMatchObject({ reset: true, items: [{ id: 1 }] });
    jest.advanceTimersByTime(300);
    expect(second.last("board")).toMatchObject({ items: [], removed: [1], total: 0 });
    expect(second.last("own-questions")?.items).toEqual([]);
    expect(first.last("own-questions")?.items).toHaveLength(2);

    // Votes that change nothing aren't stored or sent
    await presenter.say({ type: "review", entry: 1, approved: true });
    await second.say({ type: "vote", entry: 1, up: true });
    jest.advanceTimersByTime(300);
    const count = presenter.messages.length;
    await second.say({ type: "vote", entry: 1, up: true });
    jest.advanceTimersByTime(300);
    expect(presenter.messages).toHaveLength(count);
    expect(second.last("own-questions")?.voted).toEqual([1]);
    expect(second.last("board")?.items).toMatchObject([{ id: 1, votes: 1 }]);
  });

  it("tells viewers about public reactions together", async () => {
    const { present, view } = makeRoom();
    const presenter = await present();
    const reactions = (id: string, isPublic: boolean) => ({
      kind: "reactions",
      id,
      prompt: null,
      emoji: ["👏"],
      public: isPublic,
    });
    await presenter.say(audience(reactions("clap", true), reactions("private", false)));
    const viewers = [await view("viewer-0001"), await view("viewer-0002")];
    for (const viewer of viewers) {
      await viewer.say({ type: "react", input: "clap", emoji: "👏" });
      await viewer.say({ type: "react", input: "private", emoji: "👏" });
    }
    expect(presenter.messages.filter(({ type }) => type === "reaction")).toHaveLength(4);
    expect(viewers[0]!.last("reactions")).toBeUndefined();
    jest.advanceTimersByTime(300);
    expect(viewers[0]!.last("reactions")?.counts).toEqual({ clap: { "👏": 2 } });

    // Each is only counted once
    await viewers[0]!.say({ type: "react", input: "clap", emoji: "👏" });
    jest.advanceTimersByTime(300);
    expect(viewers[1]!.last("reactions")?.counts).toEqual({ clap: { "👏": 1 } });
  });

  it("deletes its data once the presenter has been gone long enough", async () => {
    const { room, present, storage } = makeRoom();
    const presenter = await present();
    expect(await room.expireIfDue()).toBe(false);

    presenter.close(1000, "");
    await room.handleClose(presenter);
    jest.advanceTimersByTime(30_000);
    expect(await room.expireIfDue()).toBe(false);
    jest.advanceTimersByTime(60_000);
    expect(await room.expireIfDue()).toBe(true);
    expect(await storage.room("demo").get("meta")).toBeUndefined();
    expect(await room.summary()).toBeNull();
  });
});
