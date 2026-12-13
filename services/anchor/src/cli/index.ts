import { defineCommand, runCommand, runMain, type ArgsDef, type ParsedArgs } from "citty";

import { config, doctor, selfHost, start, uninstall, update, version } from "./system";

const json = { type: "boolean", description: "Print JSON" } as const;

function command<const T extends ArgsDef>(
  name: string,
  description: string,
  args: T,
  run: (args: ParsedArgs<T>) => unknown
) {
  return defineCommand({
    meta: { name, description },
    args,
    run({ args: parsed }) {
      // Citty accepts unknown flags and extra arguments by default.
      const unknown = Object.keys(parsed).find((key) => key !== "_" && !Object.hasOwn(args, key));
      if (unknown) throw new Error(`Unknown option --${unknown}.`);
      if (parsed._.length) throw new Error(`Unexpected argument "${parsed._[0]}".`);
      return run(parsed);
    },
  });
}

const main = defineCommand({
  meta: { name: "zane", description: "Run Zane on this Mac" },
  subCommands: {
    start: command("start", "Start Anchor", {}, () => start("index.ts")),
    login: command("login", "Refresh credentials, then restart Anchor to use them", {}, () => start("auth/device.ts")),
    doctor: command("doctor", "Check prerequisites and configuration", { json }, (args) => doctor(!!args.json)),
    config: command("config", "Open .env in your editor", {}, config),
    update: command("update", "Replace local changes and update Zane", {}, update),
    "self-host": command("self-host", "Run the self-host setup wizard", {}, selfHost),
    uninstall: command("uninstall", "Remove Zane from your system", {}, uninstall),
    version: command("version", "Print version", { json }, async (args) => {
      const tag = await version();
      console.log(args.json ? JSON.stringify({ version: tag }) : `zane ${tag}`);
    }),
  },
});

const rawArgs = process.argv.slice(2);
// `zane help doctor` reads as `zane doctor --help`.
if (rawArgs[0] === "help") rawArgs.shift();
if (rawArgs.length === 0 || process.argv[2] === "help") rawArgs.push("--help");
if (rawArgs[0] === "--version" || rawArgs[0] === "-v") rawArgs[0] = "version";

try {
  if (rawArgs.includes("--help") || rawArgs.includes("-h")) await runMain(main, { rawArgs });
  else if (rawArgs[0].startsWith("-")) throw new Error("Place options after the command. Run 'zane help' for usage.");
  else await runCommand(main, { rawArgs });
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
