import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import EmbeddedPostgres from "embedded-postgres";

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer().once("error", reject).listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

/** A real Postgres from an npm package, so that nothing has to be installed. It listens on this machine only. */
export async function startPostgres(dir: string, opts: { port?: number; keep?: boolean } = {}) {
  const port = opts.port ?? (await freePort()), log: string[] = [];
  const pg = new EmbeddedPostgres({
    databaseDir: dir, port, user: "postgres", password: "local", persistent: opts.keep ?? false,
    createPostgresUser: process.getuid?.() === 0, // Postgres refuses to run as root
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    postgresFlags: ["-c", "listen_addresses=127.0.0.1", ...(opts.keep ? [] : ["-c", "fsync=off"])],
    onLog: (m) => { log.push(String(m)); }, onError: (m) => { log.push(String(m)); },
  });
  try {
    if (!existsSync(join(dir, "PG_VERSION"))) await pg.initialise();
    await pg.start();
  } catch (e) {
    throw new Error(`Postgres did not start.\n${log.slice(-15).join("\n")}\n${e ?? ""}`);
  }
  return { url: `postgres://postgres:local@127.0.0.1:${port}/postgres`, port, stop: () => pg.stop() };
}
