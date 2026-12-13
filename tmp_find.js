const fs = require('fs');
const path = require('path');
function walk(d){let r=[];fs.readdirSync(d).forEach(f=>{let p=path.join(d,f);let s=fs.statSync(p);if(s.isDirectory() && !p.includes('node_modules'))r=r.concat(walk(p));else if(!p.includes('node_modules') && /\.(tsx|ts|jsx|js)$/.test(f))r.push(p);});return r;}
walk('src').forEach(f=>{
  try{
    const c=fs.readFileSync(f,'utf8');
    const re=/<path[^>]+d=\"([^\"]+)\"/g;let m;
    while((m=re.exec(c))!==null){
      const d=m[1];
      if(d.includes('7-3') || d.includes('7-10') || d.includes('10-7')){
        console.log(f+':',d);
      }
    }
  }catch(e){}
});
