// What a test file starts that would keep its process alive — a relay it spawned, a server it
// listens with — ended once the file's tests are over, whatever they ended in. A test that fails
// between starting one and stopping it would otherwise leave the file waiting for ever: the runner
// waits for the event loop, and `--test-timeout` ends a test, not what it left running.
const test = require("node:test");

const children = new Set();
const servers = new Set();

/** `child`, killed after the file's tests if it is still running then. */
function child(started) {
  children.add(started);
  started.once("exit", () => children.delete(started));
  return started;
}

/** `server` (net or http), closed with its connections after the file's tests. */
function server(made) {
  const sockets = new Set();
  made.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  servers.add({ made, sockets });
  return made;
}

/** Waits until `started` exits, killing it after `ms` if it has not: a stop with an end of its own. */
function exited(started, ms = 5000) {
  if (started.exitCode !== null || started.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => started.kill("SIGKILL"), ms);
    started.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

test.after(() => {
  for (const started of children) started.kill("SIGKILL");
  for (const { made, sockets } of servers) {
    for (const socket of sockets) socket.destroy();
    made.close(() => undefined);
    made.unref();
  }
});

module.exports = { child, server, exited };
