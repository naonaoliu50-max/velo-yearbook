/**
 * 把 `npm run build` 产出的单文件页面同步到演示目录 docs/ 与根目录 骑行年报.html。
 * GitHub Pages 设置为 main 分支 /docs 目录即可在线体验。
 */
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const src = path.join(root, 'dist', 'index.html');
if (!fs.existsSync(src)) {
  console.error('未找到 dist/index.html，请先执行 npm run build');
  process.exit(1);
}
fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
fs.copyFileSync(src, path.join(root, 'docs', 'index.html'));
fs.copyFileSync(src, path.join(root, '骑行年报.html'));
fs.writeFileSync(path.join(root, 'docs', '.nojekyll'), '');
console.log('已同步：docs/index.html、骑行年报.html（GitHub Pages 演示已更新）');
