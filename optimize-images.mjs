import fs from 'fs';
import path from 'path';
import sharp from 'sharp';

const SOURCE_DIRS = [
  { name: 'shoot1', path: 'C:/Users/lokes/OneDrive/Desktop/photoshoot_extracted/photoshoot' },
  { name: 'shoot2', path: 'C:/Users/lokes/OneDrive/Desktop/photoshoot2_extracted/photoshoot 2' },
  { name: 'shoot3', path: 'C:/Users/lokes/OneDrive/Desktop/photoshoot3_extracted/Photoshoot 3' },
];

const OUTPUT_BASE = 'C:/Users/lokes/OneDrive/Desktop/HOUSE-OF-AVENYA/public/images/client-shoot';

const SIZES = [
  { width: 1600, suffix: 'full', quality: 82 },
  { width: 600, suffix: 'card', quality: 82 },
  { width: 300, suffix: 'thumb', quality: 82 },
];

async function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

async function processImages() {
  let totalProcessed = 0;
  const inventory = [];

  for (const shoot of SOURCE_DIRS) {
    const files = fs.readdirSync(shoot.path).filter(f => f.toLowerCase().endsWith('.jpg'));
    console.log(`${shoot.name}: ${files.length} files`);

    for (const file of files) {
      const inputPath = path.join(shoot.path, file);
      const baseName = path.parse(file).name;

      const shootOutputDir = path.join(OUTPUT_BASE, shoot.name);
      await ensureDir(shootOutputDir);

      try {
        const metadata = await sharp(inputPath).metadata();
        const variants = {};

        for (const size of SIZES) {
          const outputFileName = `${baseName}-${size.suffix}.webp`;
          const outputPath = path.join(shootOutputDir, outputFileName);

          await sharp(inputPath)
            .resize(size.width, null, { 
              fit: 'inside', 
              withoutEnlargement: true 
            })
            .webp({ quality: size.quality, effort: 6 })
            .toFile(outputPath);

          const outStats = fs.statSync(outputPath);
          variants[size.suffix] = {
            filename: outputFileName,
            width: size.width,
            url: `/images/client-shoot/${shoot.name}/${outputFileName}`,
            sizeKB: Math.round(outStats.size / 1024),
          };
        }

        inventory.push({
          original: file,
          shoot: shoot.name,
          originalWidth: metadata.width,
          originalHeight: metadata.height,
          originalSizeKB: Math.round(metadata.size / 1024),
          variants,
        });

        totalProcessed++;
        if (totalProcessed % 10 === 0) {
          console.log(`Processed ${totalProcessed} images...`);
        }
      } catch (err) {
        console.error(`Failed to process ${file}:`, err.message);
      }
    }
  }

  // Write inventory JSON
  const inventoryPath = path.join(OUTPUT_BASE, 'inventory.json');
  fs.writeFileSync(inventoryPath, JSON.stringify(inventory, null, 2));

  // Write inventory CSV
  const csvHeader = 'Original Filename,Shoot,Original Width,Original Height,Original Size (KB),Full Width,Full Size (KB),Card Width,Card Size (KB),Thumb Width,Thumb Size (KB)\n';
  const csvRows = inventory.map(item => {
    return `${item.original},${item.shoot},${item.originalWidth},${item.originalHeight},${item.originalSizeKB},${item.variants.full.width},${item.variants.full.sizeKB},${item.variants.card.width},${item.variants.card.sizeKB},${item.variants.thumb.width},${item.variants.thumb.sizeKB}`;
  }).join('\n');
  fs.writeFileSync(path.join(OUTPUT_BASE, 'inventory.csv'), csvHeader + csvRows);

  console.log(`\n✓ Done! Processed ${totalProcessed} images.`);
  console.log(`Inventory written to ${inventoryPath}`);
  console.log(`Total output size: ${Math.round(fs.readdirSync(OUTPUT_BASE).reduce((sum, f) => sum + fs.statSync(path.join(OUTPUT_BASE, f)).size, 0) / 1024 / 1024 * 100) / 100} MB`);
}

processImages().catch(console.error);