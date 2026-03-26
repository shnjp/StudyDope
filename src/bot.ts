import {
  Client,
  Events,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
  type TextChannel,
} from "discord.js";
import { GeminiAnalyzer } from "./ai/gemini.js";
import type { ImageInput } from "./ai/interface.js";
import {
  type HomeworkTask,
  carryOverUnfinishedTasks,
  completeTask,
  completeTaskEarly,
  formatMorningMessage,
  formatProgressMessage,
  getTodayHomework,
  getUpcomingTasks,
} from "./functions/daily-homework.js";
import { createSwitchClient } from "./functions/nintendo-switch.js";
import {
  getBalance,
  grantPoints,
  processRewardForCompletion,
  usePoints,
} from "./functions/reward.js";
import { invalidateSettingsCache, readAllSettings, readSetting } from "./functions/settings.js";

function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value) throw new Error(`${key} is not set`);
  return value;
}

// ---- スラッシュコマンド定義 ----

const todayTaskCommand = new SlashCommandBuilder()
  .setName("今日のタスク")
  .setDescription("今日の宿題一覧と進捗を表示する");

const pointCheckCommand = new SlashCommandBuilder()
  .setName("ポイント確認")
  .setDescription("褒美ポイントの残高を確認する");

const pointUseCommand = new SlashCommandBuilder()
  .setName("ポイント使う")
  .setDescription("ポイントを使ってSwitchの時間を延長する")
  .addIntegerOption((option) =>
    option
      .setName("分数")
      .setDescription("使用するポイント（分数）")
      .setRequired(true)
      .addChoices(
        { name: "5分（5pt）", value: 5 },
        { name: "15分（15pt）", value: 15 },
        { name: "30分（30pt）", value: 30 },
      ),
  );

const pointGrantCommand = new SlashCommandBuilder()
  .setName("ポイント付与")
  .setDescription("【親専用】ポイントを手動付与する")
  .addIntegerOption((option) =>
    option.setName("ポイント").setDescription("付与するポイント数").setRequired(true),
  )
  .addStringOption((option) =>
    option.setName("理由").setDescription("付与理由").setRequired(false),
  );

const debugCommandDef = new SlashCommandBuilder()
  .setName("debug")
  .setDescription("【親専用】デバッグ情報を表示する")
  .addStringOption((option) =>
    option
      .setName("種類")
      .setDescription("表示する情報")
      .setRequired(true)
      .addChoices(
        { name: "設定シート", value: "settings" },
        { name: "環境変数", value: "env" },
        { name: "キャッシュクリア", value: "cache-clear" },
      ),
  );

const commands = [
  todayTaskCommand,
  pointCheckCommand,
  pointUseCommand,
  pointGrantCommand,
  debugCommandDef,
];

// ---- Bot起動 ----

