/**
 * 嘉立创 EDA 专业版 (.eext) 扩展包一键构建与纯 Node 跨平台 PKZIP 打包器
 *
 * 构建流程：
 * 1. 使用 esbuild 将 `src/extension/index.ts` 打包为嘉立创沙盒规范的 IIFE (`globalName: 'edaEsbuildExportName'`) -> `dist/index.js`；
 * 2. 使用 esbuild 将 `src/extension/panel-app.ts`（含完整十大品类图谱与防烧板引擎）打包并内联注入 `panel-template.html` -> `iframe/panel.html`；
 * 3. 使用纯 Node `zlib.deflateRawSync` + 标准 CRC32 组装跨平台 ZIP 归档，输出：
 *    - `release/jlc-cost-pilot-v<version>.eext`（可直接导入嘉立创 EDA 专业版 V4.1+ 扩展管理器）
 *    - `release/panel-preview.html`（独立单文件可视化交互预览面板）
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import * as esbuild from 'esbuild';

/** 计算标准 CRC32 校验和（用于 PKZIP 文件头） */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** 将一组内存文件打包为标准 PKZIP 二进制 Buffer（即 .eext 格式底层容器） */
function createZipArchive(entries: Array<{ zipPath: string; content: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.zipPath.replace(/\\/g, '/'), 'utf8');
    const uncompressed = entry.content;
    const compressed = zlib.deflateRawSync(uncompressed, { level: 9 });
    const crc = crc32(uncompressed);

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4);         // version needed (2.0)
    localHeader.writeUInt16LE(0x0800, 6);     // UTF-8 filename flag
    localHeader.writeUInt16LE(8, 8);          // compression method: deflate (8)
    localHeader.writeUInt16LE(0, 10);         // mod time
    localHeader.writeUInt16LE(0x5989, 12);    // mod date
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    // Central directory file header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x5989, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

