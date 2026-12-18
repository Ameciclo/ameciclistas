import { getWebUser } from "./webAuth.server";
import db from "./firebaseAdmin.server";
import { getVerifiedTelegramUser } from "~/utils/telegramInitData.server";
import { getUserPermissions } from "~/utils/authMiddleware";
import { isAuth } from "~/utils/isAuthorized";
import { UserCategory } from "~/utils/types";

/** New writes never authorize from an unsigned Telegram ID or the legacy production permission lookup. */
async function getEditor(request: Request, permission: UserCategory, initData?: string) {
  if (process.env.NODE_ENV === "development") {
    const dev = await getUserPermissions(request);
    if (dev.userId && isAuth(dev.userPermissions, permission)) return { userId: dev.userId };
  }
  // Do not accept the legacy development session-secret fallback in production.
  const web = process.env.NODE_ENV === "production" && !process.env.WEB_SESSION_SECRET ? null : await getWebUser(request);
  let userId = web?.firebaseId;
  if (!userId) {
    const headers = new Headers(request.headers);
    if (initData) headers.set("x-telegram-init-data", initData);
    const telegram = await getVerifiedTelegramUser(new Request(request.url, { headers }));
    userId = telegram?.userId;
  }
  if (!userId || /[.#$/[\]]/.test(userId)) return null;
  const snapshot = await db.ref(`subscribers/${userId}/role`).once("value");
  return isAuth([snapshot.val()], permission) ? { userId } : null;
}

export function getOrganizationEditor(request: Request, initData?: string) {
  return getEditor(request, UserCategory.AMECICLO_COORDINATORS, initData);
}

export function getProjectEditor(request: Request, initData?: string) {
  return getEditor(request, UserCategory.PROJECT_COORDINATORS, initData);
}