export async function startBot(): Promise<void> {
  const token = requireEnv("DISCORD_BOT_TOKEN");
  const guildId = requireEnv("DISCORD_GUILD_ID");
  const spreadsheetId = requireEnv("SPREADSHEET_ID");

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
  });

  // ---- スラッシュコマンド登録 ----
  const rest = new REST({ version: "10" }).setToken(token);
  console.log("スラッシュコマンドを登録中...");
  await rest.put(Routes.applicationGuildCommands(requireEnv("DISCORD_APP_ID"), guildId), {
    body: commands.map((c) => c.toJSON()),
  });
  console.log("スラッシュコマンド登録完了");

  // ---- 設定読み込み ----
  const parentUserId = await readSetting("DISCORD_PARENT_USER_ID", spreadsheetId);
  const childChannelId = await readSetting("DISCORD_CHILD_CHANNEL_ID", spreadsheetId);

  const isParent = (userId: string) => parentUserId === userId;
  const isChildChannel = (channelId: string) => childChannelId === channelId;

  // ---- イベントハンドラ ----

  client.once(Events.ClientReady, (c) => {
    console.log(`✅ Bot起動完了: ${c.user.tag}`);
    if (parentUserId) console.log(`  親ユーザーID: ${parentUserId}`);
    if (childChannelId) console.log(`  子供チャンネルID: ${childChannelId}`);
    scheduleNotifications(client, spreadsheetId, childChannelId);
  });

  // スラッシュコマンド
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;

    const userId = interaction.user.id;

    // ---- 誰でも使えるコマンド ----

    if (interaction.commandName === "今日のタスク") {
      await interaction.deferReply();
      const homework = await getTodayHomework(spreadsheetId);
      const msg = formatProgressMessage(homework);
      await interaction.editReply(msg);
      return;
    }

    if (interaction.commandName === "ポイント確認") {
      await interaction.deferReply();
      const balance = await getBalance(spreadsheetId);
      await interaction.editReply(
        `残高チェック、ドロップするぜ🎤\n今のストック: **${balance}pt**（= Switch ${balance}分分）\n\n使いたいときは「/ポイント使う [分数]」でコールしな👊`,
      );
      return;
    }

    // ---- 子供専用コマンド（親は使えない） ----

    if (interaction.commandName === "ポイント使う") {
      if (isParent(userId)) {
        await interaction.reply({ content: "このコマンドは子供専用だよ", ephemeral: true });
        return;
      }
      await interaction.deferReply();
      const minutes = interaction.options.getInteger("分数", true);

      const result = await usePoints(spreadsheetId, minutes);
      if (!result) {
        const balance = await getBalance(spreadsheetId);
        await interaction.editReply(
          `残高不足だぜ😔 今のストック: ${balance}pt\n${minutes}pt使おうとしたけど足りねえ...もっと稼いでこい💪`,
        );
        return;
      }

      try {
        const switchClient = createSwitchClient();
        const devices = await switchClient.getDevices();
        if (devices.length === 0) {
          await interaction.editReply(
            `${minutes}pt使ったぜ！残高: ${result.newBalance}pt\n\n...だがSwitchが見つからなかった😔 ポイントは減ってるから、親に言って手動で解放してもらってくれ`,
          );
          return;
        }
        await interaction.editReply(`${minutes}pt使って、スイッチ解放かけるぜ🎮 ちょい待ちな...`);
        const switchResult = await switchClient.addExtraPlayingTime(devices[0].deviceId, minutes);
        if (switchResult.success) {
          await interaction.editReply(
            `YO！スイッチ解放完了！${minutes}分間フルでエンジョイしな🎮🔥\n残高: ${result.newBalance}pt、また稼いでこいよ💪`,
          );
        } else {
          await interaction.editReply(
            `${minutes}pt使ったぜ！残高: ${result.newBalance}pt\n\nSwitchへの反映に時間かかってるけど、もうすぐ解放されるはずだぜ⏳`,
          );
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        console.error("Switch制御エラー:", errMsg);
        await interaction.editReply(
          `${minutes}pt使ったぜ！残高: ${result.newBalance}pt\n\n...マジか、今日は師匠の電波が届かなかった😔\nポイントは減ってるから、親に言って手動で解放してもらってくれ`,
        );
      }
      return;
    }

    // ---- 親専用コマンド ----

    if (interaction.commandName === "ポイント付与") {
      if (!isParent(userId)) {
        await interaction.reply({ content: "このコマンドは親専用だよ👊", ephemeral: true });
        return;
      }
      await interaction.deferReply();
      const points = interaction.options.getInteger("ポイント", true);
      const reason = interaction.options.getString("理由") ?? "手動付与";

      const result = await grantPoints(spreadsheetId, "手動付与", points, reason);
      await interaction.editReply(
        `✅ ${points}pt を付与しました\n理由: ${reason}\n残高: ${result.newBalance}pt`,
      );
      return;
    }

    if (interaction.commandName === "debug") {
      if (!isParent(userId)) {
        await interaction.reply({ content: "このコマンドは親専用だよ👊", ephemeral: true });
        return;
      }
      const type = interaction.options.getString("種類", true);
      await interaction.deferReply({ ephemeral: true });

      if (type === "settings") {
        const settings = await readAllSettings(spreadsheetId);
        const lines = ["**設定シート**"];
        for (const [key, value] of settings) {
          lines.push(`\`${key}\`: ${value || "(未設定)"}`);
        }
        await interaction.editReply(lines.join("\n"));
      } else if (type === "env") {
        const keys = [
          "SPREADSHEET_ID",
          "GEMINI_API_KEY",
          "DISCORD_BOT_TOKEN",
          "DISCORD_APP_ID",
          "DISCORD_GUILD_ID",
          "NINTENDO_SESSION_TOKEN",
        ];
        const lines = ["**環境変数**"];
        for (const key of keys) {
          const value = process.env[key];
          if (!value) {
            lines.push(`\`${key}\`: ❌ 未設定`);
          } else if (key.includes("KEY") || key.includes("TOKEN")) {
            lines.push(`\`${key}\`: ✅ (${value.length}文字)`);
          } else {
            lines.push(`\`${key}\`: ✅ ${value}`);
          }
        }
        await interaction.editReply(lines.join("\n"));
      } else if (type === "cache-clear") {
        invalidateSettingsCache();
        await interaction.editReply("✅ 設定キャッシュをクリアしました");
      }
    }
  });

  // ---- 会話状態管理（写真の紐づけ用） ----
  type PendingReport = { imageUrls: string[]; timestamp: number };
  const pendingReports = new Map<string, PendingReport>();
  const PENDING_TIMEOUT_MS = 5 * 60 * 1000; // 5分

  /** 完了報告を処理する共通関数 */
  async function processCompletionReport(
    channel: { send: (content: string) => Promise<unknown> },
    text: string,
    imageUrls: string[],
  ) {
    const homework = await getTodayHomework(spreadsheetId);
    const allTasks = [...homework.must, ...homework.normal, ...homework.bonus];
    const remaining = allTasks.filter((t) => t.status !== "完了");
    let isEarlyCompletion = false;

    // 今日のタスクが全完了 → 先取りタスクを検索
    if (remaining.length === 0) {
      const upcoming = await getUpcomingTasks(spreadsheetId);
      if (upcoming.length === 0) {
        await channel.send("今日のミッションはもう全部クリア済みだ👊 先のタスクもないぜ！");
        return;
      }
      // 先取りモードで処理を続行
      remaining.push(...upcoming);
      isEarlyCompletion = true;
    }

    // Gemini で自然文を解析
    const analyzer = new GeminiAnalyzer();
    const remainingNames = remaining.map((t) => `${t.subject}: ${t.partName}`);
    const parsed = await analyzer.parseHomeworkReport(text, remainingNames);

    if (parsed.unclear) {
      const remainingList = remaining.map((t) => `  ⬜ ${t.subject} ${t.partName}`).join("\n");
      await channel.send(
        `写真受け取ったぜ📸\nどの科目の写真か教えてくれ👇\n${isEarlyCompletion ? "先取りできるタスク" : "今日残ってるの"}はこれだぜ:\n\n${remainingList}`,
      );
      return;
    }

    // マッチしたタスクを収集（「科目: パート名」形式でもパート名のみでもマッチ）
    let toComplete: HomeworkTask[] = [];
    for (const taskName of parsed.matchedTasks) {
      const matched = remaining.find(
        (t) =>
          t.partName === taskName ||
          `${t.subject}: ${t.partName}` === taskName ||
          taskName.endsWith(t.partName),
      );
      if (matched && !toComplete.includes(matched)) toComplete.push(matched);
    }

    // AI が matchedTasks を返したがマッチしない場合、科目で fallback
    if (toComplete.length === 0 && parsed.subject) {
      toComplete = remaining.filter((t) => t.subject === parsed.subject);
    }

    // 当日タスクでマッチしなかった場合、先取りタスクを検索
    if (toComplete.length === 0 && !isEarlyCompletion) {
      const upcoming = await getUpcomingTasks(spreadsheetId);
      const upcomingNames = upcoming.map((t) => `${t.subject}: ${t.partName}`);
      if (upcoming.length > 0) {
        const reParsed = await analyzer.parseHomeworkReport(text, upcomingNames);
        if (!reParsed.unclear) {
          for (const taskName of reParsed.matchedTasks) {
            const matched = upcoming.find(
              (t) =>
                t.partName === taskName ||
                `${t.subject}: ${t.partName}` === taskName ||
                taskName.endsWith(t.partName),
            );
            if (matched && !toComplete.includes(matched)) toComplete.push(matched);
          }
          if (toComplete.length === 0 && reParsed.subject) {
            toComplete = upcoming.filter((t) => t.subject === reParsed.subject);
          }
          if (toComplete.length > 0) isEarlyCompletion = true;
        }
      }
    }

    if (toComplete.length === 0) {
      const remainingList = remaining.map((t) => `  ⬜ ${t.subject} ${t.partName}`).join("\n");
      await channel.send(
        `写真受け取ったぜ📸\nうーん、どのタスクかわからなかった…教えてくれ👇\n\n${remainingList}`,
      );
      return;
    }

    await channel.send("写真受け取ったぜ📸 チェック中...");

    // 写真の AI 解析（必須 — 写真で実際にやった証拠を確認する）
    const errorTasks: string[] = [];
    let hasCopyingSuspicion = false;
    const images: ImageInput[] = imageUrls.map((url) => ({ type: "url" as const, url }));
    const taskListForPrompt = toComplete.map((t) => `- ${t.partName}`).join("\n");
    try {
      const analysis = await analyzer.analyzeHomework(
        images,
        `この写真は子供の宿題です。\n\n以下のタスクが完了しているか、写真を見て判定してください:\n${taskListForPrompt}\n\ncompletedはタスクが実際に取り組まれている証拠が写真に写っている場合のみtrueにしてください。`,
      );

      // AIが completed: true と判定したタスクだけ残す
      const verified: HomeworkTask[] = [];
      for (const aiTask of analysis.tasks) {
        const matched = toComplete.find((t) => t.partName === aiTask.partName);
        if (matched && aiTask.completed) {
          verified.push(matched);
        }
        if (aiTask.hasErrorMark) errorTasks.push(aiTask.partName);
        if (aiTask.suspectedCopying) hasCopyingSuspicion = true;
      }

      // AI が1つも verified しなかった場合、テキスト特定分をそのまま完了にする（フォールバック）
      if (verified.length > 0) {
        toComplete = verified;
      }
    } catch {
      // AI解析失敗時はテキスト特定分をそのまま完了にする
    }

    // 完了処理
    for (const task of toComplete) {
      if (isEarlyCompletion) {
        await completeTaskEarly(spreadsheetId, task);
      } else {
        await completeTask(spreadsheetId, task);
      }
    }

    // 完了後の進捗
    const updatedHomework = await getTodayHomework(spreadsheetId);
    const mustDone = updatedHomework.must.filter((t) => t.status === "完了").length;
    const mustTotal = updatedHomework.must.length;
    const bar =
      "█".repeat(Math.round((mustDone / Math.max(mustTotal, 1)) * 10)) +
      "░".repeat(10 - Math.round((mustDone / Math.max(mustTotal, 1)) * 10));

    // キャラクター応答を生成
    const completedNames = toComplete.map((t) => `${t.subject} ${t.partName}`).join(", ");
    let characterLine: string;
    try {
      const earlyNote = isEarlyCompletion ? "（先取りで予定日より前に完了！）" : "";
      const charResp = await analyzer.generateCharacterResponse(
        `子供が宿題を完了報告した。完了タスク: ${completedNames}。${earlyNote}マスト進捗: ${mustDone}/${mustTotal}。${mustDone === mustTotal ? "マスト全完了！" : ""}`,
      );
      characterLine = charResp.message;
    } catch {
      characterLine =
        mustDone === mustTotal && mustTotal > 0
          ? "YO YO YO！！マスト全部落とした、パーフェクトだ！！🎉🔥🎤"
          : "いいペースだ、その調子で行け🔥";
    }

    const lines: string[] = [];
    if (isEarlyCompletion) {
      lines.push("🚀 先取りクリア！予定日より前に片付けたな、やるじゃねーか！");
      lines.push("");
    }
    if (toComplete.length === 1) {
      const dateNote = isEarlyCompletion ? ` (予定: ${toComplete[0].date})` : "";
      lines.push(`${toComplete[0].subject} ${toComplete[0].partName}${dateNote} ── CONFIRMED！💪`);
    } else {
      const subjects = [...new Set(toComplete.map((t) => t.subject))];
      lines.push(`${subjects.join("・")}の以下をクリアにしたぜ💪`);
      for (const t of toComplete) {
        const dateNote = isEarlyCompletion ? ` (予定: ${t.date})` : "";
        lines.push(`  ✅ ${t.partName}${dateNote}`);
      }
    }

    if (errorTasks.length > 0) {
      lines.push("");
      lines.push("❌が見つかったぜ。弱点はビートに刻んで記録した🔥");
      for (const name of errorTasks) {
        lines.push(`  ・${name}`);
      }
      lines.push("あとでリベンジしてやれ！");
    }

    lines.push("");
    lines.push(`マスト進捗: ${bar} ${mustDone}/${mustTotal} 完了`);

    // ポイント付与
    const allMustCompleted = mustDone === mustTotal && mustTotal > 0;
    const rewards: { points: number; type: string; newBalance: number }[] = [];
    for (const task of toComplete) {
      if (task.priority === "normal" || task.priority === "bonus") {
        const reward = await processRewardForCompletion(
          spreadsheetId,
          task.priority,
          false,
          task.subject,
          task.partName,
        );
        if (reward) rewards.push(reward);
      }
    }
    if (allMustCompleted) {
      const reward = await processRewardForCompletion(spreadsheetId, "must", true, "", "");
      if (reward) rewards.push(reward);
    }

    lines.push("");
    lines.push(characterLine);

    if (rewards.length > 0) {
      const lastBalance = rewards[rewards.length - 1].newBalance;
      const totalPoints = rewards.reduce((s, r) => s + r.points, 0);
      lines.push("");
      lines.push(`⭐ +${totalPoints}pt ゲット！`);
      for (const r of rewards) {
        lines.push(`  ・${r.type} +${r.points}pt`);
      }
      lines.push(`残高: ${lastBalance}pt`);
    }

    await channel.send(lines.join("\n"));

    // 丸写し疑惑 → 親にDM
    if (hasCopyingSuspicion && parentUserId) {
      try {
        const parentUser = await client.users.fetch(parentUserId);
        const subjects = [...new Set(toComplete.map((t) => t.subject))].join("・");
        await parentUser.send(
          `⚠️ 丸写し疑惑の報告\n\n${subjects}の宿題写真で丸写しの可能性が検出されました。\n対象: ${completedNames}\n\n確認をお願いします。`,
        );
      } catch (err) {
        console.error("親へのDM送信エラー:", err);
      }
    }
  }

  // ---- メンション応答 ----
  const { ChatResponder } = await import("./functions/chat.js");
  const chatResponder = new ChatResponder();

  // メッセージ受信
  client.on(Events.MessageCreate, async (message) => {
    if (message.author.bot) return;

    // チャット応答
    const isMentioned = message.mentions.has(client.user!);
    const isReplyToBot =
      message.reference?.messageId &&
      (await message.channel.messages.fetch(message.reference.messageId).catch(() => null))?.author
        ?.id === client.user!.id;

    // メンション or Botへの返信 → 確定応答
    if (isMentioned || isReplyToBot) {
      const text = message.content.replace(/<@!?\d+>/g, "").trim();
      if (!text) return;

      try {
        const reply = await chatResponder.reply(message.author.id, text);
        await message.reply(reply);
      } catch (err) {
        console.error("チャット応答エラー:", err);
        await message.reply("...今ちょっと電波悪いわ、もう1回言ってくれ🎤");
      }
      return;
    }

    // 直近5分以内に会話中 → LLMが関連性を判断して応答
    if (chatResponder.shouldAutoReply(message.author.id)) {
      const text = message.content.replace(/<@!?\d+>/g, "").trim();
      if (text) {
        try {
          const reply = await chatResponder.tryReply(message.author.id, text);
          if (reply) {
            await message.reply(reply);
            return;
          }
        } catch (err) {
          console.error("チャット自動応答エラー:", err);
        }
      }
      // 無関係と判断された場合はフォールスルーして通常処理へ
    }

    if (!isChildChannel(message.channelId)) return;

    // 親からのメッセージ → 管理系操作（TODO: テキスト登録、スケジュール等）
    if (isParent(message.author.id)) {
      return;
    }

    const imageAttachments = [...message.attachments.values()].filter((a) =>
      a.contentType?.startsWith("image/"),
    );
    const text = message.content.trim();
    const hasImage = imageAttachments.length > 0;

    // 写真あり + テキストあり → そのまま完了報告処理
    if (hasImage && text) {
      pendingReports.delete(message.channelId);
      const imageUrls = imageAttachments.map((a) => a.url);
      await processCompletionReport(message.channel, text, imageUrls);
      return;
    }

    // 写真あり + テキストなし → pending に保存して聞き返す
    if (hasImage && !text) {
      pendingReports.set(message.channelId, {
        imageUrls: imageAttachments.map((a) => a.url),
        timestamp: Date.now(),
      });
      await message.reply(
        "写真受け取ったぜ📸\nでもどの科目の写真か教えてくれ👇\n例: 「算数おわった」「理科デイリーステップやった」",
      );
      return;
    }

    // テキストのみ → pending があれば紐づけて処理
    if (!hasImage && text) {
      const pending = pendingReports.get(message.channelId);
      if (pending && Date.now() - pending.timestamp < PENDING_TIMEOUT_MS) {
        pendingReports.delete(message.channelId);
        await processCompletionReport(message.channel, text, pending.imageUrls);
      }
      // pending がなければ無視（通常の会話）
    }
  });

  await client.login(token);
}

