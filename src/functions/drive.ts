import { google } from "googleapis";
import type { Readable } from "node:stream";
import { createGoogleAuth } from "./auth.js";

function createDriveClient() {
  const auth = createGoogleAuth(["https://www.googleapis.com/auth/drive"]);
  return google.drive({ version: "v3", auth });
}

/**
 * 指定した親フォルダ配下に名前でフォルダを検索し、なければ作成して ID を返す
 */
export async function findOrCreateFolder(name: string, parentId?: string): Promise<string> {
  const drive = createDriveClient();

  const q = [
    `name = '${name}'`,
    `mimeType = 'application/vnd.google-apps.folder'`,
    `trashed = false`,
    ...(parentId ? [`'${parentId}' in parents`] : []),
  ].join(" and ");

  const res = await drive.files.list({
    q,
    fields: "files(id)",
    pageSize: 1,
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });
  const existing = res.data.files?.[0];
  if (existing?.id) return existing.id;

  const created = await drive.files.create({
    requestBody: {
      name,
      mimeType: "application/vnd.google-apps.folder",
      ...(parentId ? { parents: [parentId] } : {}),
    },
    fields: "id",
    supportsAllDrives: true,
  });

  if (!created.data.id) throw new Error(`Failed to create folder: ${name}`);
  return created.data.id;
}

/**
 * ファイルを指定フォルダにアップロードして Drive の fileId を返す
 */
export async function uploadFile(params: {
  name: string;
  mimeType: string;
  stream: Readable;
  parentId: string;
}): Promise<string> {
  const drive = createDriveClient();

  const res = await drive.files.create({
    requestBody: {
      name: params.name,
      parents: [params.parentId],
    },
    media: {
      mimeType: params.mimeType,
      body: params.stream,
    },
    fields: "id",
    supportsAllDrives: true,
  });

  if (!res.data.id) throw new Error(`Failed to upload file: ${params.name}`);
  return res.data.id;
}
