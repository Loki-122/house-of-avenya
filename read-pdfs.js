const { PDFParse } = require('pdf-parse');
const fs = require('fs');
const path = require('path');

const files = [
  'Pari - Anarkali (1).pdf',
  'Suvarna_Emerald_Green_Sharara_Product_Details.pdf',
  'Royal_Bloom_Short_Kurti_Product_Details.pdf',
  'Vannam_Black_Georgette_Kurti_Product_Details.pdf'
];

async function readAll() {
  for (const file of files) {
    const fullPath = path.join(__dirname, file);
    if (fs.existsSync(fullPath)) {
      const data = await new PDFParse().parse(fs.readFileSync(fullPath));
      console.log('=== ' + file + ' ===');
      console.log(data.text);
      console.log('');
    } else {
      console.log('NOT FOUND: ' + file);
    }
  }
}

readAll().catch(console.error);