// ---- 定期通知スケジューラー ----

function scheduleNotifications(
  client: Client,
  spreadsheetId: string,
  channelId: string | undefined,
): void {
  if (!channelId) {
    console.warn("DISCORD_CHILD_CHANNEL_ID が未設定のため通知をスキップします");
    return;
  }

  const getChannel = async () => {
    const channel = await client.channels.fetch(channelId);
    if (!channel?.isTextBased()) return null;
    return channel as TextChannel;
  };

  const checkAndNotify = async () => {
    const now = new Date();
    const hour = now.getHours();
    const minute = now.getMinutes();
    const timeStr = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;

    // 朝の通知
    let morningHour = 7;
    try {
      const setting = await readSetting("MORNING_NOTIFY_HOUR", spreadsheetId);
      if (setting) morningHour = Number.parseInt(setting, 10);
    } catch {
      // デフォルト
    }

    if (hour === morningHour && minute === 0) {
      try {
        const channel = await getChannel();
        if (!channel) return;

        // 前日マスト未完了タスクを繰り越す
        const carried = await carryOverUnfinishedTasks(spreadsheetId);
        if (carried.length > 0) {
          const names = carried.map((t) => `  🔴 ${t.subject} ${t.partName}`).join("\n");
          await channel.send(`⚠️ 昨日やり残したマストがあるぜ、今日に追加したからな👊\n\n${names}`);
        }

        const homework = await getTodayHomework(spreadsheetId);
        await channel.send(formatMorningMessage(homework));
        console.log(`朝の通知を送信しました (${timeStr})`);
      } catch (err) {
        console.error("朝の通知送信エラー:", err);
      }
    }

    // 夜の催促通知
    let reminderTimes = ["20:00", "21:30"];
    try {
      const setting = await readSetting("REMINDER_TIMES", spreadsheetId);
      if (setting) reminderTimes = setting.split(",").map((s) => s.trim());
    } catch {
      // デフォルト
    }

    if (reminderTimes.includes(timeStr)) {
      try {
        const channel = await getChannel();
        if (!channel) return;
        const homework = await getTodayHomework(spreadsheetId);
        const remainingMust = homework.must.filter((t) => t.status !== "完了");
        if (remainingMust.length === 0) return; // 全完了なら催促不要

        const totalMin = remainingMust.reduce((s, t) => s + t.estimatedMinutes, 0);
        const lines = [
          "YO、まだミッション残ってるぞ🎤 時間あるうちにやっちまえ！",
          "",
          "⏳ 残りミッション",
        ];
        for (const t of remainingMust) {
          lines.push(`  🔴 ${t.subject} ${t.partName} (${t.estimatedMinutes}分)`);
        }
        lines.push("");
        lines.push(`残り約${totalMin}分、まだ間に合う。ラストスパートかけろ👊`);

        await channel.send(lines.join("\n"));
        console.log(`催促通知を送信しました (${timeStr}, 残り${remainingMust.length}件)`);
      } catch (err) {
        console.error("催促通知送信エラー:", err);
      }
    }
  };

  // 1分ごとにチェック
  setInterval(checkAndNotify, 60_000);
  console.log("通知スケジューラーを起動しました（朝通知 + 催促通知）");
}
