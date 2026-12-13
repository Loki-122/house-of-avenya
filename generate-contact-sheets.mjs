import fs from 'fs';
import path from 'path';
import sharp from 'sharp';

const SOURCE_DIRS = [
  { name: 'shoot1', path: 'C:/Users/lokes/OneDrive/Desktop/photoshoot_extracted/photoshoot' },
  { name: 'shoot2', path: 'C:/Users/lokes/OneDrive/Desktop/photoshoot2_extracted/photoshoot 2' },
  { name: 'shoot3', path: 'C:/Users/lokes/OneDrive/Desktop/photoshoot3_extracted/Photoshoot 3' },
];

const THUMB_DIR = 'C:/Users/lokes/OneDrive/Desktop/HOUSE-OF-AVENYA/contact-sheets/thumbs';
const CONTACT_SHEETS_DIR = 'C:/Users/lokes/OneDrive/Desktop/HOUSE-OF-AVENYA/contact-sheets';
const THUMB_WIDTH = 400;
const THUMB_HEIGHT = 600;

async function generateThumbnails() {
  for (const shoot of SOURCE_DIRS) {
    const files = fs.readdirSync(shoot.path).filter(f => f.toLowerCase().endsWith('.jpg'));
    console.log(`${shoot.name}: ${files.length} files`);

    for (const file of files) {
      const inputPath = path.join(shoot.path, file);
      const outputPath = path.join(THUMB_DIR, `${shoot.name}_${file.replace('.jpg', '.webp')}`);

      try {
        await sharp(inputPath)
          .resize(THUMB_WIDTH, THUMB_HEIGHT, { fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 70 })
          .toFile(outputPath);
      } catch (err) {
        console.error(`Failed to process ${file}:`, err.message);
      }
    }
  }
  console.log('Thumbnails generated.');
}

async function generateContactSheets() {
  const allFiles = [];
  
  for (const shoot of SOURCE_DIRS) {
    const files = fs.readdirSync(shoot.path).filter(f => f.toLowerCase().endsWith('.jpg'));
    for (const file of files) {
      allFiles.push({
        shoot: shoot.name,
        originalName: file,
        thumbName: `${shoot.name}_${file.replace('.jpg', '.webp')}`,
        originalPath: path.join(shoot.path, file),
      });
    }
  }

  // Sort by shoot then filename
  allFiles.sort((a, b) => {
    if (a.shoot !== b.shoot) return a.shoot.localeCompare(b.shoot);
    return a.originalName.localeCompare(b.originalName);
  });

  const BATCH_SIZE = 30;
  const batches = [];
  for (let i = 0; i < allFiles.length; i += BATCH_SIZE) {
    batches.push(allFiles.slice(i, i + BATCH_SIZE));
  }

  for (let batchIdx = 0; batchIdx < batches.length; batchIdx++) {
    const batch = batches[batchIdx];
    const html = generateBatchHTML(batch, batchIdx + 1, batches.length);
    const htmlPath = path.join(CONTACT_SHEETS_DIR, `contact-sheet-${String(batchIdx + 1).padStart(2, '0')}.html`);
    fs.writeFileSync(htmlPath, html);
    console.log(`Generated ${htmlPath} (${batch.length} images)`);
  }

  // Also generate a master index
  const masterHTML = generateMasterHTML(allFiles, batches);
  fs.writeFileSync(path.join(CONTACT_SHEETS_DIR, 'index.html'), masterHTML);
  console.log('Generated master index.html');
}

