const fs = require('fs');
const { promisify } = require('util');
const exec = promisify(require('child_process').exec);

async function getImageInfo(file) {
  try {
    const { stdout } = await exec('identify "' + file + '"');
    console.log(stdout.trim());
  } catch (e) {
    console.log(file + ' - could not identify');
  }
}

const files = fs.readdirSync('public/products').filter(f => f.endsWith('.jpeg'));
for (const f of files) {
  await getImageInfo('public/products/' + f);
}