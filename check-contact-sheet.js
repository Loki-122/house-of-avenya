const fs = require('fs');
const content = fs.readFileSync('contact-sheets/all-photos.html', 'utf8');
const match = content.match(/src="([^"]+)"/);
console.log(match ? match[1] : 'no match');