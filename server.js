// HTTP client for `codexbar serve`. The only network code in the extension.
//
// /usage and /cost are used rather than /dashboard/v1/snapshot because the
// snapshot drops pace, window durations and balance amounts. The bearer token
// is only ever sent as a header to the configured address, never in a URL.

import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Soup from "gi://Soup?version=3.0";

// Above the server's own 30s default deadline, so its 504 arrives first.
const REQUEST_TIMEOUT_S = 45;

// Pasting any of these addresses should work, as it does in codexbar-firefox.
const KNOWN_PATHS = ["/dashboard/v1/snapshot", "/dashboard/v1", "/dashboard", "/usage", "/cost"];

export class ServerError extends Error {
  /**
   * @param {string} message Shown to the user.
   * @param {boolean} retryable Whether trying again soon could help.
   */
  constructor(message, retryable = false) {
    super(message);
    this.name = "ServerError";
    this.retryable = retryable;
  }
}

/**
 * Normalise what a user types into a base URL without a trailing slash.
 * Query strings are dropped so a token can never be kept in the address.
 * @param {string} input
 * @returns {{base: string, origin: string, local: boolean, secure: boolean}|null}
 */
export function parseServerUrl(input) {
  const raw = String(input ?? "").trim();
  if (!raw || /\s/.test(raw)) return null;
  let uri;
  try {
    uri = GLib.Uri.parse(raw.includes("://") ? raw : `http://${raw}`, GLib.UriFlags.NONE);
  } catch (e) {
    return null;
  }
  const scheme = uri.get_scheme();
  const host = uri.get_host()?.toLowerCase();
  if (!["http", "https"].includes(scheme) || !host || uri.get_userinfo()) return null;

  let path = uri.get_path().replace(/\/+$/, "");
  const known = KNOWN_PATHS.find((suffix) => path.endsWith(suffix));
  if (known) path = path.slice(0, -known.length).replace(/\/+$/, "");

  const defaultPort = scheme === "https" ? 443 : 80;
  const port = uri.get_port() === defaultPort ? -1 : uri.get_port();
  const join = (p) => GLib.Uri.join(GLib.UriFlags.NONE, scheme, null, host, port, p, null, null);
  return {
    base: join(path),
    origin: join(""),
    local: host === "localhost" || host === "::1" || /^127\./.test(host),
    secure: scheme === "https",
  };
}

function statusError(status) {
  if (status === 401) {
    return new ServerError("The server rejected the token. Set the dashboard token in Settings.");
  }
  if (status === 403) {
    // codexbar serve answers this when it does not recognise the host name.
    return new ServerError("The server refused this address (HTTP 403). Use the host it listens on.");
  }
  if (status === 404) {
    return new ServerError("No CodexBar server at this address (HTTP 404). Check the URL in Settings.");
  }
  if ([502, 503, 504].includes(status)) {
    return new ServerError(`The server is still collecting data (HTTP ${status}). Retrying shortly.`, true);
  }
  return new ServerError(`The server returned HTTP ${status}.`, status >= 500);
}

/**
 * GET a JSON array from the server.
 * @param {{url: string, token: string}} server Address and optional token.
 * @param {string} path Route, including any query.
 * @param {Gio.Cancellable} cancellable Cancelled on disable or reconfiguration.
 * @param {number} timeoutS Deadline for the whole request.
 * @returns {Promise<Array<object>>}
 * @throws {ServerError}
 */
export async function getRows(server, path, cancellable, timeoutS = REQUEST_TIMEOUT_S) {
  const address = parseServerUrl(server.url);
  if (!address) throw new ServerError("The CodexBar server URL is not valid. Check it in Settings.");
  const token = String(server.token ?? "").trim();
  if (/[^\x21-\x7e]/.test(token)) {
    throw new ServerError("The dashboard token contains invalid characters. Check it in Settings.");
  }

  const message = Soup.Message.new("GET", `${address.base}${path}`);
  // A redirect could carry the token to another host.
  message.add_flags(Soup.MessageFlags.NO_REDIRECT);
  message.request_headers.replace("Accept", "application/json");
  if (token) message.request_headers.replace("Authorization", `Bearer ${token}`);

  // Soup's own timeout only covers idle sockets, so enforce the deadline here.
  const session = new Soup.Session();
  const request = new Gio.Cancellable();
  const parentId = cancellable?.connect(() => request.cancel()) ?? 0;
  let timedOut = false;
  let deadline = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, timeoutS, () => {
    deadline = 0;
    timedOut = true;
    request.cancel();
    return GLib.SOURCE_REMOVE;
  });

  let bytes;
  try {
    bytes = await new Promise((resolve, reject) => {
      session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, request, (source, result) => {
        try {
          resolve(source.send_and_read_finish(result));
        } catch (e) {
          reject(e);
        }
      });
    });
  } catch (e) {
    if (timedOut) throw new ServerError("The server did not answer in time. Retrying shortly.", true);
    throw new ServerError(`Could not reach ${address.base}. Is codexbar serve running?`, true);
  } finally {
    if (deadline) GLib.Source.remove(deadline);
    // Disconnecting inside the cancelled handler deadlocks; it is spent by then.
    if (parentId && !cancellable.is_cancelled()) cancellable.disconnect(parentId);
  }

  const status = message.get_status();
  if (status !== Soup.Status.OK) throw statusError(status);

  let rows;
  try {
    rows = JSON.parse(new TextDecoder().decode(bytes.get_data()));
  } catch (e) {
    rows = null;
  }
  if (!Array.isArray(rows)) {
    throw new ServerError("The address did not return CodexBar data. Check the URL in Settings.");
  }
  return rows;
}

/**
 * Usage for every provider enabled on the server.
 * @param {{url: string, token: string}} server
 * @param {Gio.Cancellable} cancellable
 * @param {boolean} force Ask for a new measurement instead of the cached one.
 */
export function fetchUsage(server, cancellable, force = false) {
  return getRows(server, force ? "/usage?refresh=1" : "/usage", cancellable);
}

/** Cost and daily history. Unsupported providers come back as error rows. */
export function fetchCost(server, cancellable) {
  return getRows(server, "/cost", cancellable);
}
