import { createCookieSessionStorage, json } from "@remix-run/node";
import { getWebUser } from "./webAuth.server";
import db from "./firebaseAdmin.server";
import { getUserPermissions } from "~/utils/authMiddleware";
import { getVerifiedTelegramUser } from "~/utils/telegramInitData.server";
import { isAuth } from "~/utils/isAuthorized";
import { UserCategory } from "~/utils/types";

function storage() {
  const secret = process.env.WEB_SESSION_SECRET;
  if (!secret && process.env.NODE_ENV === "production") {
    throw new Error("WEB_SESSION_SECRET precisa estar configurado para autenticar o Drive.");
  }
  return createCookieSessionStorage({
    cookie: {
      name: "ameciclo_drive_telegram", secrets: [secret || "drive-development-only"],
      path: "/", httpOnly: true, sameSite: "lax",
      secure: process.env.NODE_ENV === "production", maxAge: 60 * 60 * 8,
    },
  });
}

export async function getDriveUser(request: Request) {
  const sessions = storage();
  const web = await getWebUser(request);
  if (web?.firebaseId) {
    const snapshot = await db.ref(`subscribers/${web.firebaseId}/role`).once("value");
    const role = snapshot.val();
    if (isAuth([role], UserCategory.AMECICLISTAS)) return { userId: web.firebaseId };
  }
  const session = await sessions.getSession(request.headers.get("Cookie"));
  const id = session.get("telegramId");
  const authenticatedAt = session.get("authenticatedAt");
  if (typeof id === "string" && /^\d+$/.test(id) && typeof authenticatedAt === "number" &&
    Date.now() - authenticatedAt >= 0 && Date.now() - authenticatedAt < 8 * 60 * 60 * 1000) {
    const snapshot = await db.ref(`subscribers/${id}/role`).once("value");
    if (isAuth([snapshot.val()], UserCategory.AMECICLISTAS)) return { userId: id };
  }
  // Existing development personas remain local only. Production never trusts userId query/cookies.
  if (process.env.NODE_ENV === "development") {
    const dev = await getUserPermissions(request);
    if (dev.userId && isAuth(dev.userPermissions, UserCategory.AMECICLISTAS)) return { userId: dev.userId };
  }
  const telegram = await getVerifiedTelegramUser(request);
  if (telegram && isAuth([telegram.category], UserCategory.AMECICLISTAS)) return { userId: telegram.userId };
  return null;
}

export async function requireDriveUser(request: Request) {
  const user = await getDriveUser(request);
  if (!user) throw json({ error: "Entre no site ou autentique o Mini App para acessar o Drive." }, { status: 401 });
  return user;
}

export async function authenticateDriveTelegram(request: Request, initData: string) {
  // Verify in the backend; never accept initDataUnsafe or an unsigned Telegram user ID.
  const headers = new Headers(request.headers);
  headers.set("x-telegram-init-data", initData);
  const user = await getVerifiedTelegramUser(new Request(request.url, { headers }));
  if (!user || !isAuth([user.category], UserCategory.AMECICLISTAS)) {
    throw json({ error: "Identidade do Telegram inválida, expirada ou sem permissão." }, { status: 403 });
  }
  const sessions = storage();
  const session = await sessions.getSession();
  session.set("telegramId", user.userId);
  session.set("authenticatedAt", Date.now());
  return json({ authenticated: true }, {
    headers: { "Set-Cookie": await sessions.commitSession(session) },
  });
}
