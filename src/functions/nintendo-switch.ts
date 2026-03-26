/**
 * Nintendo みまもりSwitch API クライアント
 *
 * nxapi (https://github.com/samuelthomas2774/nxapi) の Moon API を参考に実装。
 * Nintendo Account の access_token をそのまま Moon API の Bearer トークンとして使用。
 */

const NINTENDO_ACCOUNT_URL = "https://accounts.nintendo.com";
const MOON_API_URL = "https://api-lp1.pctl.srv.nintendo.net/moon";
const MOON_APP_URL = "https://app.lp1.znma.srv.nintendo.net";
const CLIENT_ID = "54789befb391a838";
const USER_AGENT = "moon_ANDROID/2.4.0 (com.nintendo.znma; build:660; ANDROID 34)";

const MOON_SCOPES = [
  "openid",
  "user",
  "user.mii",
  "moonUser:administration",
  "moonDevice:create",
  "moonOwnedDevice:administration",
  "moonParentalControlSetting",
  "moonParentalControlSetting:update",
  "moonParentalControlSettingState",
  "moonPairingState",
  "moonSmartDevice:administration",
  "moonDailySummary",
  "moonMonthlySummary",
].join(" ");

export type MoonDevice = {
  deviceId: string;
  label: string;
};

export type DailySummary = {
  date: string;
  playingTime: number;
  miscTime: number;
  disabledTime: number;
};

// ---- 認証 ----

type AuthInfo = {
  accessToken: string;
  idToken: string;
  expiresAt: number;
  naId: string;
};

/**
 * Nintendo Account session_token → access_token + user info
 */
