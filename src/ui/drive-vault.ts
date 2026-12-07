import { GeminiUserError } from "./gemini-error";

const files = "https://www.googleapis.com/drive/v3/files";
const uploads = "https://www.googleapis.com/upload/drive/v3/files";
const name = "grammend-gemini-key-v2.json";

export class DriveAuthorizationError extends GeminiUserError {}
export class DriveKeyMissing extends GeminiUserError {}

export function driveVault(token: string, signal: AbortSignal, forgetAuthorization?: () => void) {
  async function request(url: string, method = "GET", body?: string, contentType?: string) {
    const headers = new Headers({ Authorization: `Bearer ${token}` });
    if (contentType) headers.set("Content-Type", contentType);
    const response = await fetch(url, {
      method, headers, body, signal, cache: "no-store", redirect: "error", credentials: "omit",
    });
    if (response.status === 401 || response.status === 403) forgetAuthorization?.();
    if (response.status === 401) throw new DriveAuthorizationError("Google Drive 授權已失效，請再次按下按鈕重新授權。");
    if (response.status === 403) throw new DriveAuthorizationError("無法存取 Google Drive，請確認已授權且專案已啟用 Drive API。");
    if (!response.ok) throw new GeminiUserError("Google Drive 操作失敗，請稍後再試。");
    return response;
  }

  async function list(): Promise<string[]> {
    const params = new URLSearchParams({
      spaces: "appDataFolder", q: `name = '${name}' and trashed = false`,
      orderBy: "modifiedTime desc", fields: "nextPageToken,files(id)",
    });
    const ids: string[] = [];
    do {
      const page = await (await request(`${files}?${params}`)).json();
      for (const file of page.files) ids.push(encodeURIComponent(file.id));
      if (!page.nextPageToken) break;
      params.set("pageToken", page.nextPageToken);
    } while (true);
    return ids;
  }

  return {
    async read() {
      const [id] = await list();
      if (!id) throw new DriveKeyMissing("此 Google 帳號尚未儲存金鑰，請在設定中輸入金鑰。");
      const { apiKey } = await (await request(`${files}/${id}?alt=media`)).json();
      if (typeof apiKey !== "string" || !apiKey.trim() || apiKey.length > 256) {
        throw new GeminiUserError("無法讀取金鑰，請重新儲存。");
      }
      return apiKey;
    },
    async save(apiKey: string) {
      const [id] = await list();
      const data = JSON.stringify({ apiKey });
      if (id) {
        await request(`${uploads}/${id}?uploadType=media`, "PATCH", data, "application/json");
        return;
      }
      const boundary = crypto.randomUUID();
      const metadata = JSON.stringify({ name, parents: ["appDataFolder"], mimeType: "application/json" });
      const body = [metadata, data].map(part => `--${boundary}\r\nContent-Type: application/json\r\n\r\n${part}\r\n`).join("");
      await request(`${uploads}?uploadType=multipart`, "POST", body + `--${boundary}--\r\n`, `multipart/related; boundary=${boundary}`);
    },
    async remove() {
      for (const id of await list()) await request(`${files}/${id}`, "DELETE");
    },
  };
}
