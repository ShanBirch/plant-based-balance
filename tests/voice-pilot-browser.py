"""Isolated synthetic dashboard test. All requests intercepted, no backend writes."""
from pathlib import Path
import os,tempfile
from playwright.sync_api import sync_playwright,expect
base = Path(__file__).resolve().parents[1]
owner = "00a6605e-8edb-4917-85ba-24a23f179059"
scripts = base/'js/dashboard'
source = next(scripts.glob('dashboard-script-5-*.js')).read_text(encoding='utf8')
def part(a,b):
    return source[source.index(a):source.index(b,source.index(a))]
dashboard = (base/'dashboard.html').read_text(encoding='utf8')
header = dashboard[dashboard.index('<div id="view-active-workout"'):dashboard.index('<!-- Total Workout Volume Bar -->',dashboard.index('<div id="view-active-workout"'))]
page = """<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>.drop-set-container{display:none}*{box-sizing:border-box}body{font:15px system-ui;margin:0}</style>""" + header + """
<div id="workout-content-wrapper"><h1 id="workout-player-title"></h1><p id="workout-player-goal"></p>
<div id="workout-exercises-list"></div></div>
<div id="rest-timer-overlay" style="display:none"><div id="rest-timer-card"><span id="rest-timer-display"></span></div></div></div>
<div class="bottom-nav"></div>
<button id="start" onclick="startPreviousWorkout('Practice',[],()=>{})">Repeat workout</button>
<script>
const owner='""" + owner + """';
const mode=location.search.slice(1);
if(mode==='assistant')window.Capacitor={isPluginAvailable:name=>name==='PixelCoach'};
window.currentUser={id:mode==='other'?'other':owner};
window.isAdminViewing=mode==='admin';
window.supabaseClient={auth:{
 onAuthStateChange(cb){window.authEvent=cb},
 async getSession(){return {data:{session:{user:{id:mode==='wrong'?'other':owner},access_token:'mock'}}}}
}};
window.workoutHistoryCache=[];
function escapeHtml(v){return v}
function getExerciseRestSeconds(){return 2}
let workoutStartTime=null,returnToPreviousWorkout;
function getWorkoutBackup(){return null}
function hideAllAppViews(){document.querySelectorAll('.app-view').forEach(el=>el.style.display='none')}
function ensureWorkoutAddExerciseVideoButton(){}
function startWorkoutTimer(){}
function pushNavigationState(){}
function renderWorkoutExercises(){
 const card=document.createElement('section');
 card.className='exercise-logger-card';
 Object.assign(card.dataset,{exerciseName:'Dumbbell press',coachKg:'20',prescribedSets:'2',prescribedReps:'8',restSeconds:'2'});
 card.innerHTML='<div><h2>Dumbbell press</h2><div class="exercise-coach-cue-text">Synthetic press cue</div></div><div class="sets-list-container">'+[1,2].map(i=>getSetRowHtml('Dumbbell press',i,false,null)).join('')+'</div>';
 document.querySelector('#workout-exercises-list').replaceChildren(card);
}
""" + part('window.directWorkoutCommand =','if (window._pendingBalanceShortcutAction)') + '''
window.destinations=[];
function _clearBalanceShortcutLaunchState(){}
function _balanceShortcutNavButton(){}
function switchAppTab(){}
function openWorkoutBuilderSafe(){destinations.push('workout-builder')}
''' + part('function getWorkoutRestSeconds(', 'function addWorkoutSet(') + part('let _restTimerInterval =','// Rest timer is started manually') + part('function startPreviousWorkout(', '// Render workout exercises with delete buttons') + """
if(mode==='tapAndroid'||mode==='webview'||mode==='mic'){
 window.NativePermissions={};
 window.stages=[];
 window.trackBalanceActivity=(type,data)=>stages.push([type,data]);
 for(const name of ['SpeechRecognition','webkitSpeechRecognition']){
   Object.defineProperty(window,name,{get(){throw Error('Unexpected speech API access')}});
 }
}
if(mode==='builder'||mode==='voice'||mode==='quick'){
 Object.defineProperty(window,'speechSynthesis',{value:{getVoices:()=>[{localService:true,lang:'en-US'}],speak:u=>setTimeout(()=>u.onend(),10),cancel(){}}});
 window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
 window.SpeechRecognition=class{get processLocally(){return true} set processLocally(value){}
 start(){window.rec=this;this.onstart()} abort(){}};
 window.answer=text=>{const old=rec;const e={results:[Object.assign([{transcript:text}],{isFinal:true})]};old.onresult(e);old.onresult(e)};
}else{
 if(!window.NativePermissions)window.SpeechRecognition=window.webkitSpeechRecognition=undefined;
 Object.defineProperty(window,'speechSynthesis',{value:undefined});
}
</script><script src="/js/dashboard/pbb-workout-swipe-player.js"></script>"""
builder=dashboard[dashboard.index('<style>\n#view-workout-builder {'):dashboard.index('async function saveCustomBuilderWorkout(')]
builder=builder[:builder.rindex('<script>')]
page+=builder+'''</div><script>
window.EXERCISE_VIDEOS={'Barbell Bench Press':'','Dumbbell Bench Press':''};
window.pbbEnsureWorkoutRuntimeReady=async()=>{};
window.dbHelpers={workouts:{saveCustomWorkout:async()=>({id:1}),getCustomWorkouts:async()=>[]},personalBests:{getForExercises:async()=>({})}};
function preloadExerciseNotes(){}
function preloadWorkoutHistoryForExercises(){}
function findVideoMatch(){return ''}
function getExerciseNotesHtml(){return ''}
function formatPreviousWorkoutSummary(){return ''}
function getPreviousWorkoutSummary(){return {setCount:1,sets:[{reps:6,kg:100}]}}
function setupVolumeTracking(){}
function showLastVolumePopup(){}
function scoreExerciseMatch(){return 1}
</script><script src="/js/dashboard/pbb-deferred-workoutbuilder.js"></script>'''
meal_source=next(scripts.glob('dashboard-script-11-*.js')).read_text(encoding='utf8')
assistant_page=page.replace("mode==='builder'||", "mode==='assistant'||mode==='builder'||").replace(
    '<div class="bottom-nav">', """<style>
    #view-dashboard{height:100dvh;overflow:auto;padding:max(42px, env(safe-area-inset-top, 0px)) 0 max(40px, env(safe-area-inset-bottom, 0px))}
    #balance-level-bar{padding:10px 16px;font-weight:600}
    html[data-pbb-theme=dark]{background:#141311;color:#fff}
    </style><div class="app-view" id="view-dashboard"><div id="balance-level-bar">Home</div><div style="height:900px"></div></div>
    <div id="movement-tab" class="app-view" style="display:none"><button id="today-workout-card">Workout</button></div>
    <div class="bottom-nav">""")