async function authenticate(sessionToken: string): Promise<AuthInfo> {
  // Step 1: session_token → access_token
  const tokenRes = await fetch(`${NINTENDO_ACCOUNT_URL}/connect/1.0.0/api/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "User-Agent": USER_AGENT,
    },
    body: JSON.stringify({
      client_id: CLIENT_ID,
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer-session-token",
      session_token: sessionToken,
      scope: MOON_SCOPES,
    }),
  });

  if (!tokenRes.ok) {
    throw new Error(
      `Nintendo Account token exchange failed: ${tokenRes.status} ${await tokenRes.text()}`,
    );
  }

  const tokenData = (await tokenRes.json()) as {
    access_token: string;
    id_token: string;
    expires_in: number;
  };

  // Step 2: access_token でユーザー情報を取得（naId を得る）
  const userRes = await fetch("https://api.accounts.nintendo.com/2.0.0/users/me", {
    headers: {
      "User-Agent": USER_AGENT,
      Authorization: `Bearer ${tokenData.access_token}`,
    },
  });

  if (!userRes.ok) {
    throw new Error(`Nintendo Account user info failed: ${userRes.status} ${await userRes.text()}`);
  }

  const userData = (await userRes.json()) as { id: string };

  return {
    accessToken: tokenData.access_token,
    idToken: tokenData.id_token,
    expiresAt: Date.now() + tokenData.expires_in * 1000,
    naId: userData.id,
  };
}

// ---- Moon API クライアント ----

export class NintendoSwitchClient {
  private sessionToken: string;
  private auth: AuthInfo | null = null;

  constructor(sessionToken: string) {
    this.sessionToken = sessionToken;
  }

  private async getAuth(): Promise<AuthInfo> {
    if (!this.auth || Date.now() >= this.auth.expiresAt - 60_000) {
      this.auth = await authenticate(this.sessionToken);
    }
    return this.auth;
  }

  private moonHeaders(accessToken: string): Record<string, string> {
    return {
      "Content-Type": "application/json",
      "User-Agent": USER_AGENT,
      "X-Moon-App-Id": "com.nintendo.znma",
      "X-Moon-Os-Language": "ja-JP",
      "X-Moon-App-Display-Version": "2.4.0",
      "X-Moon-App-Internal-Version": "660",
      "X-Moon-Os": "ANDROID",
      "X-Moon-Os-Version": "34",
      "X-Moon-Model": "Pixel 4 XL",
      "X-Moon-TimeZone": "Asia/Tokyo",
      Authorization: `Bearer ${accessToken}`,
    };
  }

  /** Moon v1 API (api-lp1.pctl.srv.nintendo.net) — 読み取り系 */
  private async requestV1<T>(
    method: string,
    path: string,
    body?: Record<string, unknown>,
  ): Promise<T> {
    const auth = await this.getAuth();
    const res = await fetch(`${MOON_API_URL}${path}`, {
      method,
      headers: this.moonHeaders(auth.accessToken),
      body: body ? JSON.stringify(body) : undefined,
    });

    if (!res.ok) {
      throw new Error(`Moon API v1 error: ${method} ${path} → ${res.status} ${await res.text()}`);
    }

    return (await res.json()) as T;
  }

  /** Moon v2 API (app.lp1.znma.srv.nintendo.net) — 書き込み系（id_tokenで認証） */
  private async requestV2<T>(
    method: string,
    path: string,
    body?: Record<string, unknown>,
  ): Promise<T> {
    const auth = await this.getAuth();
    const res = await fetch(`${MOON_APP_URL}${path}`, {
      method,
      headers: this.moonHeaders(auth.idToken),
      body: body ? JSON.stringify(body) : undefined,
    });

    if (!res.ok) {
      throw new Error(`Moon API v2 error: ${method} ${path} → ${res.status} ${await res.text()}`);
    }

    return (await res.json()) as T;
  }

  /** 登録デバイス一覧を取得 (v1 API) */
  async getDevices(): Promise<MoonDevice[]> {
    const auth = await this.getAuth();
    type DevicesResponse = {
      items: { deviceId: string; label: string }[];
    };
    const data = await this.requestV1<DevicesResponse>("GET", `/v1/users/${auth.naId}/devices`);
    return data.items.map((item) => ({
      deviceId: item.deviceId,
      label: item.label,
    }));
  }

  /** 今日のプレイ時間サマリーを取得 (v1 API) */
  async getDailySummaries(deviceId: string): Promise<DailySummary[]> {
    type SummariesResponse = { items: DailySummary[] };
    const data = await this.requestV1<SummariesResponse>(
      "GET",
      `/v1/devices/${deviceId}/daily_summaries`,
    );
    return data.items;
  }

  /** ペアレンタルコントロール設定状態を取得 (v1 API) */
  async getParentalControlSettingState(deviceId: string): Promise<unknown> {
    return this.requestV1("GET", `/v1/devices/${deviceId}/parental_control_setting_state`);
  }

  /** デバイスの詳細情報を取得 (v1 API) — extraPlayingTime 等を含む */
  async getDeviceDetail(deviceId: string): Promise<unknown> {
    const auth = await this.getAuth();
    type DevicesResponse = { items: { deviceId: string }[] };
    const data = await this.requestV1<DevicesResponse>("GET", `/v1/users/${auth.naId}/devices`);
    return data.items.find((i) => i.deviceId === deviceId) ?? null;
  }

  /** ペアレンタルコントロール設定を取得 (v2 API) */
  async getParentalControlSetting(deviceId: string): Promise<unknown> {
    return this.requestV2(
      "GET",
      `/v2/actions/parentalControlSetting/fetchParentalControlSetting?deviceId=${encodeURIComponent(deviceId)}`,
    );
  }

  /**
   * 追加プレイ時間を付与（今日だけ）
   * 3段階フロー: updateExtraPlayingTime → confirmExtraPlayingTime → fetchExtraPlayingTimeState ポーリング
   * @param deviceId デバイスID
   * @param additionalMinutes 追加する分数（-1で無制限）
   * @param options.withBedtime おやすみ時間を延長するか（デフォルト: false）
   * @param options.pollTimeoutMs ポーリングタイムアウト（デフォルト: 30秒）
   * @param options.onProgress 進捗コールバック
   */
  async addExtraPlayingTime(
    deviceId: string,
    additionalMinutes: number,
    options?: {
      withBedtime?: boolean;
      pollTimeoutMs?: number;
      onProgress?: (status: string, detail?: unknown) => void;
    },
  ): Promise<ExtraPlayingTimeResult> {
    const { withBedtime = false, pollTimeoutMs = 30_000, onProgress } = options ?? {};

    // Step 1: updateExtraPlayingTime
    const updateBody: Record<string, unknown> = {
      deviceId,
      additionalTime: additionalMinutes,
      status: "TO_ADDED",
    };
    if (additionalMinutes === -1) {
      updateBody.status = "TO_INFINITY";
      delete updateBody.additionalTime;
    }

    type UpdateResponse = {
      deviceId: string;
      status: string;
      nextStepDetail: { estimatedBedtimeChanges: { from: string; to: string } } | null;
      updatedAt: number;
    };

    const updateResult = await this.requestV2<UpdateResponse>(
      "POST",
      "/v2/actions/device/updateExtraPlayingTime",
      updateBody,
    );
    onProgress?.("update", updateResult);

    // Step 2: confirmExtraPlayingTime（nextStepDetail がある場合は必須）
    if (updateResult.nextStepDetail) {
      const confirmBody: Record<string, unknown> = {
        additionalTime: additionalMinutes,
        withBedtime,
        deviceId,
      };
      if (additionalMinutes === -1) {
        delete confirmBody.additionalTime;
      }
      const confirmResult = await this.requestV2(
        "POST",
        "/v2/actions/device/confirmExtraPlayingTime",
        confirmBody,
      );
      onProgress?.("confirm", confirmResult);
    }

    // Step 3: fetchExtraPlayingTimeState をポーリング
    const startTime = Date.now();
    const pollInterval = 2_000;

    while (Date.now() - startTime < pollTimeoutMs) {
      const state = await this.requestV2<ExtraPlayingTimeState>(
        "GET",
        `/v3/actions/device/fetchExtraPlayingTimeState?deviceId=${encodeURIComponent(deviceId)}`,
      );
      onProgress?.("poll", state);

      if (state.status === "SUCCESS") {
        return {
          success: true,
          extendedPlayingTime: state.extendedPlayingTime ?? null,
          extraPlayingTime: state.ownedDevice?.device?.extraPlayingTime ?? null,
        };
      }

      await new Promise((resolve) => setTimeout(resolve, pollInterval));
    }

    return { success: false, extendedPlayingTime: null, extraPlayingTime: null };
  }

  /**
   * 追加プレイ時間をキャンセル
   */
  async cancelExtraPlayingTime(
    deviceId: string,
    options?: { pollTimeoutMs?: number; onProgress?: (status: string, detail?: unknown) => void },
  ): Promise<ExtraPlayingTimeResult> {
    const { pollTimeoutMs = 30_000, onProgress } = options ?? {};

    await this.requestV2("POST", "/v2/actions/device/updateExtraPlayingTime", {
      deviceId,
      status: "TO_CANCELED",
    });
    onProgress?.("cancel_requested", null);

    const startTime = Date.now();
    const pollInterval = 2_000;

    while (Date.now() - startTime < pollTimeoutMs) {
      const state = await this.requestV2<ExtraPlayingTimeState>(
        "GET",
        `/v3/actions/device/fetchExtraPlayingTimeState?deviceId=${encodeURIComponent(deviceId)}`,
      );
      onProgress?.("poll", state);

      if (state.status === "SUCCESS") {
        return {
          success: true,
          extendedPlayingTime: null,
          extraPlayingTime: state.ownedDevice?.device?.extraPlayingTime ?? null,
        };
      }

      await new Promise((resolve) => setTimeout(resolve, pollInterval));
    }

    return { success: false, extendedPlayingTime: null, extraPlayingTime: null };
  }
}

type ExtraPlayingTimeState = {
  deviceId: string;
  status: string;
  ownedDevice?: {
    device?: {
      extraPlayingTime?: ExtraPlayingTimeInfo | null;
    };
  };
  extendedPlayingTime?: number;
  updatedAt: number;
};

type ExtraPlayingTimeInfo = {
  inOneDay?: { duration: number; isInfinity: boolean } | null;
  bedtime?: { endTime: { hour: number; minute: number } } | null;
  expiresAt?: number;
};

export type ExtraPlayingTimeResult = {
  success: boolean;
  extendedPlayingTime: number | null;
  extraPlayingTime: ExtraPlayingTimeInfo | null;
};

/**
 * 環境変数からクライアントを生成
 * NINTENDO_SESSION_TOKEN が必要
 */
export function createSwitchClient(): NintendoSwitchClient {
  const sessionToken = process.env.NINTENDO_SESSION_TOKEN;
  if (!sessionToken) {
    throw new Error("NINTENDO_SESSION_TOKEN is not set");
  }
  return new NintendoSwitchClient(sessionToken);
}
