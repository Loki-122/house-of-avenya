import fs from 'fs';
import path from 'path';

const SOURCE_DIRS = [
  { name: 'shoot1', path: 'C:/Users/lokes/OneDrive/Desktop/HOUSE-OF-AVENYA/public/images/client-shoot/shoot1', urlPrefix: 'http://localhost:3333/public/images/client-shoot/shoot1' },
  { name: 'shoot2', path: 'C:/Users/lokes/OneDrive/Desktop/HOUSE-OF-AVENYA/public/images/client-shoot/shoot2', urlPrefix: 'http://localhost:3333/public/images/client-shoot/shoot2' },
  { name: 'shoot3', path: 'C:/Users/lokes/OneDrive/Desktop/HOUSE-OF-AVENYA/public/images/client-shoot/shoot3', urlPrefix: 'http://localhost:3333/public/images/client-shoot/shoot3' },
];

const OUTPUT_DIR = 'C:/Users/lokes/OneDrive/Desktop/HOUSE-OF-AVENYA/contact-sheets';

const allFiles = [];
for (const shoot of SOURCE_DIRS) {
  const files = fs.readdirSync(shoot.path).filter(f => f.toLowerCase().endsWith('-full.webp'));
  for (const file of files) {
    const baseName = file.replace('-full.webp', '.jpg');
    allFiles.push({
      shoot: shoot.name,
      shootLabel: shoot.name.toUpperCase(),
      filename: baseName,
      url: `${shoot.urlPrefix}/${encodeURIComponent(file)}`,
    });
  }
}

allFiles.sort((a, b) => {
  if (a.shoot !== b.shoot) return a.shoot.localeCompare(b.shoot);
  return a.filename.localeCompare(b.filename);
});

