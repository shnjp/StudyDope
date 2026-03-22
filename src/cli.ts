#!/usr/bin/env node
import { Command } from "commander";
import { botCommand } from "./commands/bot.js";
import { debugCommand } from "./commands/debug.js";
import { driveCommand } from "./commands/drive.js";
import { homeworkCommand } from "./commands/homework.js";
import { scheduleCommand } from "./commands/schedule.js";
import { spreadsheetCommand } from "./commands/spreadsheet.js";
import { tocCommand } from "./commands/toc.js";

const program = new Command();

program.name("studydope").description("StudyDope CLI").version("0.1.0");

program.addCommand(spreadsheetCommand);
program.addCommand(driveCommand);
program.addCommand(botCommand);
program.addCommand(debugCommand);
program.addCommand(scheduleCommand);
program.addCommand(tocCommand);
program.addCommand(homeworkCommand);

program.parse();