export async function packEasyEdaExtension(): Promise<{
  eextPath: string;
  previewHtmlPath: string;
  byteSize: number;
}> {
  const projectRoot = path.resolve(__dirname, '../../..');
  const extSrcDir = path.join(projectRoot, 'src/extension');
  const releaseDir = path.join(projectRoot, 'release');
  fs.mkdirSync(releaseDir, { recursive: true });

  // 1. 编译插件宿主入口脚本 -> dist/index.js (globalName: edaEsbuildExportName)
  const mainBuild = await esbuild.build({
    absWorkingDir: projectRoot,
    entryPoints: [path.join(extSrcDir, 'index.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'edaEsbuildExportName',
    platform: 'browser',
    target: ['es2020'],
    charset: 'utf8',
  });
  const mainJsCode = mainBuild.outputFiles[0].text;

  // 2. 编译侧边栏前端脚本 -> 内联注入 panel.html
  const examples = path.join(projectRoot, 'examples');
  const demoSheets = [1, 2, 3, 4].map(id => {
    const folder = fs.readdirSync(examples).find(folder => folder.startsWith('case' + id + '-'));
    if (!folder) throw new Error('缺少演示原理图 ' + id);
    return fs.readFileSync(path.join(examples, folder, 'schematic.esch2'), 'utf8');
  });
  const panelBuild = await esbuild.build({
    absWorkingDir: projectRoot,
    define: {
      DEMO_SHEETS: JSON.stringify(demoSheets),
      REVIEW_SAMPLES: JSON.stringify(['case2-codex.json', 'review-unsafe.json'].map(file =>
        JSON.parse(fs.readFileSync(path.join(projectRoot, 'docs', file), 'utf8')))),
    },
    external: ['fs', 'path'],
    entryPoints: [path.join(extSrcDir, 'panel-app.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    charset: 'utf8',
  });
  const panelJsCode = panelBuild.outputFiles[0].text;

  const htmlTemplate = fs.readFileSync(
    path.join(extSrcDir, 'ui/panel-template.html'),
    'utf8',
  ).replace(/\r\n/g, '\n');
  // 防止 bundle 字符串中的 `</script>` 提前截断 HTML script 标签
  const safeInlineScript = panelJsCode.replace(/<\/script>/gi, '<\\/script>');
  const finalPanelHtml = htmlTemplate.replace(
    '<!-- __INLINE_PANEL_BUNDLE__ -->',
    () => `<script>\n${safeInlineScript}\n</script>`,
  );

  const extJsonStr = fs.readFileSync(path.join(extSrcDir, 'extension.json'), 'utf8').replace(/\r\n/g, '\n');
  const extManifest = JSON.parse(extJsonStr) as { name: string; version: string };

  const extReadme = `# ${extManifest.name} v${extManifest.version}\n\n嘉立创 EDA 专业版实时元器件平替比价与防烧板助手扩展包。\n导入方法：打开嘉立创 EDA 专业版 -> 顶部菜单【高级 / 设置】 -> 【扩展管理器】 -> 【导入】选择本 .eext 文件。\n`;

  // 3. 组装标准 .eext 归档文件
  const zipBuffer = createZipArchive([
    { zipPath: 'extension.json', content: Buffer.from(extJsonStr, 'utf8') },
    { zipPath: 'README.md', content: Buffer.from(extReadme, 'utf8') },
    { zipPath: 'dist/index.js', content: Buffer.from(mainJsCode, 'utf8') },
    { zipPath: 'iframe/panel.html', content: Buffer.from(finalPanelHtml, 'utf8') },
  ]);

  const eextPath = path.join(
    releaseDir,
    `${extManifest.name}-v${extManifest.version}.eext`,
  );
  const previewHtmlPath = path.join(releaseDir, 'panel-preview.html');

  fs.writeFileSync(eextPath, zipBuffer);
  fs.writeFileSync(previewHtmlPath, finalPanelHtml, 'utf8');

  // 独立启动器只依赖 Node 内置模块。发行包不收录 .env、用户工程或本机配置。
  const launcher = await esbuild.build({
    absWorkingDir: projectRoot,
    entryPoints: [path.join(projectRoot, 'src/cli/panel-server.ts')],
    bundle: true, write: false, platform: 'node', format: 'cjs', target: 'node22', charset: 'utf8',
  });
  const uiFile = (name: string) => fs.readFileSync(path.join(extSrcDir, 'ui', name), 'utf8').replace(/\r?\n/g, '\r\n');
  const serverJs = Buffer.from(launcher.outputFiles[0].text);
  const winCmd = Buffer.from(uiFile('start-ai.cmd'));
  fs.writeFileSync(path.join(releaseDir, 'ai-panel.cjs'), serverJs);
  fs.writeFileSync(path.join(releaseDir, 'start-ai.cmd'), winCmd);
  const kit = createZipArchive([
    { zipPath: '使用说明.txt', content: Buffer.from('\uFEFF' + uiFile('quickstart.txt')) },
    { zipPath: path.basename(eextPath), content: zipBuffer },
    { zipPath: 'panel-preview.html', content: Buffer.from(finalPanelHtml) },
    { zipPath: 'ai-panel.cjs', content: serverJs },
    { zipPath: 'start-ai.cmd', content: winCmd },
    { zipPath: 'LICENSE', content: Buffer.from(fs.readFileSync(path.join(projectRoot, 'LICENSE'), 'utf8').replace(/\r\n/g, '\n')) },
  ]);
  fs.writeFileSync(path.join(releaseDir, 'JLC-CostPilot-v' + extManifest.version + '.zip'), kit);

  console.log(`✅ 嘉立创 EDA 扩展安装包已生成: ${eextPath} (${(zipBuffer.length / 1024).toFixed(1)} KB)`);
  console.log(`✅ 侧边栏独立可视化交互预览页已生成: ${previewHtmlPath}`);

  return {
    eextPath,
    previewHtmlPath,
    byteSize: zipBuffer.length,
  };
}

if (require.main === module) {
  packEasyEdaExtension().catch((err) => {
    console.error('打包 .eext 扩展失败:', err);
    process.exit(1);
  });
}
