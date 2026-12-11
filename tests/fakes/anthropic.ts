/** Sahte Claude Messages API (yalnızca testler). Gelen istekleri kaydeder, yanıtı test verir. */
import http from "node:http";
import type { AddressInfo } from "node:net";

export type FakeReq = { body: Record<string, any>; headers: http.IncomingHttpHeaders };
export class FakeAnthropic {
  server: http.Server;
  port = 0;
  requests: FakeReq[] = [];
  responder: (r: FakeReq) => { content: any[]; stop_reason: string } = () => ({ content: [{ type: "text", text: "tamam" }], stop_reason: "end_turn" });
  constructor() {
    this.server = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      const r = { body, headers: req.headers };
      this.requests.push(r);
      const out = this.responder(r);
      res.writeHead(200, { "Content-Type": "application/json", "request-id": "req_test" });
      res.end(JSON.stringify({ id: `msg_${this.requests.length}`, type: "message", role: "assistant", model: body.model, content: out.content, stop_reason: out.stop_reason, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } }));
    });
  }
  async start() {
    await new Promise<void>((r) => this.server.listen(0, "127.0.0.1", r));
    this.port = (this.server.address() as AddressInfo).port;
    return this;
  }
  stop() {
    return new Promise<void>((r) => this.server.close(() => r()));
  }
  get url() {
    return `http://127.0.0.1:${this.port}`;
  }
}
