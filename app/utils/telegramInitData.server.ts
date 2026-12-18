import crypto from "crypto";
import { getUsersFirebase } from "~/api/firebaseConnection.server";
import { UserCategory } from "~/utils/types";

export interface TelegramInitUser {
  id: number;
  username?: string;
  first_name?: string;
  last_name?: string;
}

export function verifyTelegramInitData(initData: string, botToken: string, maxAgeSeconds = 60 * 60 * 24): TelegramInitUser | null {
  try {
    const params = new URLSearchParams(initData);
    const hash = params.get("hash");
    const authDateRaw = params.get("auth_date");
    if (!hash || !authDateRaw) return null;

    const authDate = Number(authDateRaw);
    if (!Number.isFinite(authDate)) return null;
    const age = Math.floor(Date.now() / 1000) - authDate;
    if (age < 0 || age > maxAgeSeconds) return null;

    params.delete("hash");
    const dataCheckString = Array.from(params.entries())
      .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([k, v]) => `${k}=${v}`)
      .join("\n");

    // For WebApp, secret is HMAC_SHA256("WebAppData", botToken) per Telegram docs
    const secretKeyWebApp = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
    const computedWebApp = crypto.createHmac("sha256", secretKeyWebApp).update(dataCheckString).digest("hex");

    const hashBuf = Buffer.from(hash, "hex");
    const okWebApp = /^[a-fA-F0-9]{64}$/.test(hash) && hashBuf.length === 32 && crypto.timingSafeEqual(hashBuf, Buffer.from(computedWebApp, "hex"));
    if (!okWebApp) return null;

    const userRaw = params.get("user");
    if (!userRaw) return null;
    const user = JSON.parse(userRaw) as TelegramInitUser;
    if (!Number.isSafeInteger(user?.id) || user.id <= 0) return null;
    return user;
  } catch {
    return null;
  }
}

export async function getVerifiedTelegramUser(request: Request): Promise<{ userId: string; category: UserCategory } | null> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN || process.env.BOT_TOKEN;
  if (!botToken) return null;

  const url = new URL(request.url);
  const headerInitData = request.headers.get("x-telegram-init-data");
  const queryInitData = url.searchParams.get("tgWebAppData");
  const initData = headerInitData || queryInitData;
  if (!initData) return null;

  const tgUser = verifyTelegramInitData(initData, botToken);
  if (!tgUser) return null;

  const users = await getUsersFirebase();
  const dbUser = users?.[String(tgUser.id)];
  const role = (dbUser?.role as UserCategory) || UserCategory.ANY_USER;
  return { userId: String(tgUser.id), category: role };
}