assistant_page += """<script>
const tables={workouts:[],meal_logs:[],daily_weigh_ins:[]};
window.result=tables;
window.lostRead=false;
window.supabaseClient.from=table=>{
 const rows=tables[table], filters={};
 const filtered=()=>rows.filter(row=>Object.keys(filters).every(key=>row[key]===filters[key]));
 return {
   eq(k,v){filters[k]=v;return this},select(){return this},
   maybeSingle(){if(filters.user_id!==owner)throw Error('Missing owner');return {data:lostRead?null:filtered()[0]}},
   single(){return this.maybeSingle()},
   insert(row){
     if (row.user_id!==owner) throw Error('Wrong owner');
     if (rows.some(r=>r.id===row.id))throw Error('Duplicate');
     rows.push(row);return this
   },
   then(done){done({data:filtered()})}
 };
};
window.db={weighIns:{save:async(user_id,weigh_in_date,weight_kg)=>{
 tables.daily_weigh_ins.splice(0,1,{user_id,weigh_in_date,weight_kg})
}}};
window.getLocalDateString=()=> '2027-01-02';
window.switchAppTab=id=>{hideAllAppViews();document.getElementById(id==='dashboard'?'view-dashboard':id).style.display='block'};
const today=document.getElementById('today-workout-card');
today.voiceReady=()=>true;
today.onclick=()=>{startPreviousWorkout('Practice',[],()=>{});workoutStartTime=1;
 const card=document.querySelector('.exercise-logger-card').cloneNode(true);
 card.dataset.exerciseName='Squat';card.querySelector('h2').textContent='Squat';
 document.querySelector('#workout-exercises-list').append(card);
};
function autoDetectMealType(){return 'breakfast'}
function normalizeMealDateForSave(date){return date}
function normalizeMealTimeForSave(){return null}
function getMealPhotoUrlForSave(){return null}
function getMealInputMethodForSave(){return 'text'}
function hydrateMealRecordWithPhotoFallback(row){return row}
function scheduleMealFeedSharePrompt(){}
function recalculateDailyNutrition(){}
function loadTodayNutrition(){}
let workoutTimerInterval;
function clearAllYogaTimers(){}
function stopWorkoutAutoSave(){}
function awardWorkoutCompletionPoints(){}
function showWorkoutSuccessScreen(){hideAllAppViews();window.finished=true}
""" + meal_source[meal_source.index('async function saveMealLogWithType('):meal_source.index('// Add event listener for text input',meal_source.index('async function saveMealLogWithType('))] + part('const WORKOUT_BACKUP_KEY','function getPendingWorkoutSaves(') + part('async function saveWorkoutWithRetry','async function awardWorkoutCompletionPoints') + part('async function finishWorkout()', '// Show error dialog with retry option') + '</script>'

