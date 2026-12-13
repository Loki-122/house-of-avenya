const fs = require('fs');
const content = fs.readFileSync('contact-sheets/all-photos.html', 'utf8');
const matches = content.match(/src="([^"]+)"/g);
console.log('Total images:', matches ? matches.length : 0);
if (matches) {
  matches.slice(0, 5).forEach(m => console.log(m.replace(/src="|"/g, '')));
  matches.slice(-3).forEach(m => console.log(m.replace(/src="|"/g, '')));
}