/**
 * 清空所有业务数据，回到「刚安装」状态：
 * 没有员工 / KPI / 规则 / 审核人 / 建议单，只有默认设置。
 * 用法： node server/reset.js [--yes]
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from './db.js';

const confirm = process.argv.includes('--yes') || process.argv.includes('-y');

async function main() {
  if (!confirm) {
    console.log('');
    console.log('  这会删除 data/db.json 里的全部业务数据：');
    console.log('  员工、KPI、规则、规则版本、审核人、建议单、审计日志。');
    console.log('');
    console.log('  确认执行请加参数：node server/reset.js --yes');
    console.log('');
    process.exit(0);
  }

  const dbFile = path.join(DATA_DIR, 'db.json');
  await fs.rm(dbFile, { force: true });
  const uploads = path.join(DATA_DIR, 'uploads');
  await fs.rm(uploads, { recursive: true, force: true });

  console.log('✔ 已清空 data/db.json 与 data/uploads');
  console.log('  下次启动会自动创建空数据库，并进入首次引导。');
}

main().catch((err) => {
  console.error('重置失败:', err);
  process.exit(1);
});
