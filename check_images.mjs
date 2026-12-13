import fs from 'fs';
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

async function getImageInfo(file) {
  try {
    const { stdout } = await execAsync('identify "' + file + '"');
    console.log(stdout.trim());
  } catch (e) {
    console.log(file + ' - could not identify');
  }
}

const files = fs.readdirSync('public/products').filter(f => f.endsWith('.jpeg'));
for (const f of files) {
  await getImageInfo('public/products/' + f);
}