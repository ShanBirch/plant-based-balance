const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const read=f=>fs.readFileSync(require('node:path').join(__dirname,'../',f),'utf8');
function runtime(){const window={BalanceLessonReflections:{has:()=>false}};for(const name of ['balance-curriculum','balance-course-layout','balance-master-actions','balance-master-course','balance-lead-course'])vm.runInNewContext(read('lib/'+name+'.js'),{window});return window;}
test('Master credit needs every assigned quiz and no action, project or reflection receipts',()=>{
const w=runtime();let ids=[];w.getCourseLessonCompletions=()=>ids;
assert.equal(w.BalanceMaster.stageDone(0,{}),false);
ids=w.BalanceCurriculum.forCourse('master',1).map(x=>x.id);assert.equal(w.BalanceMaster.stageDone(0,{}),true);
ids.pop();assert.equal(w.BalanceMaster.stageDone(0,{}),false);
ids=w.BalanceCurriculum.forCourse('master').map(x=>x.id);assert.equal(w.BalanceMaster.progress().isComplete,true);
assert.doesNotMatch(w.BalanceCourseLayout.lessonRows('master',1),/Reflect/);
});
test('Lead retains its weekly quiz without needing a reflection, including weeks without imported lessons',()=>{
const w=runtime();w.getCourseLessonCompletions=()=>w.BalanceCurriculum.forCourse('lead').map(x=>x.id);
for(let i=0;i<6;i++){const d={weeks:{[i]:{complete:true,answer:w.BalanceLead.weeks[i].answer}}};assert.equal(w.BalanceLead.done(i,d),true);d.weeks[i].answer=-1;assert.equal(w.BalanceLead.done(i,d),false);assert.equal(w.BalanceLead.done(i,{}),false);}
});
test('Master weekly view contains quiz links without practical forms or submission calls',async()=>{
const w=runtime();w.currentUser={id:'member'};w.supabaseClient={};w.BalanceCourseWeeks={read:async()=> '2026-01-01',available:()=>10};w.scrollTo=()=>{};
const host={innerHTML:'',querySelectorAll:()=>[]};const document={getElementById:id=>id==='learning-content'?host:null};
vm.runInNewContext(read('lib/balance-master-course.js'),{window:w,document});
await w.BalanceMaster.open({unlocked:true,week:1});assert.match(host.innerHTML,/openPathLesson/);assert.doesNotMatch(host.innerHTML,/master-form|Your weekly practice|required actions|textarea|type="submit"/);
});
test('Become progress uses quizzes and preserves sequential week access without journey actions',()=>{
const w=runtime();let completed=[];w.getCourseLessonCompletions=()=>completed;
const s=read('lib/learning-inline.js');const a=s.indexOf('    function getIdentityCourseProgress()'),b=s.indexOf('    function getCoursePath(',a);
const ctx={window:w,BALANCE_IDENTITY:{weeks:Array.from({length:6},(_,i)=>({number:i+1,title:'Week '+(i+1)}))},learningState:{userProgress:{}},getFoundationsProgress:()=>({isComplete:true}),ownerCourseReview:()=>false};vm.runInNewContext(s.slice(a,b)+'this.get=getIdentityCourseProgress;',ctx);
let p=ctx.get();assert.equal(p.completed,0);assert.equal(p.weekProgress[0].isLocked,false);assert.equal(p.weekProgress[1].isLocked,true);
completed=w.BalanceCurriculum.forCourse('become').map(x=>x.id);p=ctx.get();assert.equal(p.completed,6);assert.equal(p.isComplete,true);
});
test('quiz navigation no longer opens compulsory reflection prompts',()=>{const s=read('lib/learning-inline.js');assert.doesNotMatch(s,/BalanceLessonReflections\.open\(/);const lead=read('lib/balance-lead-course.js');assert.doesNotMatch(lead,/<textarea|Your weekly practice/);});
