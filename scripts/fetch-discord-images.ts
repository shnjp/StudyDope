/**
 * Discordチャンネルの過去画像を一括ダウンロードするスクリプト
 *
 * Usage:
 *   npx tsx scripts/fetch-discord-images.ts [--from 2026-03-01] [--limit 100] [--channel-id CHANNEL_ID]
 *
 * 環境変数:
 *   DISCORD_BOT_TOKEN  — 必須
 *   SPREADSHEET_ID     — --channel-id 省略時に設定シートから取得
 *
 * 保存先: data/images/<channelId>/<messageId>_<index>.<ext>
 */

import { writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { Client, GatewayIntentBits, type TextChannel } from "discord.js";
import { readSetting } from "../src/functions/settings.js";

const args = process.argv.slice(2);

function getArg(name: string): string | undefined {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 ? args[idx + 1] : undefined;
}

const limit = Number(getArg("limit") ?? "0"); // 0 = 全件
const channelIdArg = getArg("channel-id");
const fromDateArg = getArg("from"); // YYYY-MM-DD

/** Discord snowflake epoch (2015-01-01T00:00:00.000Z) */
const DISCORD_EPOCH = 1420070400000n;

/** 日付文字列 → その日の0:00に相当する snowflake ID */
function dateToSnowflake(dateStr: string): string {
  const ts = BigInt(new Date(`${dateStr}T00:00:00Z`).getTime());
  return String((ts - DISCORD_EPOCH) << 22n);
}

const token = process.env.DISCORD_BOT_TOKEN;
if (!token) {
  console.error("DISCORD_BOT_TOKEN が未設定です");
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMessages,
  ],
});

async function resolveChannelId(): Promise<string> {
  if (channelIdArg) return channelIdArg;
  const id = await readSetting("DISCORD_CHILD_CHANNEL_ID");
  if (!id) {
    console.error(
      "チャンネルIDが特定できません。--channel-id を指定するか設定シートに DISCORD_CHILD_CHANNEL_ID を設定してください",
    );
    process.exit(1);
  }
  return id;
}

async function main() {
  await client.login(token);
  console.log(`Logged in as ${client.user?.tag}`);

  const channelId = await resolveChannelId();
  const channel = (await client.channels.fetch(channelId)) as TextChannel;
  if (!channel) {
    console.error(`チャンネル ${channelId} が見つかりません`);
    process.exit(1);
  }
  const fromSnowflake = fromDateArg ? dateToSnowflake(fromDateArg) : undefined;
  console.log(
    `チャンネル: #${channel.name} (${channelId})${fromDateArg ? ` [${fromDateArg}〜]` : ""}`,
  );

  const outDir = join(process.cwd(), "data", "images", channelId);
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });

  let fetched = 0;
  let downloaded = 0;
  let skipped = 0;
  let before: string | undefined;

  let reachedFrom = false;
  while (true) {
    const batch = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
    if (batch.size === 0) break;

    for (const [, msg] of batch) {
      // --from より古いメッセージに達したら終了
      if (fromSnowflake && msg.id < fromSnowflake) {
        reachedFrom = true;
        break;
      }
      const imageAttachments = [...msg.attachments.values()].filter((a) =>
        a.contentType?.startsWith("image/"),
      );
      for (let i = 0; i < imageAttachments.length; i++) {
        const att = imageAttachments[i];
        const ext = att.name?.split(".").pop() ?? "jpg";
        const filename = `${msg.id}_${i}.${ext}`;
        const filepath = join(outDir, filename);

        if (existsSync(filepath)) {
          skipped++;
          continue;
        }

        const res = await fetch(att.url);
        if (!res.ok) {
          console.warn(`  ❌ ダウンロード失敗: ${att.url} (${res.status})`);
          continue;
        }
        writeFileSync(filepath, Buffer.from(await res.arrayBuffer()));
        downloaded++;

        const date = msg.createdAt.toISOString().slice(0, 10);
        const text = msg.content.replace(/<@!?\d+>/g, "").trim();
        console.log(`  📸 ${filename} [${date}] ${text ? `「${text}」` : "(テキストなし)"}`);
      }
    }

    fetched += batch.size;
    before = batch.last()?.id;
    process.stdout.write(
      `\r${fetched} メッセージ処理済み, ${downloaded} 新規, ${skipped} スキップ`,
    );

    if (reachedFrom || (limit > 0 && downloaded >= limit)) break;
  }

  console.log(`\n完了: ${downloaded} 新規ダウンロード, ${skipped} スキップ（既存） → ${outDir}`);
  client.destroy();
}

main().catch((err) => {
  console.error(err);
  client.destroy();
  process.exit(1);
});
