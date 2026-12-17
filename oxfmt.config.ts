import { definePackageOxfmtConfig } from "@jayyuen66/dsh-plugin-shared/config/oxfmt";

// 默认忽略 Markdown 与 jsonc；coverage/、client.js、host.js 由 .gitignore 跳过，不在这里重复。
export default definePackageOxfmtConfig();
