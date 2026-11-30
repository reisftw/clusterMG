import argon2 from "argon2";
import { pool } from "./db.js";

async function resetAdminPassword(): Promise<void> {
  const password = process.env.LILIANE_ADMIN_PASSWORD || "";
  if (!password) return;
  const hash = await argon2.hash(password, { type: argon2.argon2id });
  const result = await pool.query(
    "update users set password_hash=$1,must_change_password=false,failed_attempts=0,locked_until=null,updated_at=now() where username='admin' returning id",
    [hash],
  );
  if (!result.rowCount) throw new Error("Usuário admin não encontrado.");
  await pool.query("update user_sessions set revoked_at=now() where user_id=$1 and revoked_at is null", [result.rows[0].id]);
  console.log("Senha do administrador redefinida.");
}

resetAdminPassword().then(() => pool.end()).catch((error) => { console.error(error); process.exitCode = 1; });
