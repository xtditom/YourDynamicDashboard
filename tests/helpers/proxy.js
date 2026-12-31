// A local proxy that gets every request a test browser makes and answers it
// itself, so nothing reaches the network. HTTPS is answered with a certificate
// made for the run, which the browser is told to accept. Needs openssl (Git for
// Windows has it); set OPENSSL_PATH if it is elsewhere.

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { TLSSocket } from "node:tls";

export async function startProxy(work, answer) {
  const openssl = process.env.OPENSSL_PATH ||
    ["C:\\Program Files\\Git\\usr\\bin\\openssl.exe"].find(existsSync) ||
    "openssl";
  const key = join(work, "key.pem");
  const cert = join(work, "cert.pem");
  execFileSync(openssl, [
    ..."req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=ydd-test"
      .split(" "),
    "-keyout",
    key,
    "-out",
    cert,
  ], { stdio: "ignore" });
  const tls = {
    isServer: true,
    key: await readFile(key),
    cert: await readFile(cert),
  };
  const inner = createServer(answer);
  const server = createServer(answer);
  const sockets = new Set();
  server.on("connect", (request, socket, head) => {
    socket.on("error", () => {});
    sockets.add(socket);
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length) socket.unshift(head);
    const secure = new TLSSocket(socket, tls);
    secure.on("error", () => {});
    inner.emit("connection", secure);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: server.address().port,
    close() {
      sockets.forEach((socket) => socket.destroy());
      server.close();
      server.closeAllConnections();
    },
  };
}
// [tests/helpers/proxy.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
