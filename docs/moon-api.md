# Nintendo みまもりSwitch Moon API リファレンス

mitmproxyによる実アプリ（znma_ios/2.4.0 build:660）のトラフィックキャプチャに基づく。

---

## 基本情報

| 項目        | 値                                                                                   |
| ----------- | ------------------------------------------------------------------------------------ |
| v2 Base URL | `https://app.lp1.znma.srv.nintendo.net`                                              |
| v1 Base URL | `https://api-lp1.pctl.srv.nintendo.net/moon`                                         |
| 認証        | `Authorization: Bearer {id_token}`                                                   |
| User-Agent  | `znma_ios/2.4.0 (com.nintendo.znma; build:660; iOS ...)` or `moon_ANDROID/2.4.0 ...` |

### 共通ヘッダ

```
X-Moon-App-Id: com.nintendo.znma
X-Moon-Os: IOS / ANDROID
X-Moon-Os-Version: {os_version}
X-Moon-Os-Language: ja-JP
X-Moon-App-Language: ja-JP
X-Moon-App-Display-Version: 2.4.0
X-Moon-App-Internal-Version: 660
X-Moon-Model: {device_model}
X-Moon-TimeZone: Asia/Tokyo
```

> Nintendo は定期的にバージョンチェックを厳格化する（400 `update_required`）。
> `X-Moon-App-Display-Version` / `X-Moon-App-Internal-Version` は最新に保つこと。

---

## エンドポイント一覧

### 読み取り系（GET）

| エンドポイント     | バージョン | パス                                                                               |
| ------------------ | ---------- | ---------------------------------------------------------------------------------- |
| ペアコン設定取得   | v3         | `GET /v3/actions/parentalControlSetting/fetchParentalControlSetting?deviceId={ID}` |
| チャット設定取得   | v2         | `GET /v2/actions/chat/fetchChatSetting?deviceId={ID}`                              |
| 追加時間状態取得   | v3         | `GET /v3/actions/device/fetchExtraPlayingTimeState?deviceId={ID}`                  |
| デバイス一覧       | v1         | `GET /v1/users/{naId}/devices`                                                     |
| デイリーサマリー   | v1         | `GET /v1/devices/{deviceId}/daily_summaries`                                       |
| マンスリーサマリー | v1         | `GET /v1/devices/{deviceId}/monthly_summaries`                                     |

### 書き込み系（POST）

| エンドポイント     | バージョン | パス                                                             |
| ------------------ | ---------- | ---------------------------------------------------------------- |
| 追加時間リクエスト | v2         | `POST /v2/actions/device/updateExtraPlayingTime`                 |
| 追加時間確定       | v2         | `POST /v2/actions/device/confirmExtraPlayingTime`                |
| プレイタイマー更新 | v3         | `POST /v3/actions/parentalControlSetting/updatePlayTimer`        |
| 制限レベル更新     | v2         | `POST /v2/actions/parentalControlSetting/updateRestrictionLevel` |
| 暗証番号更新       | v2         | `POST /v2/actions/parentalControlSetting/updateUnlockCode`       |

---

## 追加プレイ時間フロー（Extra Playing Time）

bedtime 設定が有効な場合、**3段階のフロー**が必要。

### Step 1: updateExtraPlayingTime（追加リクエスト）

```
POST /v2/actions/device/updateExtraPlayingTime
```

**Request:**

```json
{
  "deviceId": "{device_id}",
  "status": "TO_ADDED",
  "additionalTime": 5
}
```

**Response:**

```json
{
  "deviceId": "{device_id}",
  "status": "TO_ADDED",
  "nextStepDetail": {
    "estimatedBedtimeChanges": {
      "from": "23:30",
      "to": "23:35"
    }
  },
  "updatedAt": 1774494667
}
```

- `nextStepDetail` が非 null → bedtime が有効。**Step 2 の confirm が必須**。
- `nextStepDetail` が null → bedtime が無効。confirm なしで適用される（未検証）。

### Step 2: confirmExtraPlayingTime（確定）

```
POST /v2/actions/device/confirmExtraPlayingTime
```

**おやすみ延長なしの場合:**

```json
{
  "additionalTime": 5,
  "withBedtime": false,
  "deviceId": "{device_id}"
}
```

**おやすみ延長ありの場合:**

```json
{
  "additionalTime": 5,
  "withBedtime": true,
  "deviceId": "{device_id}"
}
```

**Response:**

```json
{
  "deviceId": "{device_id}",
  "status": "TO_ADDED",
  "updatedAt": 1774494673
}
```

### Step 3: fetchExtraPlayingTimeState（同期待ち＝ポーリング）

```
GET /v3/actions/device/fetchExtraPlayingTimeState?deviceId={device_id}
```