const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>All 107 Photos - Visual Inspection</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #1a1a1a; color: #f5efe3; padding: 20px; }
    .header { position: sticky; top: 0; background: #1a1a1a; padding: 16px 0; margin-bottom: 20px; border-bottom: 2px solid #c9a86b; z-index: 100; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 16px; }
    h1 { font-size: 1.5rem; color: #f5efe3; }
    .stats { display: flex; gap: 24px; font-size: 0.875rem; color: #c9a86b; }
    .controls { display: flex; gap: 12px; flex-wrap: wrap; }
    button { padding: 10px 20px; background: #c9a86b; color: #2d1b15; border: none; border-radius: 4px; font-weight: 600; cursor: pointer; font-size: 0.875rem; }
    button:hover { background: #e0c48a; }
    button.secondary { background: #3d3d3d; color: #f5efe3; }
    button.secondary:hover { background: #555; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 16px; }
    .card { background: #2d1b15; border-radius: 8px; overflow: hidden; border: 1px solid #3d3d3d; transition: transform 0.2s, box-shadow 0.2s, border-color 0.2s; }
    .card:hover { transform: translateY(-4px); box-shadow: 0 8px 24px rgba(0,0,0,0.4); border-color: #c9a86b; }
    .card.flagged { border-color: #c45d3b; box-shadow: 0 0 0 2px #c45d3b; }
    .card.assigned { border-color: #2f5d50; }
    .thumb { width: 100%; height: 450px; object-fit: cover; display: block; background: #1a1a1a; }
    .info { padding: 12px; display: flex; flex-direction: column; gap: 8px; }
    .filename { font-family: monospace; font-size: 0.8rem; color: #c9a86b; }
    .shoot { font-size: 0.7rem; text-transform: uppercase; color: #8b6f47; }
    .group-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .group-input { flex: 1; min-width: 120px; padding: 6px 10px; background: #1a1a1a; border: 1px solid #3d3d3d; border-radius: 4px; color: #f5efe3; font-size: 0.8rem; font-family: monospace; }
    .group-input:focus { outline: none; border-color: #c9a86b; }
    .group-input.assigned { border-color: #2f5d50; background: #1a2a25; }
    .flag-checkbox { display: flex; align-items: center; gap: 6px; font-size: 0.75rem; color: #8b6f47; cursor: pointer; }
    .flag-checkbox input { accent-color: #c45d3b; }
    .shoot-badge { display: inline-block; padding: 2px 8px; border-radius: 12px; font-size: 0.65rem; font-weight: 600; text-transform: uppercase; margin-left: auto; }
    .shoot1 { background: #c9a86b; color: #2d1b15; }
    .shoot2 { background: #d8c3a5; color: #2d1b15; }
    .shoot3 { background: #8b6f47; color: #f5efe3; }
    .legend { display: flex; gap: 16px; font-size: 0.75rem; color: #8b6f47; flex-wrap: wrap; }
    .legend-item { display: flex; align-items: center; gap: 6px; }
    .legend-color { width: 12px; height: 12px; border-radius: 2px; }
    @media (max-width: 900px) {
      .grid { grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); }
      .thumb { height: 375px; }
    }
  </style>
</head>
<body>
  <div class="header">
    <h1>House of Avenya — All ${allFiles.length} Photoshoot Images</h1>
    <div class="stats">
      <span>Shoot 1: ${allFiles.filter(f => f.shoot === 'shoot1').length}</span>
      <span>Shoot 2: ${allFiles.filter(f => f.shoot === 'shoot2').length}</span>
      <span>Shoot 3: ${allFiles.filter(f => f.shoot === 'shoot3').length}</span>
    </div>
    <div class="controls">
      <button onclick="exportGroups()">Export Groups JSON</button>
      <button onclick="exportCSV()">Export CSV</button>
      <button class="secondary" onclick="clearAll()">Clear All</button>
    </div>
    <div class="legend">
      <span class="legend-item"><span class="legend-color" style="background:#2f5d50"></span> Assigned</span>
      <span class="legend-item"><span class="legend-color" style="background:#c45d3b"></span> Flagged Uncertain</span>
      <span class="legend-item"><span class="legend-color" style="background:#c9a86b"></span> Shoot 1</span>
      <span class="legend-item"><span class="legend-color" style="background:#d8c3a5"></span> Shoot 2</span>
      <span class="legend-item"><span class="legend-color" style="background:#8b6f47"></span> Shoot 3</span>
    </div>
  </div>
  <div class="grid" id="grid">
    ${allFiles.map((item, idx) => `
    <div class="card" data-idx="${idx}" data-filename="${item.filename}">
      <img class="thumb" src="${item.url}" alt="${item.filename}" loading="lazy">
      <div class="info">
        <div class="filename">${item.filename}</div>
        <div style="display:flex;align-items:center;gap:8px;">
          <span class="shoot">${item.shootLabel}</span>
          <span class="shoot-badge ${item.shoot}">${item.shootLabel}</span>
        </div>
        <div class="group-row">
          <input type="text" class="group-input" placeholder="PRODUCT-XX" data-filename="${item.filename}" aria-label="Group ID">
          <label class="flag-checkbox"><input type="checkbox" data-filename="${item.filename}"> Flag</label>
        </div>
      </div>
    </div>
    `).join('')}
  </div>
  <script>
    const STORAGE_KEY = 'avenya-photo-groups';
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    const cards = document.querySelectorAll('.card');
    const inputs = document.querySelectorAll('.group-input');
    const checkboxes = document.querySelectorAll('.flag-checkbox input');
    
    // Restore saved
    inputs.forEach(input => {
      const fn = input.dataset.filename;
      if (saved[fn]?.group) {
        input.value = saved[fn].group;
        input.classList.add('assigned');
        input.closest('.card').classList.add('assigned');
      }
      if (saved[fn]?.flagged) {
        input.closest('.card').classList.add('flagged');
      }
    });
    checkboxes.forEach(cb => {
      const fn = cb.dataset.filename;
      if (saved[fn]?.flagged) cb.checked = true;
    });
    
    // Save on change
    inputs.forEach(input => {
      input.addEventListener('change', () => {
        const fn = input.dataset.filename;
        if (!saved[fn]) saved[fn] = {};
        saved[fn].group = input.value.trim().toUpperCase();
        localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
        updateCardState(input);
      });
    });
    checkboxes.forEach(cb => {
      cb.addEventListener('change', () => {
        const fn = cb.dataset.filename;
        if (!saved[fn]) saved[fn] = {};
        saved[fn].flagged = cb.checked;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
        cb.closest('.card').classList.toggle('flagged', cb.checked);
      });
    });
    
    function updateCardState(input) {
      const card = input.closest('.card');
      if (input.value.trim()) {
        card.classList.add('assigned');
        input.classList.add('assigned');
      } else {
        card.classList.remove('assigned');
        input.classList.remove('assigned');
      }
    }
    
    function exportGroups() {
      const data = {};
      inputs.forEach(input => {
        const fn = input.dataset.filename;
        if (input.value.trim() || saved[fn]?.flagged) {
          data[fn] = { group: input.value.trim().toUpperCase(), flagged: saved[fn]?.flagged || false };
        }
      });
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'photo-groups.json';
      a.click();
    }
    
    function exportCSV() {
      let csv = 'Filename,Shoot,Group,Flagged\\n';
      inputs.forEach(input => {
        const fn = input.dataset.filename;
        const item = allFiles.find(f => f.filename === fn);
        const group = input.value.trim().toUpperCase();
        const flagged = saved[fn]?.flagged || false;
        if (group || flagged) {
          csv += \`"\${fn}","\${item?.shootLabel || ''}","\${group}","\${flagged}"\\n\`;
        }
      });
      const blob = new Blob([csv], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'photo-groups.csv';
      a.click();
    }
    
    function clearAll() {
      if (confirm('Clear all group assignments and flags?')) {
        localStorage.removeItem(STORAGE_KEY);
        location.reload();
      }
    }
    
    // Make allFiles available globally
    window.allFiles = ${JSON.stringify(allFiles)};
  </script>
</body>
</html>`;

fs.writeFileSync(path.join(OUTPUT_DIR, 'all-photos.html'), html);
console.log('Generated all-photos.html with', allFiles.length, 'images');