const { spawn, spawnSync } = require("child_process");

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

const app = spawn("node", ["dist/main"], {
  stdio: "inherit",
  env: process.env,
  shell: false,
});

app.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});