confirm 直後は `status: "TO_ADDED"` が返る。Switchが同期すると `status: "SUCCESS"` になる。

**同期待ち中:**

```json
{
  "deviceId": "{device_id}",
  "status": "TO_ADDED",
  "updatedAt": 1774494673
}
```

**同期完了（withBedtime: false の場合）:**

```json
{
  "deviceId": "{device_id}",
  "status": "SUCCESS",
  "ownedDevice": {
    "device": {
      "extraPlayingTime": {
        "inOneDay": { "duration": 5, "isInfinity": false },
        "bedtime": null,
        "expiresAt": 1774537199
      }
    }
  },
  "extendedPlayingTime": 5,
  "updatedAt": 1774494675
}
```

**同期完了（withBedtime: true の場合）:**

```json
{
  "deviceId": "{device_id}",
  "status": "SUCCESS",
  "ownedDevice": {
    "device": {
      "extraPlayingTime": {
        "inOneDay": { "duration": 10, "isInfinity": false },
        "bedtime": { "endTime": { "hour": 23, "minute": 35 } },
        "expiresAt": 1774537199
      }
    }
  },
  "extendedPlayingTime": 10,
  "updatedAt": 1774494686
}
```

- `withBedtime: true` → `extraPlayingTime.bedtime.endTime` におやすみ延長後の時刻が入る
- `withBedtime: false` → `extraPlayingTime.bedtime` は null
- `extendedPlayingTime` = 累計の追加時間（分）
- `inOneDay.duration` = 累計の追加時間（分）。複数回追加すると加算される

### 追加時間のキャンセル

```
POST /v2/actions/device/updateExtraPlayingTime
```

**Request:**

```json
{
  "deviceId": "{device_id}",
  "status": "TO_CANCELED"
}
```

**Response:**

```json
{
  "deviceId": "{device_id}",
  "status": "TO_CANCELED",
  "nextStepDetail": null,
  "updatedAt": 1774494691
}
```

キャンセルは confirm 不要。`fetchExtraPlayingTimeState` で `SUCCESS` + `extraPlayingTime: null` になるまでポーリング。

### 無制限追加（未キャプチャ、推定）

```json
{
  "deviceId": "{device_id}",
  "status": "TO_INFINITY"
}
```

---

## ステータス遷移まとめ

```
updateExtraPlayingTime (TO_ADDED)
  ↓
  nextStepDetail が null → そのまま同期待ちへ（confirm 不要と推定）
  nextStepDetail が非null → confirmExtraPlayingTime で確定
    ↓
  fetchExtraPlayingTimeState をポーリング
    status: "TO_ADDED" → まだ同期中
    status: "SUCCESS"  → 完了（extraPlayingTime に結果）

updateExtraPlayingTime (TO_CANCELED)
  ↓
  fetchExtraPlayingTimeState をポーリング
    status: "TO_CANCELED" → まだ同期中
    status: "SUCCESS"     → 完了（extraPlayingTime: null）
```

---

## fetchParentalControlSetting レスポンス構造

```
GET /v3/actions/parentalControlSetting/fetchParentalControlSetting?deviceId={ID}
```

> **注意:** v2 でも動作するが、実アプリは v3 を使用している。

```json
{
  "parentalControlSetting": {
    "deviceId": "...",
    "unlockCode": "9999",
    "functionalRestrictionLevel": "CHILDREN",
    "customSettings": { ... },
    "playTimerRegulations": {
      "timerMode": "DAILY",
      "restrictionMode": "FORCED_TERMINATION",
      "dailyRegulations": {
        "timeToPlayInOneDay": {
          "enabled": true,
          "limitTime": 15
        },
        "bedtime": {
          "enabled": true,
          "endingTime": { "hour": 23, "minute": 30 },
          "startingTime": { "hour": 6, "minute": 0 }
        }
      },
      "eachDayOfTheWeekRegulations": { ... }
    },
    "whitelistedApplicationList": [ ... ],
    "etag": "..."
  },
  "ownedDevice": {
    "deviceId": "...",
    "device": {
      "extraPlayingTime": null,
      "platformGeneration": "P01",
      "externalNickname": "..."
    },
    "label": "...",
    "parentalControlSettingStatus": "SYNCHRONIZED"
  }
}
```

### bedtime フィールドの意味

| フィールド             | 意味                                     | 例    |
| ---------------------- | ---------------------------------------- | ----- |
| `bedtime.endingTime`   | おやすみ開始時刻（プレイ不可になる時刻） | 23:30 |
| `bedtime.startingTime` | おやすみ終了時刻（プレイ可能になる時刻） | 6:00  |

> フィールド名が直感に反する。`endingTime` = 「1日の終了時刻」= おやすみ開始。
