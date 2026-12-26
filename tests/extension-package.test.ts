/**
 * 嘉立创 EDA (.eext) 扩展包构建与沙盒契约完整性测试
 */

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { describe, it } from 'node:test';
import { packEasyEdaExtension } from '../src/extension/pack-eext';

describe('嘉立创 EDA .eext 扩展包构建测试', () => {
  it('成功编译并输出标准 PKZIP 格式的 .eext 安装包与自包含侧边栏预览页', async () => {
    const res = await packEasyEdaExtension();
    assert.ok(fs.existsSync(res.eextPath));
    assert.ok(fs.existsSync(res.previewHtmlPath));
    assert.ok(res.byteSize > 5000);

    // 校验 PKZIP 魔数 0x50 0x4B 0x03 0x04 ("PK\x03\x04")
    const buf = fs.readFileSync(res.eextPath);
    assert.equal(buf.readUInt32LE(0), 0x04034b50);

    // 校验二进制目录中包含关键契约路径
    const rawAscii = buf.toString('latin1');
    assert.ok(rawAscii.includes('extension.json'));
    assert.ok(rawAscii.includes('dist/index.js'));
    assert.ok(rawAscii.includes('iframe/panel.html'));

    // 校验内联后的 panel-preview.html 包含十大品类图谱与防烧板交互组件
    const html = fs.readFileSync(res.previewHtmlPath, 'utf8');
    assert.ok(html.includes('SCT2430STER'));
    assert.ok(html.includes('SY8089AAAC'));
    assert.ok(html.includes('placeComponentWithMouse'));
    assert.ok(html.includes('id="review-dialog"'));
    assert.ok(html.includes('bom-v1-f256761dc4497ae7'));
    assert.ok(html.includes('故意构造的错误提案'));
    assert.doesNotMatch(html, /require\(["'](?:node:)?crypto["']\)/);
  });
});
