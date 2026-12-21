// A tiny SMTP server for tests (#331): enough of RFC 5321 for nodemailer
// to log in (AUTH PLAIN or LOGIN) and send, with no TLS. It keeps every
// message it receives, so tests can read the email the server sent through
// its real SMTP transport.
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

/**
 * Start it on 127.0.0.1, on `port` (a free one by default).
 * @param {object} [options]
 * @param {number} [options.port]
 * @param {string} [options.dir] also write each message there as
 *   `<n>.json`, for readers in other processes (the e2e tests)
 * @param {{user: string, pass: string}} [options.auth] the login it accepts;
 *   without, it offers none
 * @returns {Promise<{port: number, messages: Array<{from: string,
 *   to: string[], data: string}>, logins: string[], close: () => Promise<void>}>}
 */
export function startSmtpCatcher({ auth, port = 0, dir } = {}) {
  const messages = [];
  const logins = [];
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    socket.setEncoding("utf8");
    const say = (line) => socket.write(`${line}\r\n`);
    let buffer = "";
    let mail = null;
    let inData = false;
    let loginStep = null;
    let loginUser = "";

    const accept = (user, pass) => {
      if (auth && user === auth.user && pass === auth.pass) {
        logins.push(user);
        say("235 2.7.0 Authentication successful");
      } else {
        say("535 5.7.8 Authentication credentials invalid");
      }
    };

    function line(text) {
      if (inData) {
        if (text === ".") {
          inData = false;
          messages.push(mail);
          if (dir) {
            fs.writeFileSync(
              path.join(dir, `${messages.length}.json`),
              JSON.stringify(mail),
            );
          }
          mail = null;
          say("250 2.0.0 Queued");
        } else {
          mail.data += (text.startsWith("..") ? text.slice(1) : text) + "\n";
        }
        return;
      }
      if (loginStep === "user") {
        loginUser = Buffer.from(text, "base64").toString();
        loginStep = "pass";
        say(`334 ${Buffer.from("Password:").toString("base64")}`);
        return;
      }
      if (loginStep === "pass") {
        loginStep = null;
        accept(loginUser, Buffer.from(text, "base64").toString());
        return;
      }
      const [verb, ...rest] = text.split(" ");
      const arg = rest.join(" ");
      switch (verb.toUpperCase()) {
        case "EHLO":
          say("250-catcher");
          say(auth ? "250-AUTH PLAIN LOGIN" : "250-8BITMIME");
          say("250 SMTPUTF8");
          break;
        case "HELO":
          say("250 catcher");
          break;
        case "AUTH": {
          const [mechanism, initial] = arg.split(" ");
          if (mechanism.toUpperCase() === "PLAIN" && initial) {
            const [, user, pass] = Buffer.from(initial, "base64")
              .toString()
              .split("\0");
            accept(user, pass);
          } else if (mechanism.toUpperCase() === "LOGIN") {
            loginStep = "user";
            say(`334 ${Buffer.from("Username:").toString("base64")}`);
          } else {
            say("504 5.5.4 Unrecognized authentication type");
          }
          break;
        }
        case "MAIL":
          mail = { from: arg.replace(/^FROM:\s*/i, ""), to: [], data: "" };
          say("250 2.1.0 Ok");
          break;
        case "RCPT":
          mail.to.push(arg.replace(/^TO:\s*/i, ""));
          say("250 2.1.5 Ok");
          break;
        case "DATA":
          inData = true;
          say("354 End data with <CR><LF>.<CR><LF>");
          break;
        case "RSET":
        case "NOOP":
          say("250 2.0.0 Ok");
          break;
        case "QUIT":
          say("221 2.0.0 Bye");
          socket.end();
          break;
        default:
          say("502 5.5.2 Command not recognized");
      }
    }

    socket.on("data", (chunk) => {
      buffer += chunk;
      let eol;
      while ((eol = buffer.indexOf("\r\n")) >= 0) {
        const text = buffer.slice(0, eol);
        buffer = buffer.slice(eol + 2);
        line(text);
      }
    });
    say("220 catcher ESMTP");
  });
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => {
      resolve({
        port: server.address().port,
        messages,
        logins,
        close: () =>
          new Promise((done) => {
            for (const socket of sockets) socket.destroy();
            server.close(() => done());
          }),
      });
    });
  });
}
