import { google } from "googleapis";
import { Readable } from "stream";

function getAuth() {
  const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || "{}");
  let privateKey = serviceAccount.private_key as string | undefined;
  if (!privateKey || privateKey.trim() === "") {
    privateKey = process.env.FIREBASE_PRIVATE_KEY;
  }
  if (privateKey) {
    privateKey = privateKey.replace(/\\n/g, "\n");
  }

  const subject = process.env.GOOGLE_SUBJECT;
  if (!serviceAccount.client_email || !privateKey || !subject || !/^[^@\s]+@ameciclo\.org$/i.test(subject)) {
    throw new Error(
      "Configure FIREBASE_SERVICE_ACCOUNT, FIREBASE_PRIVATE_KEY e GOOGLE_SUBJECT com uma conta institucional @ameciclo.org."
    );
  }

  return new google.auth.JWT({
    email: serviceAccount.client_email,
    key: privateKey,
    scopes: [
      "https://www.googleapis.com/auth/drive",
      "https://www.googleapis.com/auth/documents",
      "https://www.googleapis.com/auth/spreadsheets",
      "https://www.googleapis.com/auth/presentations",
    ],
    subject,
  });
}

function getDrive() {
  return google.drive({ version: "v3", auth: getAuth() });
}

function bufferToStream(buffer: Buffer | ArrayBuffer): Readable {
  if (buffer instanceof ArrayBuffer) {
    return Readable.from(Buffer.from(new Uint8Array(buffer)));
  }
  return Readable.from(buffer);
}

export async function listFolders(parentFolderId: string): Promise<{ id: string; name: string }[]> {
  const drive = getDrive();
  const folders: { id: string; name: string }[] = [];
  let pageToken: string | undefined;
  do {
    const res = await drive.files.list({
      q: `'${parentFolderId}' in parents and trashed = false and mimeType='application/vnd.google-apps.folder'`,
      fields: "nextPageToken,files(id,name)",
      orderBy: "name", pageSize: 1000, pageToken,
      supportsAllDrives: true, includeItemsFromAllDrives: true,
    });
    for (const folder of res.data.files || []) {
      if (folder.id) folders.push({ id: folder.id, name: folder.name || "" });
    }
    pageToken = res.data.nextPageToken || undefined;
  } while (pageToken);
  return folders;
}

export async function getFileMetadata(fileId: string): Promise<{ id: string; name: string; mimeType?: string; webViewLink?: string; parents?: string[] }> {
  const drive = getDrive();
  const res = await drive.files.get({
    fileId,
    fields: "id,name,mimeType,webViewLink,parents",
    supportsAllDrives: true,
  });
  return {
    id: res.data.id || fileId,
    name: res.data.name || "",
    mimeType: res.data.mimeType || undefined,
    webViewLink: res.data.webViewLink || undefined,
    parents: res.data.parents || undefined,
  };
}

export async function createFolder(folderName: string, parentFolderId: string) {
  const drive = getDrive();
  const response = await drive.files.create({
    requestBody: {
      name: folderName,
      mimeType: "application/vnd.google-apps.folder",
      parents: [parentFolderId],
    },
    fields: "id, name, webViewLink",
    supportsAllDrives: true,
  });
  return { id: response.data.id!, name: response.data.name!, webViewLink: response.data.webViewLink || undefined };
}

export async function moveDocumentToFolder(documentId: string, folderId: string) {
  const drive = getDrive();
  const file = await drive.files.get({ fileId: documentId, fields: "parents", supportsAllDrives: true });
  const previousParents = file.data.parents?.join(",") || "";
  const response = await drive.files.update({
    fileId: documentId,
    addParents: folderId,
    removeParents: previousParents,
    fields: "id, parents, webViewLink, name",
    supportsAllDrives: true,
  });
  return response.data;
}

export async function createDocument(title: string) {
  const docs = google.docs({ version: "v1", auth: getAuth() });
  const response = await docs.documents.create({ requestBody: { title } });
  return { id: response.data.documentId!, title: response.data.title || title, type: "documento" as const };
}

export async function createSheet(title: string) {
  const sheets = google.sheets({ version: "v4", auth: getAuth() });
  const response = await sheets.spreadsheets.create({ requestBody: { properties: { title } } });
  return { id: response.data.spreadsheetId!, title: response.data.properties?.title || title, type: "planilha" as const };
}

export async function createPresentation(title: string) {
  const slides = google.slides({ version: "v1", auth: getAuth() });
  const response = await slides.presentations.create({ requestBody: { title } });
  return { id: response.data.presentationId!, title: response.data.title || title, type: "apresentacao" as const };
}

export async function createForm(title: string) {
  const drive = getDrive();
  const response = await drive.files.create({
    requestBody: { name: title, mimeType: "application/vnd.google-apps.form" },
    fields: "id, name",
    supportsAllDrives: true,
  });
  return { id: response.data.id!, title: response.data.name || title, type: "formulario" as const };
}

export async function copyFile(templateId: string, newTitle: string) {
  const drive = getDrive();
  const res = await drive.files.copy({
    fileId: templateId,
    requestBody: { name: newTitle },
    fields: "id,name,webViewLink",
    supportsAllDrives: true,
  });
  return { id: res.data.id!, name: res.data.name || newTitle, webViewLink: res.data.webViewLink || undefined };
}

export async function uploadFile(fileBuffer: Buffer | ArrayBuffer, fileName: string, folderId: string, mimeType: string) {
  const drive = getDrive();
  const uploadResponse = await drive.files.create({
    requestBody: { name: fileName, parents: [folderId] },
    media: { mimeType, body: bufferToStream(fileBuffer) },
    fields: "id,webViewLink,name",
    supportsAllDrives: true,
  });
  return { id: uploadResponse.data.id!, name: uploadResponse.data.name || fileName, webViewLink: uploadResponse.data.webViewLink || undefined };
}

export function getDocumentUrl(documentType: string, documentId: string): string {
  switch (documentType.toLowerCase()) {
    case "documento":
      return `https://docs.google.com/document/d/${documentId}/edit`;
    case "apresentacao":
    case "apresentação":
      return `https://docs.google.com/presentation/d/${documentId}/edit`;
    case "planilha":
      return `https://docs.google.com/spreadsheets/d/${documentId}/edit`;
    case "formulario":
    case "formulário":
      return `https://docs.google.com/forms/d/${documentId}/edit`;
    default:
      return `https://drive.google.com/file/d/${documentId}/view`;
  }
}
