/**
 * Copia las fotos de perfil de R2_BUCKET (documentos, privado) a R2_PUBLIC_BUCKET (fotos, público)
 * y actualiza la dirección guardada en cada usuario. Se ejecuta una vez, al separar los buckets.
 *
 *   node scripts/move-profile-photos.cjs            muestra lo que haría
 *   node scripts/move-profile-photos.cjs --apply    lo hace
 *
 * No borra los originales y se puede repetir: salta las fotos que ya apuntan al bucket nuevo.
 */
require("dotenv/config");
const { S3Client, CopyObjectCommand } = require("@aws-sdk/client-s3");
const { Pool } = require("pg");

const apply = process.argv.includes("--apply");

function required(name) {
  const value = (process.env[name] || "").trim();
  if (!value) {
    console.error(`Falta la variable ${name}.`);
    process.exit(1);
  }
  return value;
}

const source = required("R2_BUCKET");
const target = required("R2_PUBLIC_BUCKET");
const publicUrl = required("R2_PUBLIC_URL").replace(/\/+$/, "");
if (source === target) {
  console.error("R2_PUBLIC_BUCKET debe ser distinto de R2_BUCKET.");
  process.exit(1);
}

const s3 = new S3Client({
  region: "auto",
  endpoint: required("R2_ENDPOINT"),
  forcePathStyle: process.env.R2_FORCE_PATH_STYLE !== "false",
  credentials: {
    accessKeyId: required("R2_ACCESS_KEY_ID"),
    secretAccessKey: required("R2_SECRET_ACCESS_KEY"),
  },
});

async function main() {
  const pool = new Pool({ connectionString: required("DATABASE_URL") });
  const { rows } = await pool.query(
    `SELECT id, "avatarUrl" FROM "User" WHERE "avatarUrl" LIKE '%/profiles/%'`,
  );
  let moved = 0;
  let failed = 0;
  for (const { id, avatarUrl } of rows) {
    if (avatarUrl.startsWith(`${publicUrl}/`)) continue;
    const key = avatarUrl.slice(avatarUrl.indexOf("/profiles/") + 1);
    if (!apply) {
      console.log(`Se movería la foto del usuario ${id}`);
      moved += 1;
      continue;
    }
    try {
      await s3.send(
        new CopyObjectCommand({
          Bucket: target,
          Key: key,
          CopySource: `${source}/${key.split("/").map(encodeURIComponent).join("/")}`,
        }),
      );
      await pool.query(`UPDATE "User" SET "avatarUrl" = $1 WHERE id = $2`, [`${publicUrl}/${key}`, id]);
      moved += 1;
    } catch (err) {
      failed += 1;
      console.error(`Usuario ${id}: ${err.name}: ${err.message}`);
    }
  }
  await pool.end();
  console.log(`${apply ? "Movidas" : "Por mover"}: ${moved}. Con error: ${failed}. Total revisadas: ${rows.length}.`);
  if (failed) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
