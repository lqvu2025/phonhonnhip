const fs = require('node:fs');
const path = require('node:path');

/** Ghi ra file tạm rồi đổi tên và giữ một bản sao, để mất điện giữa chừng cũng không hỏng save. */
function writeSave(dir, json) {
  JSON.parse(json);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'save.json');
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, json, 'utf8');
  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);
  fs.renameSync(tmp, file);
}

function readSave(dir) {
  for (const name of ['save.json', 'save.json.bak']) {
    try {
      const raw = fs.readFileSync(path.join(dir, name), 'utf8');
      JSON.parse(raw);
      return raw;
    } catch {
      /* thử bản sao */
    }
  }
  return null;
}

module.exports = { writeSave, readSave };
