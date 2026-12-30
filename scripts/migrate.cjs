const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const cli = require.resolve("prisma/build/index.js", { paths: [root] });

function prisma(...args) {
  const run = spawnSync(process.execPath, [cli, ...args], { cwd: root, env: process.env, encoding: "utf8" });
  const output = `${run.stdout ?? ""}${run.stderr ?? ""}`;
  process.stdout.write(output);
  return { ok: run.status === 0, output };
}

/**
 * Aplica las migraciones pendientes de prisma/migrations.
 *
 * Las bases creadas con `prisma db push` tienen las tablas pero no el historial, y Prisma se niega a
 * migrarlas (P3005). Solo esa primera vez se igualan al esquema con `db push`, que se detiene si
 * hubiera que borrar datos, y se anotan como aplicadas las migraciones que ya cubre.
 */
function migrate() {
  const deploy = prisma("migrate", "deploy");
  if (deploy.ok) return true;
  if (!deploy.output.includes("P3005")) return false;

  console.log("Base sin historial de migraciones: se registra su estado actual.");
  if (!prisma("db", "push").ok) return false;
  const names = fs
    .readdirSync(path.join(root, "prisma/migrations"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  for (const name of names) {
    if (!prisma("migrate", "resolve", "--applied", name).ok) return false;
  }
  return prisma("migrate", "deploy").ok;
}

module.exports = { migrate };

if (require.main === module) {
  process.exit(migrate() ? 0 : 1);
}
