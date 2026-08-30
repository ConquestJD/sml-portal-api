const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const databaseUrl =
  process.env.DATABASE_URL ||
  process.env.DATABASE_PRIVATE_URL ||
  process.env.POSTGRES_URL ||
  process.env.POSTGRES_PRISMA_URL ||
  process.env.DATABASE_PUBLIC_URL;

if (!databaseUrl) {
  console.error(`
DATABASE_URL is not set on this Railway service.

Add a Postgres plugin and share its URL with this app:
  Variables → New Variable
  Name: DATABASE_URL
  Value: \${{Postgres.DATABASE_URL}}

Use the Railway private URL (*.railway.internal), not 127.0.0.1.
`);
  process.exit(1);
}

if (/127\.0\.0\.1|localhost/i.test(databaseUrl)) {
  console.error(
    "DATABASE_URL points to localhost. On Railway it must be the Postgres service URL, not your local .env.",
  );
  process.exit(1);
}

process.env.DATABASE_URL = databaseUrl;

const push = spawnSync("npx", ["prisma", "db", "push"], {
  stdio: "inherit",
  env: process.env,
  shell: true,
});

if (push.status !== 0) {
  process.exit(push.status ?? 1);
}

const entryCandidates = ["dist/main.js", "dist/src/main.js"];
const entry = entryCandidates.find((file) => fs.existsSync(path.join(process.cwd(), file)));

if (!entry) {
  console.error(`Cannot find Nest entry. Looked for ${entryCandidates.join(", ")} in ${process.cwd()}`);
  process.exit(1);
}

console.log(`Starting Nest from ${entry}`);

const app = spawn(process.execPath, [entry], {
  stdio: "inherit",
  env: process.env,
  shell: false,
});

app.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});