function generateBatchHTML(batch, batchNum, totalBatches) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Contact Sheet - Batch ${batchNum} of ${totalBatches}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f5f0e8; padding: 20px; }
    .header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px; padding-bottom: 10px; border-bottom: 2px solid #c9a86b; }
    h1 { font-size: 1.5rem; color: #2d1b15; }
    .nav { display: flex; gap: 10px; }
    .nav a { padding: 8px 16px; background: #2d1b15; color: #f5efe3; text-decoration: none; border-radius: 4px; font-size: 0.875rem; }
    .nav a:hover { background: #c45d3b; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 20px; }
    .card { background: white; border-radius: 8px; overflow: hidden; box-shadow: 0 2px 8px rgba(0,0,0,0.1); transition: transform 0.2s, box-shadow 0.2s; }
    .card:hover { transform: translateY(-4px); box-shadow: 0 8px 24px rgba(0,0,0,0.15); }
    .thumb { width: 100%; height: 420px; object-fit: cover; display: block; }
    .info { padding: 12px; }
    .filename { font-family: monospace; font-size: 0.8rem; color: #6b5b4f; margin-bottom: 4px; }
    .shoot { font-size: 0.7rem; text-transform: uppercase; color: #c9a86b; font-weight: 600; }
    .group-input { width: 100%; padding: 6px; margin-top: 8px; border: 1px solid #d8c3a5; border-radius: 4px; font-size: 0.8rem; background: #faf8f5; }
    .group-input:focus { outline: none; border-color: #c9a86b; }
    .checkbox { margin-top: 8px; display: flex; align-items: center; gap: 6px; font-size: 0.75rem; color: #6b5b4f; }
  </style>
</head>
<body>
  <div class="header">
    <h1>Contact Sheet - Batch ${batchNum} of ${totalBatches}</h1>
    <div class="nav">
      <a href="index.html">Master Index</a>
      ${batchNum > 1 ? `<a href="contact-sheet-${String(batchNum - 1).padStart(2, '0')}.html">← Prev</a>` : ''}
      ${batchNum < totalBatches ? `<a href="contact-sheet-${String(batchNum + 1).padStart(2, '0')}.html">Next →</a>` : ''}
    </div>
  </div>
  <div class="grid">
    ${batch.map(item => `
    <div class="card" data-filename="${item.originalName}">
      <img class="thumb" src="thumbs/${item.thumbName}" alt="${item.originalName}" loading="lazy">
      <div class="info">
        <div class="filename">${item.originalName}</div>
        <div class="shoot">${item.shoot.toUpperCase()}</div>
        <input type="text" class="group-input" placeholder="Group ID (e.g., PRODUCT-01)" data-filename="${item.originalName}">
        <label class="checkbox">
          <input type="checkbox" data-filename="${item.originalName}"> Flag uncertain
        </label>
      </div>
    </div>
    `).join('')}
  </div>
  <script>
    // Save group assignments to localStorage
    const inputs = document.querySelectorAll('.group-input');
    const checkboxes = document.querySelectorAll('.checkbox input');
    
    const STORAGE_KEY = 'contact-sheet-groups';
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    
    inputs.forEach(input => {
      const filename = input.dataset.filename;
      if (saved[filename]) input.value = saved[filename];
      input.addEventListener('change', () => {
        saved[filename] = input.value;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
      });
    });
    
    checkboxes.forEach(cb => {
      const filename = cb.dataset.filename;
      if (saved[filename + '_flag']) cb.checked = true;
      cb.addEventListener('change', () => {
        saved[filename + '_flag'] = cb.checked;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
      });
    });
    
    // Export button
    const exportBtn = document.createElement('button');
    exportBtn.textContent = 'Export Groups as JSON';
    exportBtn.style.cssText = 'position:fixed;bottom:20px;right:20px;padding:12px 20px;background:#c9a86b;color:#2d1b15;border:none;border-radius:4px;font-weight:600;cursor:pointer;z-index:1000;box-shadow:0 4px 12px rgba(0,0,0,0.2);';
    exportBtn.onclick = () => {
      const data = {};
      inputs.forEach(input => {
        if (input.value.trim()) data[input.dataset.filename] = { group: input.value.trim(), flagged: saved[input.dataset.filename + '_flag'] || false };
      });
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'group-assignments-batch-${batchNum}.json';
      a.click();
    };
    document.body.appendChild(exportBtn);
  </script>
</body>
</html>`;
}

function generateMasterHTML(allFiles, batches) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Contact Sheets - Master Index</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f5f0e8; padding: 20px; max-width: 1200px; margin: 0 auto; }
    h1 { color: #2d1b15; margin-bottom: 8px; }
    .subtitle { color: #6b5b4f; margin-bottom: 24px; }
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 16px; margin-bottom: 24px; }
    .stat { background: white; padding: 16px; border-radius: 8px; box-shadow: 0 2px 8px rgba(0,0,0,0.05); }
    .stat-label { font-size: 0.75rem; text-transform: uppercase; color: #c9a86b; font-weight: 600; }
    .stat-value { font-size: 1.5rem; color: #2d1b15; font-weight: 300; }
    .batch-links { display: flex; flex-wrap: wrap; gap: 12px; margin-bottom: 32px; }
    .batch-link { padding: 12px 24px; background: #2d1b15; color: #f5efe3; text-decoration: none; border-radius: 6px; font-weight: 500; transition: background 0.2s; }
    .batch-link:hover { background: #c45d3b; }
    .batch-link.current { background: #c9a86b; color: #2d1b15; }
    table { width: 100%; border-collapse: collapse; background: white; border-radius: 8px; overflow: hidden; box-shadow: 0 2px 8px rgba(0,0,0,0.05); }
    th, td { padding: 12px; text-align: left; border-bottom: 1px solid #efe6dc; }
    th { background: #2d1b15; color: #f5efe3; font-weight: 500; font-size: 0.8rem; text-transform: uppercase; }
    td { font-size: 0.875rem; color: #2d1b15; }
    tr:last-child td { border-bottom: none; }
    .filename { font-family: monospace; }
    .shoot-badge { display: inline-block; padding: 2px 8px; border-radius: 12px; font-size: 0.7rem; font-weight: 600; text-transform: uppercase; }
    .shoot1 { background: #e8dcc8; color: #8b6f47; }
    .shoot2 { background: #d8c3a5; color: #6b5b4f; }
    .shoot3 { background: #c9a86b; color: #2d1b15; }
  </style>
</head>
<body>
  <h1>House of Avenya — Photoshoot Contact Sheets</h1>
  <p class="subtitle">Master index of all ${allFiles.length} photographs across 3 shoots</p>
  
  <div class="stats">
    <div class="stat">
      <div class="stat-label">Total Images</div>
      <div class="stat-value">${allFiles.length}</div>
    </div>
    <div class="stat">
      <div class="stat-label">Shoot 1 (photoshoot.zip)</div>
      <div class="stat-value">${allFiles.filter(f => f.shoot === 'shoot1').length}</div>
    </div>
    <div class="stat">
      <div class="stat-label">Shoot 2 (photoshoot 2.zip)</div>
      <div class="stat-value">${allFiles.filter(f => f.shoot === 'shoot2').length}</div>
    </div>
    <div class="stat">
      <div class="stat-label">Shoot 3 (Photoshoot 3.zip)</div>
      <div class="stat-value">${allFiles.filter(f => f.shoot === 'shoot3').length}</div>
    </div>
    <div class="stat">
      <div class="stat-label">Contact Sheet Batches</div>
      <div class="stat-value">${batches.length}</div>
    </div>
    <div class="stat">
      <div class="stat-label">Images per Batch</div>
      <div class="stat-value">~30</div>
    </div>
  </div>

  <div class="batch-links">
    ${batches.map((_, i) => `<a class="batch-link" href="contact-sheet-${String(i + 1).padStart(2, '0')}.html">Batch ${i + 1}</a>`).join('')}
  </div>

  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>Filename</th>
        <th>Shoot</th>
        <th>Batch</th>
      </tr>
    </thead>
    <tbody>
      ${allFiles.map((item, idx) => {
        const batchNum = Math.floor(idx / 30) + 1;
        return `<tr>
          <td>${idx + 1}</td>
          <td class="filename">${item.originalName}</td>
          <td><span class="shoot-badge ${item.shoot}">${item.shoot.toUpperCase()}</span></td>
          <td>Batch ${batchNum}</td>
        </tr>`;
      }).join('')}
    </tbody>
  </table>
</body>
</html>`;
}

await generateThumbnails();
await generateContactSheets();
console.log('Done!');