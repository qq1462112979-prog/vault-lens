import esbuild from "esbuild";
import process from "process";
import builtins from "builtin-modules";
import fs from "fs";
import path from "path";

const prod = process.argv[2] === "production";

// 读取环境变量或本地 .env.local（已加入 .gitignore）中的同步目标目录，未配置则仅输出到当前工程目录
function resolveSyncTargetDir() {
  if (process.env.OBSIDIAN_PLUGIN_DIR !== undefined) {
    return process.env.OBSIDIAN_PLUGIN_DIR.trim();
  }
  const envLocalPath = path.resolve(process.cwd(), ".env.local");
  if (fs.existsSync(envLocalPath)) {
    const content = fs.readFileSync(envLocalPath, "utf8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eqIdx = line.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      if (key === "OBSIDIAN_PLUGIN_DIR") {
        return line
          .slice(eqIdx + 1)
          .trim()
          .replace(/^["']|["']$/g, "");
      }
    }
  }
  return "";
}

const SYNC_TARGET_DIR = resolveSyncTargetDir();

function syncBundleToVault() {
  if (!SYNC_TARGET_DIR) return;

  const pluginsRoot = path.dirname(SYNC_TARGET_DIR);
  if (!fs.existsSync(pluginsRoot)) {
    console.log(`[vault-lens] 目标插件目录父路径不存在，跳过自动同步: ${pluginsRoot}`);
    return;
  }

  try {
    fs.mkdirSync(SYNC_TARGET_DIR, { recursive: true });
    const filesToCopy = ["main.js", "manifest.json", "styles.css"];
    for (const file of filesToCopy) {
      const src = path.resolve(process.cwd(), file);
      if (fs.existsSync(src)) {
        fs.copyFileSync(src, path.join(SYNC_TARGET_DIR, file));
      }
    }
    console.log(`[vault-lens] 已同步构建产物到: ${SYNC_TARGET_DIR}`);
  } catch (err) {
    console.error(`[vault-lens] 同步产物失败:`, err);
  }
}

const syncPlugin = {
  name: "sync-to-obsidian-vault",
  setup(build) {
    build.onEnd((result) => {
      if (result.errors.length === 0) {
        syncBundleToVault();
      }
    });
  },
};

const context = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: [
    "obsidian",
    "electron",
    "@codemirror/autocomplete",
    "@codemirror/collab",
    "@codemirror/commands",
    "@codemirror/language",
    "@codemirror/lint",
    "@codemirror/search",
    "@codemirror/state",
    "@codemirror/view",
    "@lezer/common",
    "@lezer/highlight",
    "@lezer/lr",
    ...builtins,
  ],
  format: "cjs",
  target: "es2020",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  minify: prod,
  outfile: "main.js",
  plugins: [syncPlugin],
});

if (prod) {
  await context.rebuild();
  process.exit(0);
} else {
  await context.watch();
}

