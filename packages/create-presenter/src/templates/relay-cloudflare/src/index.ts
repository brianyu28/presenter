import { Registry, relayWorker, Room } from "presenter/relay/cloudflare";

// The Durable Objects that wrangler.jsonc sets up: one for each presentation, and one that lists them
export { Registry, Room };

export default relayWorker;
