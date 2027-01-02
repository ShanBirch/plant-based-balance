// Run only inside the disposable Netlify checkout after generating offline assets.
const fs=require('node:fs');
if(process.env.NETLIFY!=='true'||process.env.CI!=='true') throw Error('Requires disposable Netlify build');
const read=name=>fs.readFileSync('lib/'+name,'utf8');
const client=['learn-brain-foundations.js','learn-predictive-content.js','balance-lead-course.js','balance-master-course.js','coach-personalised-learn.js','learning-inline.js'];
const review=['weekday-courses.mjs','weekday-review.mjs'];
const curriculum=read('learn-curriculum.js');
const player=curriculum+';\n'+client.map(read).join('\n;\n').replace("await import('./weekday-review.mjs')","window.__weekdayPlayer");
const extra=review.map(read).join('\n').replace(/^import .*$/gm,'').replace(/^export /gm,'');
const coach='window.__weekdayPlayer=(()=>{'+extra+'\nreturn {mount}})();';
for(const code of [player,coach])new (require('node:vm').Script)(code);
// The dashboard still uses public week titles for scheduling.
const rows=require('../lib/learn-curriculum.js').practice.map(row=>[row.title]);
const stripped=curriculum.replace(/const practice=\[[\s\S]*?\]\.map\(\(\[title/, 'const practice='+JSON.stringify(rows)+'.map(([title');
if(stripped===curriculum)throw Error('Cannot separate practice content');
fs.writeFileSync('lib/learn-curriculum.js',stripped);
fs.mkdirSync('.netlify',{recursive:true});
fs.writeFileSync('.netlify/course-assets.mjs','export default '+JSON.stringify({player,coach}));
for(const file of [...client,...review,'learning-lessons.js','learning.js']){
 fs.writeFileSync('lib/'+file,file==='learning-inline.js'?read('course-loader.js'):'/* Private course resource */');
}
