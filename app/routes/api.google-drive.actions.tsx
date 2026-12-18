import { json, type ActionFunctionArgs } from "@remix-run/node";
import { authenticateDriveTelegram, requireDriveUser } from "~/api/driveAuth.server";
import {
  createFolder, createDocument, createSheet, createPresentation, createForm,
  moveDocumentToFolder, getDocumentUrl, getFileMetadata,
} from "~/api/googleDrive.server";
import {
  getDriveWorkgroup, getDriveCacheId, requireFolderInWorkgroup, isWorkgroupRoot,
} from "~/api/googleDriveFolderCache.server";
import db from "~/api/firebaseAdmin.server";
import type { DrivePendingItem } from "~/utils/drivePending";

function fileId(value: unknown) {
  const id = String(value || "").trim();
  if (!/^[\w-]{10,200}$/.test(id)) throw json({ error: "ID de arquivo inválido." }, { status: 400 });
  return id;
}

export async function action({ request }: ActionFunctionArgs) {
  try {
    return await handleAction(request);
  } catch (error) {
    if (error instanceof Response) return error;
    console.error("[drive] Falha ao processar requisição", error);
    return json({ error: "Não foi possível processar a requisição." }, { status: 500 });
  }
}

async function handleAction(request: Request) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) {
    return json({ error: "Origem da requisição inválida." }, { status: 403 });
  }
  if (request.method !== "POST") return json({ error: "Método inválido" }, { status: 405 });
  const body = request.headers.get("content-type")?.includes("application/json")
    ? await request.json() as Record<string, unknown>
    : Object.fromEntries(await request.formData());
  const intent = String(body.intent || "");
  if (intent === "authenticate-telegram") {
    return authenticateDriveTelegram(request, String(body.telegramInitData || ""));
  }
  const { userId } = await requireDriveUser(request);

  try {
    if (intent === "resolve-pending") {
      const id = fileId(body.documentId);
      const ref = db.ref(`drive_pending_moves/${id}`);
      const pending = (await ref.once("value")).val() as DrivePendingItem | null;
      if (!pending || pending.createdBy !== userId || pending.status !== "created") {
        return json({ error: "Pendência não encontrada." }, { status: 404 });
      }
      const group = await getDriveWorkgroup(pending.workgroupId || pending.destinationFolderId || "");
      const meta = await getFileMetadata(id);
      if (!meta.parents?.includes(group.folderId!)) {
        return json({ error: "O item não está na raiz do GT. Escolha um destino para movê-lo." }, { status: 409 });
      }
      await ref.update({ status: "resolved", resolvedAt: new Date().toISOString(), resolvedBy: userId });
      return json({ ok: true, resolved: { id } });
    }

    if (!["create-folder", "create-file", "move-file"].includes(intent)) {
      return json({ error: "Ação inválida." }, { status: 400 });
    }
    // Resolve configuration server-side rather than trusting the posted root folder or cache namespace.
    const group = await getDriveWorkgroup(String(body.workgroupId || ""));
    const rootId = group.folderId!;

    if (intent === "move-file") {
      const id = fileId(body.documentId);
      const destinationId = fileId(body.destinationFolderId);
      await requireFolderInWorkgroup(group, destinationId);
      const meta = await getFileMetadata(id);
      if (meta.mimeType === "application/vnd.google-apps.folder" && await isWorkgroupRoot(id)) {
        return json({ error: "A pasta raiz de um GT não pode ser movida por esta interface." }, { status: 400 });
      }
      const moved = await moveDocumentToFolder(id, destinationId);
      let warning: string | undefined;
      try {
        const ref = db.ref(`drive_pending_moves/${id}`);
        const pending = (await ref.once("value")).val() as DrivePendingItem | null;
        if (pending?.createdBy === userId && pending.status === "created") {
          await ref.update({ status: "moved", movedToFolderId: destinationId, movedAt: new Date().toISOString(), movedBy: userId });
        }
        if (meta.mimeType === "application/vnd.google-apps.folder") {
          // Folder moves affect both trees. Invalidate only involved parent levels.
          const sourceGroup = pending?.workgroupId ? await getDriveWorkgroup(pending.workgroupId) : undefined;
          const parents = meta.parents || [];
          for (const parentId of [...new Set([...parents, destinationId])]) {
            await db.ref(`folders/workgroup_${getDriveCacheId(group)}/levels/${parentId}`).remove();
            if (sourceGroup) await db.ref(`folders/workgroup_${getDriveCacheId(sourceGroup)}/levels/${parentId}`).remove();
          }
        }
      } catch (error) {
        console.error("[drive] Falha ao atualizar pendência/cache após mover", error);
        warning = "O arquivo foi movido, mas a pendência ou o cache não pôde ser atualizado. Não repita a criação.";
      }
      return json({ ok: true, warning, moved: {
        id, name: meta.name || moved.name || "", url: meta.webViewLink || `https://drive.google.com/open?id=${id}`,
      } });
    }

    const title = String(body.title || body.name || "").trim();
    if (!title || title.length > 120) return json({ error: "Informe um título de até 120 caracteres." }, { status: 400 });
    const now = new Date();
    const date = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, "0")}.${String(now.getDate()).padStart(2, "0")}`;
    let item: { id: string; title: string; type: string; url: string };

    if (intent === "create-folder") {
      const folder = await createFolder(title, rootId);
      item = { id: folder.id, title: folder.name, type: "pasta", url: folder.webViewLink || `https://drive.google.com/drive/folders/${folder.id}` };
    } else {
      const type = String(body.fileType || "");
      const creators: Record<string, { label: string; create: (title: string) => Promise<{ id: string; title: string }> }> = {
        documento: { label: "Documento", create: createDocument },
        planilha: { label: "Planilha", create: createSheet },
        apresentacao: { label: "Apresentação", create: createPresentation },
        formulario: { label: "Formulário", create: createForm },
      };
      const creator = Object.hasOwn(creators, type) ? creators[type] : undefined;
      if (!creator) return json({ error: "Tipo de arquivo inválido." }, { status: 400 });
      const created = await creator.create(`${creator.label} - ${date} - ${title}`);
      item = { ...created, type, url: getDocumentUrl(type, created.id) };
    }

    // Persist before moving to the root so a failure cannot hide a successfully created file.
    const pending: DrivePendingItem = {
      documentId: item.id, title: item.title, documentType: item.type, url: item.url,
      workgroupId: group.firebaseKey, destinationFolderId: rootId,
      createdBy: userId, createdAt: now.toISOString(), status: "created",
    };
    let warning: string | undefined;
    try {
      await db.ref(`drive_pending_moves/${item.id}`).set(pending);
    } catch (error) {
      console.error("[drive] Falha ao salvar pendência", error);
      warning = `Item criado, mas não foi possível salvar a pendência. Guarde o ID: ${item.id}. Não crie novamente.`;
    }
    try {
      if (item.type !== "pasta") await moveDocumentToFolder(item.id, rootId);
      else await db.ref(`folders/workgroup_${getDriveCacheId(group)}/levels/${rootId}`).remove();
    } catch (error) {
      console.error("[drive] Falha após criar item", error);
      warning = `Item criado (ID: ${item.id}), mas não foi possível concluir a organização na raiz/cache. Use Mover arquivo; não crie novamente.`;
    }
    return json({
      ok: true, warning,
      ...(item.type === "pasta" ? { folder: { id: item.id, name: item.title, webViewLink: item.url } } :
        { file: { id: item.id, name: item.title, url: item.url } }),
    });
  } catch (error: unknown) {
    if (error instanceof Response) throw error;
    console.error("[drive] Erro na operação", error);
    return json({ error: error instanceof Error ? error.message : "Não foi possível executar a operação no Drive." }, { status: 500 });
  }
}

export function loader() {
  return json({ error: "Método inválido" }, { status: 405, headers: { Allow: "POST" } });
}
