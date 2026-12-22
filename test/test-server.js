// The codexbar serve client, against a real HTTP server in this process.
// Run: gjs -m test/test-server.js
import GLib from "gi://GLib";
import Gio from "gi://Gio";
import Soup from "gi://Soup?version=3.0";
import { fetchCost, fetchUsage, getRows, parseServerUrl } from "../server.js";

let failed = 0;
let passed = 0;
function check(label, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) passed++;
  else { failed++; console.log(`  FAIL ${label}\n         got:      ${a}\n         expected: ${e}`); }
}

const base = (input) => parseServerUrl(input)?.base ?? null;
check("bare host and port", base("127.0.0.1:8080"), "http://127.0.0.1:8080");
check("trailing slash", base(" http://host:9090/ "), "http://host:9090");
check("path prefix is kept", base("https://dash.example.com/codexbar/"), "https://dash.example.com/codexbar");
check("snapshot address", base("http://host:9090/dashboard/v1/snapshot"), "http://host:9090");
check("query strings are dropped", base("http://host:9090/usage?token=secret"), "http://host:9090");
check("default port is dropped", base("https://host:443"), "https://host");
check("IPv6", base("http://[::1]:8080"), "http://[::1]:8080");
check("credentials in the address are rejected", base("http://user:pass@host"), null);
check("other schemes are rejected", base("file:///etc/passwd"), null);
check("empty and malformed input", [base(""), base(null), base("http://"), base("http://a b")], [null, null, null, null]);
check("loopback is local", ["localhost:1", "127.0.0.1", "[::1]:1", "192.168.1.2"].map((u) => parseServerUrl(u).local),
  [true, true, true, false]);
check("origin ignores the path", parseServerUrl("http://Host:9090/x").origin, "http://host:9090");

const server = new Soup.Server();
const requests = [];
const held = [];
server.add_handler(null, (_server, message, path) => {
  const headers = message.get_request_headers();
  requests.push({ path, query: message.get_uri().get_query(), auth: headers.get_one("Authorization") });
  const reply = (status, body, type = "application/json") => {
    message.set_status(status, null);
    message.set_response(type, Soup.MemoryUse.COPY, new TextEncoder().encode(body));
  };
  if (path === "/usage" || path === "/cost") reply(200, JSON.stringify([{ provider: "codex", name: "é".repeat(100000) }]));
  else if (path === "/redirect") message.set_redirect(302, "/usage");
  else if (path === "/object") reply(200, "{}");
  else if (path === "/html") reply(200, "<html></html>", "text/html");
  else if (path === "/hang") { message.pause(); held.push(message); }
  else reply(Number(path.slice(1)), '{"error":"private detail"}');
});
server.listen_local(0, Soup.ServerListenOptions.IPV4_ONLY);
const url = `http://127.0.0.1:${server.get_uris()[0].get_port()}`;

const usage = await fetchUsage({ url, token: "secret" }, new Gio.Cancellable());
check("a large multi-byte body is read whole", usage[0].name.length, 100000);
check("token is a header and never in the URL", requests.at(-1), { path: "/usage", query: null, auth: "Bearer secret" });
await fetchUsage({ url, token: "" }, null, true);
check("forced refresh, no token", requests.at(-1), { path: "/usage", query: "refresh=1", auth: null });
await fetchCost({ url: `${url}/`, token: "" }, null);
check("cost route", requests.at(-1).path, "/cost");

async function failure(path, { target = url, token = "", cancellable = null, timeout = 10 } = {}) {
  try {
    await getRows({ url: target, token }, path, cancellable, timeout);
    return null;
  } catch (e) {
    return e;
  }
}
for (const [path, retryable, text] of [
  ["/401", false, "token"], ["/403", false, "refused this address"], ["/404", false, "404"], ["/500", true, "500"],
  ["/504", true, "still collecting"], ["/object", false, "did not return"], ["/html", false, "did not return"],
]) {
  const error = await failure(path);
  check(`${path} message`, error?.message.includes(text), true);
  check(`${path} retryable`, error?.retryable, retryable);
  check(`${path} hides the response body`, error?.message.includes("private detail"), false);
}
const before = requests.length;
check("redirects are not followed", (await failure("/redirect", { token: "secret" }))?.message.includes("302"), true);
check("the redirect target saw no request", requests.length, before + 1);

const invalid = requests.length;
check("invalid address", (await failure("/usage", { target: "nope://x" }))?.message.includes("not valid"), true);
check("header injection is rejected", (await failure("/usage", { token: "a\r\nX: y" }))?.message.includes("invalid characters"), true);
check("neither was sent", requests.length, invalid);

const timeout = await failure("/hang", { timeout: 1 });
check("deadline", [timeout?.message.includes("in time"), timeout?.retryable], [true, true]);
const cancellable = new Gio.Cancellable();
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => { cancellable.cancel(); return GLib.SOURCE_REMOVE; });
check("cancelling ends the request", Boolean(await failure("/hang", { cancellable })), true);
check("an already cancelled request fails", Boolean(await failure("/usage", { cancellable })), true);
server.disconnect();
const unreachable = await failure("/usage");
check("unreachable server", [unreachable?.message.includes("Could not reach"), unreachable?.retryable], [true, true]);

console.log(`${passed} passed, ${failed} failed`);
if (failed > 0) imports.system.exit(1);