with sync_playwright() as pw:
    audio = os.environ.get('PILOT_AUDIO_TEST')
    args = ['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-file-for-fake-audio-capture='+audio+'/sample.wav'] if audio else []
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROME'),args=args)
    p=browser.new_page(viewport={'width':412,'height':915},is_mobile=True,has_touch=True)
    errors=[]
    p.on('crash',lambda *_: errors.append('renderer crash'))
    p.on('pageerror',lambda e: errors.append(str(e)))
    requests=[]
    def route(r):
        if audio and r.request.url.startswith('https://cdn.jsdelivr.net/npm/vosk-browser@0.0.8/'):
            return r.fulfill(path=Path(audio)/'pinned.js',content_type='application/javascript',headers={'Access-Control-Allow-Origin':'*'})
        if audio and r.request.url=='https://ccoreilly.github.io/vosk-browser/models/vosk-model-small-en-us-0.15.tar.gz':
            return r.fulfill(path=Path(audio)/'trial.tar.gz',content_type='application/gzip',headers={'Access-Control-Allow-Origin':'*'})
        path = r.request.url.split('?')[0].split('.org')[-1]
        requests.append(path)
        if path=='/dashboard.html':
            return r.fulfill(body=assistant_page if mode=='assistant' else page,content_type='text/html')
        if mode=='tapAndroid' and path.endswith('/workout-phone-mic.js'):
            return r.fulfill(content_type='application/javascript',body='''
export async function loadPhoneSpeech(){ return class {
    get processLocally(){return true}
    set processLocally(v){}
    start(){window.capture=this;this.onstart()}
    abort(){window.capture=null}
}}
''')
        if path.startswith('/js/dashboard/'):
            return r.fulfill(path=scripts/Path(path).name,content_type='application/javascript')
        if mode=='assistant' and path=='/.netlify/functions/balance-voice':
            body=r.request.post_data_json
            assert r.request.headers.get('authorization')=='Bearer mock'
            if body['text'].startswith('managed'):
                assert '20' not in body['context']['prompt']
            if body['text']=='two eggs with toast':
                assert body['recent'][-1]['heard']=='track this meal'
            return r.fulfill(json=decision)
        if mode=='assistant' and path=='/.netlify/functions/analyze-meal-text':
            assert r.request.post_data_json['description']=='two eggs with toast'
            return r.fulfill(json={'success':True,'data':{'totals':dict(calories=245,protein_g=16,carbs_g=19,fat_g=12,fiber_g=1),'foodItems':[dict(name='eggs and toast')]}})
        if path=='/.netlify/functions/workout-voice-preview':
            assert r.request.headers.get('authorization')=='Bearer mock' and not r.request.post_data
            return r.fulfill(status=503)
        if path=='/.netlify/functions/coaching-support-preview':
            assert r.request.headers.get('authorization')=='Bearer mock'
            return r.fulfill(status=403 if mode=='denied' else 200,json={'userId':'other' if mode=='mismatch' else owner,'adminPreview':True})
        r.abort()
    p.route('**/*',route)
    if audio:
        p.on('console',lambda m: print(m.type,m.text[:170]) if m.type in ['warning','error'] else None)
    if not audio:
        mode='assistant'
        for shell in ('web','play'):
            p.goto('https://plantbased-balance.org/dashboard.html?'+shell)
            if shell=='play':p.evaluate('window.Capacitor={isPluginAvailable:()=>false}')
            p.evaluate("window.dispatchEvent(new Event('pbbCurrentUserReady'))")
            p.wait_for_timeout(300)
            assert p.locator('#balance-talk').count()==0
            assert not any('voice-tools' in name or 'workout-talk' in name for name in requests)
            print(shell,'owner dashboard excludes private Voice Test UI')
    for mode in (['mic'] if audio else ['assistant','builder','other','admin','wrong','denied','mismatch','tapAndroid','quick','webview','text','voice']):
        requests.clear()
        p.goto('https://plantbased-balance.org/dashboard.html?'+mode)
        p.evaluate('localStorage.clear()')
        if mode=='assistant':
            panel=p.locator('#balance-talk')
            tap=panel.locator('[data-talk]')
            expect(tap).to_be_visible()
            proof=base/'output/playwright/private-voice'
            proof.mkdir(parents=True,exist_ok=True)
            def speak(text,tool,**args):
                global decision
                decision={'tool':tool,'args':args}
                tap.tap()
                expect(panel.locator('strong')).to_have_text('Listening')
                p.evaluate('text=>answer(text)',text)
            for width,height in [(320,568),(640,360)]:
                p.set_viewport_size(dict(width=width,height=height))
                for theme in ['light','dark']:
                    p.emulate_media(color_scheme=theme)
                    p.evaluate('t=>document.documentElement.dataset.pbbTheme=t',theme)
                    for inset in [0,52]:
                        p.evaluate("""top=>{for(const el of document.querySelectorAll('style')){
                            if(!el.dataset.orig && !el.innerHTML.includes('safe-area-inset-top'))continue;
                            el.dataset.orig ||= el.innerHTML;
                            el.innerHTML=el.dataset.orig.replaceAll('env(safe-area-inset-top, 0px)',top+'px')
                            .replaceAll('env(safe-area-inset-bottom, 0px)',top?'34px':'0px')
                        }}""",inset)
                        def check():
                            box=tap.bounding_box()
                            assert box['x']>=0 and box['x']+box['width']<=width
                            assert box['y']>=max(42,inset) and box['y']+box['height']<=height-34
                        check()
                        p.screenshot(path=str(proof/f'home-{width}-{theme}-{inset}.png'))
                        p.evaluate("document.querySelector('#view-dashboard').scrollTop=9999")
                        p.evaluate("switchAppTab('movement-tab')")
                        expect(panel).to_have_count(0)
                        p.evaluate("switchAppTab('dashboard');document.querySelector('#view-dashboard').scrollTop=0")
                        expect(tap).to_be_visible()
                        check()
                        if width==640:
                            p.screenshot(path=str(proof/f'reopened-{width}-{theme}-{inset}.png'))
            p.set_viewport_size(dict(width=390,height=820))
            speak('track this meal','clarify',missing='food')
            expect(panel).to_contain_text('What did you eat')
            speak('two eggs with toast','meal',slot='breakfast',description='two eggs with toast',day='today')
            expect(panel).to_contain_text('245 calories')
            speak('log two eggs with toast','meal',slot='breakfast',description='two eggs with toast',day='today')
            expect(panel).to_contain_text('Already in your diary')
            assert p.evaluate('result.meal_logs.length')==1
            speak('scale said eighty one point three kilos','weight',day='today',unit='kg',amount=81.3)
            expect(panel).to_contain_text('Recorded 81.3 kg')
            speak('actually 180 pounds','weight',day='today',unit='lb',amount=180)
            expect(panel).to_contain_text('Replace 81.3 kg')
            speak('confirm','clarify',missing='confirm')
            expect(panel).to_contain_text('Recorded 81.6 kg')
            assert p.evaluate('result.daily_weigh_ins.length')==1
            p.evaluate('lostRead=true')
            speak('I weighed 82 kg','weight',day='today',unit='kg',amount=82)
            expect(panel).to_contain_text('couldn’t verify')
            p.evaluate('lostRead=false')
            speak('open up my workout today and lets get started','open',screen='today-workout')
            expect(panel).to_have_attribute('data-home','false')
            expect(panel).to_contain_text('Dumbbell press')
            speak('managed ten then nine then eight with the twenties','sets',exercise='Dumbbell press',rows=[dict(reps=r,kg=20) for r in (10,9,8)],append=False)
            expect(panel).to_contain_text('Finish to save')
            assert p.evaluate('getWorkoutBackup().sets.map(x=>x.reps)')==['10','9','8']
            speak('one more just like that','sets',exercise='Dumbbell press',rows=[dict(reps=8,kg=20)],append=True)
            expect(p.locator('.workout-focus-set-complete')).to_have_count(4)
            speak('take me to squats','move',direction='named',exercise='Squat')
            expect(p.locator('.workout-swipe-active')).to_have_attribute('data-exercise-name','Squat')
            p.screenshot(path=str(proof/'next-exercise.png'))
            speak('finish my workout','finish')
            p.wait_for_function('window.finished===true',timeout=5000)
            assert p.evaluate('result.workouts.map(x=>x.reps)')==['10','9','8','8']
            assert p.evaluate('getWorkoutBackup()===null')
            print('Home, private tools, verified diary, weight, session and finish PASS')
            continue
        if mode=='builder':
            p.evaluate('openWorkoutBuilder()')
            talk=p.locator('#builder-talk')
            expect(talk).to_be_visible()
            for w,h in [(320,568),(640,360)]:
                p.set_viewport_size(dict(width=w,height=h))
                for theme in ['light','dark']:
                    p.emulate_media(color_scheme=theme)
                    for inset in [0,52]:
                        p.evaluate("""top=>{
                            const el=document.querySelector('#view-workout-builder').previousElementSibling;
                            el.dataset.orig ||= el.innerHTML;
                            el.innerHTML=el.dataset.orig.replaceAll('env(safe-area-inset-top,0px)',top+'px')
                              .replaceAll('env(safe-area-inset-bottom,0px)',top?'34px':'0px');
                            document.querySelector('#view-workout-builder').scrollTop=0;
                        }""",inset)
                        assert p.locator('#view-workout-builder > div:first-child > div').bounding_box()['y']>=max(42,inset)
                        p.screenshot(path=str(Path(tempfile.gettempdir())/f'builder-{w}-{theme}-{inset}.png'))
                        p.evaluate("document.querySelector('#view-workout-builder').scrollTop=9999")
                        assert p.locator('#builder-library-list').bounding_box()['y']<h
            p.set_viewport_size(dict(width=390,height=820))
            p.evaluate("document.querySelector('#view-workout-builder').style.display='none'")
            expect(talk).to_have_count(0)
            p.evaluate('openWorkoutBuilder()')
            p.fill('#builder-workout-name','Practice')
            talk.locator('button').first.tap()
            p.evaluate("answer('I did five sets of ten with bench')")
            expect(talk).to_contain_text('Barbell Bench Press')
            expect(talk).to_contain_text('5 × 10')
            expect(p.locator('#builder-count')).to_have_text('1')
            assert p.locator('#builder-floating-action button').last.bounding_box()['y']+p.locator('#builder-floating-action button').last.bounding_box()['height']<=820-34
            p.locator('#builder-floating-action button').last.tap()
            expect(p.locator('.workout-focus-set-complete')).to_have_count(5)
            assert p.locator('.input-reps').evaluate_all('els=>els.map(e=>e.value)')==['10']*5
            assert p.locator('.input-kg').evaluate_all('els=>els.map(e=>e.value)')==['']*5
            expect(p.locator('#balance-talk')).to_be_visible()
            p.locator('[data-talk]').tap()
            p.evaluate("answer('five sets of ten with bench')")
            expect(p.locator('#balance-talk')).to_contain_text('already has entries')
            p.locator('[data-talk]').tap()
            p.evaluate("answer('cancel')")
            expect(p.locator('.workout-focus-set-complete')).to_have_count(5)
            print('Builder report PASS')
            continue
        if mode=='admin':
            p.evaluate("renderWorkoutExercises();document.querySelector('#view-active-workout').style.display='block'")
        else: p.click('#start')
        expect(p.locator('.workout-focus-set-done')).to_have_count(2)
        panel=p.locator('#balance-talk')
        if mode not in ('tapAndroid','quick','text','voice','mic','webview'):
            p.wait_for_timeout(350)
            expect(panel).to_have_count(0)
            assert not any('workout-talk' in x for x in requests)
            if mode in ('admin','other','wrong'): assert not any('netlify' in x for x in requests)
            print(mode,'hidden')
            continue
        expect(panel).to_be_visible()
        p.screenshot(path=str(Path(tempfile.gettempdir())/'voice-entry.png'))
        if mode=='tapAndroid':
            tap=panel.locator('[data-talk]')
            tap.tap()
            expect(panel.locator('#phone-setup')).to_be_visible()
            panel.locator('#phone-setup button').tap()
            expect(panel.locator('strong')).to_have_text('Listening')
            p.evaluate("capture.onresult({results:[Object.assign([{transcript:'nine reps'}],{isFinal:true})]})")
            expect(panel).to_contain_text('9 reps at 20')
            assert p.evaluate('capture===null')
            panel.locator('[data-coach-stop]').tap()
            tap.tap()
            expect(panel.locator('strong')).to_have_text('Listening')
            p.evaluate("capture.onresult({results:[Object.assign([{transcript:'build workout'}],{isFinal:true})]})")
            assert p.evaluate("capture===null && destinations.length===1")
            print('Android tap PASS')
            continue
        if mode=='quick':
            tap=panel.locator('[data-talk]')
            state=panel.locator('strong')
            for width,height in [(320,568),(640,360)]:
                p.set_viewport_size(dict(width=width,height=height))
                for theme in ['light','dark']:
                    p.emulate_media(color_scheme=theme)
                    p.evaluate("dark=>document.body.classList.toggle('dark-mode',dark)",theme=='dark')
                    for inset in [0,52]:
                        p.evaluate("""top=>{for(const el of document.querySelectorAll('style')){
                            if(!el.dataset.orig && !el.innerHTML.includes('safe-area-inset-top'))continue;
                            el.dataset.orig ||= el.innerHTML;
                            el.innerHTML=el.dataset.orig.replaceAll('env(safe-area-inset-top, 0px)',top+'px')
                            .replaceAll('env(safe-area-inset-bottom, 0px)',top?'34px':'0px')
                        }}""",inset)
                        assert p.locator('#workout-cancel-action').bounding_box()['y']>=max(42,inset)
                        box=tap.bounding_box()
                        assert box['x']+box['width']<=width and box['y']>=max(42,inset)
                        p.screenshot(path=str(Path(tempfile.gettempdir())/f'coach-{width}-{theme}-{inset}.png'))
                        p.evaluate("document.querySelector('#view-active-workout').scrollTop=9999")
                        p.evaluate("document.querySelector('#view-active-workout').scrollTop=0")
            p.set_viewport_size(dict(width=390,height=820))
            tap.tap()
            expect(state).to_have_text('Listening')
            p.evaluate("answer('nine reps')")
            expect(panel).to_contain_text('9 reps at 20')
            p.wait_for_timeout(800)
            expect(state).to_have_text('Mic off')
            tap.tap()
            p.evaluate("answer('build workout')")
            assert p.evaluate("destinations")==['workout-builder']
            expect(p.locator('.input-reps').first).to_have_value('')
            tap.tap()
            tap.tap()
            p.evaluate("answer('build workout')")
            expect(state).to_have_text('Mic off')
            tap.tap()
            p.evaluate("rec.onerror({error:'no-speech'})")
            p.wait_for_timeout(750)
            expect(state).to_contain_text('Mic off')
            tap.tap()
            p.evaluate("answer('Build me a new work out please.')")
            assert p.evaluate("destinations")==['workout-builder']*2
            assert not p.evaluate("directWorkoutCommand('do not build a workout')")
            tap.tap()
            p.evaluate("answer('five sets of dumbbell press')")
            expect(panel).to_contain_text('How many reps per set?')
            tap.tap()
            p.evaluate("answer('ten')")
            expect(p.locator('.workout-focus-set-complete')).to_have_count(5)
            expect(p.locator('.input-reps').last).to_have_value('10')
            print('Tap to talk PASS')
            continue
        if mode=='webview':
            p.evaluate("localStorage.setItem('balance.voice.local.en.v1','enabled')")
            panel.locator('[data-sample] summary').tap()
            panel.get_by_text('Play example',exact=True).tap()
            expect(panel).to_contain_text('Sample unavailable')
            panel.locator('[data-sample] summary').tap()
            start=panel.locator('[data-coach-toggle]')
            stop=panel.locator('[data-coach-stop]')
            box=start.bounding_box()
            x,y=box['x']+.85*box['width'],box['y']+box['height']/2
            for i in range(6):
                p.touchscreen.tap(x,y)
                p.touchscreen.tap(x,y)
                p.evaluate("document.querySelector('[data-coach-stop]').click()")
                expect(start).to_have_text('Pause')
                expect(panel.locator('strong')).to_have_text('Ready · mic off')
                expect(panel.locator('#phone-setup')).to_be_visible()
                assert not any('workout-phone-mic' in url or 'vosk' in url for url in requests)
                assert p.evaluate("([x,y])=>document.elementFromPoint(x,y)?.hasAttribute('data-coach-toggle')",[x,y])
                stop.tap()
                expect(start).to_have_text('Voice Coach')
                expect(panel.locator('p').first).to_be_hidden()
            expect(p.locator('.input-reps').first).to_have_value('')
            assert p.evaluate("localStorage.getItem('balance.coach.start.v3')===null")
            start.tap()
            p.wait_for_function("stages.some(x=>x[1].step==='paint')")
            p.wait_for_function("stages.some(x=>x[1].step==='stable')",timeout=7000)
            assert p.evaluate("localStorage.getItem('balance.coach.start.v3')===null")
            assert p.evaluate("stages.every(x=>Object.keys(x[1]).sort().join(',')==='embedded,step')")
            p.evaluate("localStorage.setItem('balance.coach.start.v3',JSON.stringify({step:'cue',at:Date.now()}))")
            p.reload()
            p.wait_for_function("stages.some(x=>x[0]==='coach_start_recovered' && x[1].step==='cue')",timeout=4000)
            assert p.evaluate("localStorage.getItem('balance.coach.start.v3')===null")
            print('Checkpoint privacy and simulated restart PASS')
            print('WebView with prior mic opt-in, repeated taps, Stop and restart PASS')
            continue
        panel.get_by_text('Voice Coach',exact=True).tap()
        expect(panel).to_contain_text('Grab the 20s')
        if mode=='mic':
            p.evaluate('''() => {
                const md=navigator.mediaDevices, get=md.getUserMedia.bind(md);
                window.tracks=[];
                window.deny=true;
                md.getUserMedia=async options=>{
                    if(options.audio.deviceId || options.video)throw Error('Expected default audio only');
                    if(window.deny)throw new DOMException('Denied','NotAllowedError');
                    window.dispatchEvent(new Event('blur'));
                    const stream=await get(options);tracks.push(stream.getAudioTracks()[0]);return stream;
                };
            }''')
            panel.locator('#phone-setup button').click()
            p.wait_for_function("document.querySelector('#balance-talk strong').textContent!=='Loading local speech · mic off'",timeout=50000)
            expect(panel).to_contain_text('Allow microphone access',timeout=6000)
            assert p.evaluate('tracks.length===0')
            p.evaluate('window.deny=false')
            panel.locator('#phone-setup button').tap()
            expect(panel.locator('strong')).to_have_text('Listening',timeout=6000)
            expect(panel).to_contain_text('9 reps at 20',timeout=17000)
            expect(p.locator('.input-reps').first).to_have_value('')
            panel.get_by_text('Pause',exact=True).click()
            assert p.evaluate("tracks.length>0 && tracks.every(t=>t.readyState==='ended')")
            assert p.evaluate("stages.filter(x=>x[0]==='coach_mic_stage').map(x=>x[1].step)") == ['loading','model_ready','permission_denied','loading','model_ready','listening']
            print('WebView offline recognition, denied permission, retry, release and status PASS')
            continue
        def say(text):
            if mode=='voice':
                expect(panel.locator('strong')).to_have_text('Listening')
                p.evaluate('text=>answer(text)',text)
            else:
                panel.locator('input').fill(text)
                panel.locator('form button').click()
        say('How do I do this exercise?')
        expect(panel).to_contain_text('Synthetic press cue')
        say('Yep, I did nine reps')
        expect(panel).to_contain_text('9 reps at 20')
        expect(p.locator('.input-reps').first).to_have_value('')
        say('Any technique tips?')
        expect(panel).to_contain_text('Synthetic press cue')
        expect(panel).to_contain_text('9 reps at 20')
        say('yes')
        expect(p.locator('.input-reps').first).to_have_value('9')
        expect(p.locator('.input-kg').first).to_have_value('20')
        expect(p.locator('.workout-focus-set-complete')).to_have_count(1)
        if mode=='voice':
            expect(panel.locator('strong')).to_have_text('Rest · Listening')
            p.evaluate("answer('talk me through this')")
            expect(panel).to_contain_text('Synthetic press cue')
        expect(panel).to_contain_text('Set 2')
        say('same weight, eight')
        expect(panel).to_contain_text('8 reps at 20')
        say('That one hurt my shoulder')
        expect(panel).to_contain_text('shoulder')
        say('confirm')
        expect(p.locator('.input-reps').nth(1)).to_have_value('')
        expect(panel).to_contain_text('completely gone')
        say('It has settled, let’s adjust')
        expect(panel).to_contain_text('lighter weight')
        say('twenty kilos')
        expect(panel).to_contain_text('lower weight')
        say('sixteen kilos')
        expect(panel).to_contain_text('Slow and controlled')
        say('I got seven')
        expect(panel).to_contain_text('7 reps at 16')
        say('yes')
        expect(panel).to_contain_text('How does your shoulder')
        expect(p.locator('.input-kg').nth(1)).to_have_value('16')
        if mode=='text':
            say('It is getting worse')
            expect(panel).to_contain_text('medical advice')
        else:
            expect(panel.locator('strong')).to_contain_text('Listening')
            p.evaluate("answer('lets stop')")
            expect(panel).to_contain_text('All good, mate')
        expect(panel.locator('details:not([data-sample])')).to_contain_text('16 kg')
        p.evaluate("authEvent('SIGNED_OUT',null)")
        expect(panel).to_have_count(0)
        expect(p.locator('.input-reps').nth(1)).to_have_value('7')
        p.reload()
        p.click('#start')
        panel.get_by_text('Voice Coach',exact=True).click()
        expect(panel).to_contain_text('shoulder discomfort')
        say('It feels fine now')
        expect(panel).to_contain_text('Synthetic press cue')
        expect(p.locator('.workout-focus-set-complete')).to_have_count(0)
        print(mode,'PASS')
    assert not errors,errors
    browser.close()
