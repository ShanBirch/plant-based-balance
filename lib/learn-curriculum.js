(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BalanceLearnCurriculum = api;
})(typeof window !== 'undefined' ? window : globalThis, function() {
  'use strict';
  const unit = id => Array.from({length:5}, (_,i) => id + '-' + (i+1));
  const brainBasics = ['mind-0-1','mind-0-2','mind-0-3','mind-0-4'];
  const experienceIntro = 'mind-0-5';
  const food = ['fuel-1-2','fuel-2-2','fuel-2-3','fuel-2-4','fuel-5-5'];
  const week = (title, description, lessonIds, action) => ({title, description, lessonIds, action});
  const original = [
    week('Why change feels hard','See how past experience shapes expectations and how new evidence can change them.',unit('mind-1'),1),
    week('Work with your energy','Understand how sleep, stress and bodily needs influence your choices.',unit('mind-2'),2),
    week('Build a rhythm that sticks','Use small actions and repetition to practise a helpful routine.',unit('mind-4'),3),
    week('Take the fight out of food','Understand cravings and the context around eating without judging yourself.',unit('fuel-6'),4),
    week('Make progress easier to repeat','Shape routines, surroundings and support around the choices you want to repeat.',unit('mind-6'),5),
    week('Build your sustainable way forward','Bring energy, protein, carbohydrates and fats together in a flexible meal.',food,6)
  ];
  const experience = week('Experience shapes reality','Follow one gym experience through sensory signals, learned concepts, emotion and context.',unit('mind-3'),7);
  const freeEnergy = week('The prediction-action loop','Explore the free-energy principle: infer what is happening, weigh the evidence and act to learn or meet a need.',unit('mind-7'),8);
  const learning = week('What actually is learning?','Follow the model update: expectation, surprising evidence, confidence weighting and a changed prediction next time.',unit('mind-8'),9);
  const fresh = [original[0], experience, freeEnergy, original[1], learning,
    week('Make change repeatable','Connect small repeated actions with an environment and support system that help you practise.',[...unit('mind-4'),...unit('mind-6')],5),original[3],original[5]];
  const bridge = [...original,
    week('Experience and the prediction-action loop','Build on your first six weeks: explore how experience is constructed, then how perception and action work together.',[...unit('mind-3'),...unit('mind-7')],8),learning];
  // Six-week default: retain original week/action order and add the brain units in context.
  const six = original.map((w,i) => ({...w,lessonIds:[...w.lessonIds,...(i===0?unit('mind-3'):i===1?unit('mind-7'):i===2?unit('mind-8'):[])]}));
  six[0].description='See why change feels hard and how past experience shapes perception, expectations and emotion.';
  six[1].description='Connect sleep, stress and bodily needs with the prediction-action loop and free-energy principle.';
  six[2].description='Understand what learning actually is: test a small change, weigh surprising evidence and update what you expect next time.';
  function withBrainBasics(path) {
    return path.map((w,i)=>i===0 ? {...w,description:'Meet the researchers, understand the brain and its messages, then explore prediction, experience and change.',lessonIds:[w.lessonIds[0],...brainBasics,...w.lessonIds.slice(1)]} : w);
  }
  // The app's active Learn course is independent of the archived action calendar.
  // Preserve all 49 IDs and their exact teaching order; old versions stay readable.
  const ten = [
    week('Meet your brain','Meet the researchers, then learn about brain cells, messages, the body and senses.',['mind-1-1',...brainBasics]),
    week('How your brain predicts','Understand expectations, past experience and the predictions behind familiar choices.',unit('mind-1').slice(1)),
    experience,
    original[1],
    freeEnergy,
    original[2],
    learning,
    original[3],
    original[4],
    original[5]
  ].map(({action,...w})=>w);
  const tenWithExperience = ten.map((w,i)=>i===0 ? {...w,
    description:'Meet the researchers, understand how your experience is constructed, then learn about the brain, cells, body messages and senses.',
    lessonIds:[w.lessonIds[0],experienceIntro,...w.lessonIds.slice(1)]} : w);
  const practice=[
    ['Find a cue that actually happens',
     'Think of the last time you meant to train and the day got away from you. What happened just before you lost the opportunity? A meeting may run late every Tuesday, even if your plans assume a five o’clock finish.',
     'Choose something that still happens on those days. Try “After I close my laptop, I put on my walking shoes.” Practise twice this week and note whether you noticed the cue. If you missed it twice, try a more visible cue.',
     'A useful cue is easy to notice on the days you need it.',
     'If five o’clock keeps getting missed, closing the laptop could be a more useful cue.',true],
    ['Rehearse your busy-day plan',
     'Write two versions of the same routine. On a usual day, you might walk around the block after lunch. On a rushed day, it might be a walk to the letterbox and back. Choose a version that fits your current ability.',
     'Try the shorter version once before you need it. What got in the way? Put one useful thing in place tonight, such as comfortable shoes beside the door. Bring the result to your check-in.',
     'A small backup gives you a way to practise when the usual plan is too much.',
     'A backup only counts if it takes as long as the original plan.',false],
    ['Restart after a gap',
     'Look at a routine that stopped. Describe what changed without judging yourself. “My shift changed and I missed breakfast at home” gives you more to work with than “I failed again.”',
     'Pick the next realistic opportunity. For an early shift, pack breakfast after dinner and take it to work. Write down what you will do, when and where. If you miss that cue, choose the next opportunity instead of doubling up.',
     'Make the next opportunity specific and manageable.',
     'Missing two sessions means the restart has to be twice as hard.',false],
    ['Build a monthly review',
     'Compare two recent weeks. Which action was easiest to repeat? Which one relied on everything going right? Keep the first and adjust one feature of the second, such as timing or preparation.',
     'Set a review date four weeks from now. Record your usual plan, your backup and one sign you need support. Share that plan at your last Learn check-in or call. At the review, use what happened to decide what to keep.',
     'A maintenance plan includes a review date and a way to ask for support.',
     'Changing one part of a routine makes it easier to see what helped.',true]
  ].map(([title,a,b,keyPoint,question,answer],i)=>({id:'learn-practice-'+(i+1),title,a,b,keyPoint,question,answer}));
  const twelve=[...tenWithExperience,
    week('Practise on a busy day','Test a cue and a shorter version of your routine.',practice.slice(0,2).map(x=>x.id)),
    week('Keep going after Learn','Plan your restart and set a review date.',practice.slice(2).map(x=>x.id))];
  function practiceLesson(id,types){
    const row=practice.find(x=>x.id===id);
    if(!row)return null;
    return {id,title:row.title,unitId:'mind-0',order:6+practice.indexOf(row),
      content:{intro:row.a+'\n\n'+row.b,keyPoint:row.keyPoint,image:{src:'assets/learning/prediction-feedback-loop.svg',label:'Action and feedback',fit:'contain'}},
      games:[{type:types.SWIPE_TRUE_FALSE,question:row.question,answer:row.answer,explanation:row.keyPoint}]};
  }
  function version(row) {
    const saved = row?.settings?.learn_curriculum;
    if (['twelve_v1','ten_v2','ten_v1','six_v2','eight_v1','bridge_eight_v1','legacy_six'].includes(saved)) return saved;
    return 'six_v2';
  }
  function weeks(value='ten_v2') {
    const v = typeof value==='string' ? value : version(value);
    // Older completed/continuation paths keep their historical week-one requirements.
    // New IDs make the basics unfinished even when mind-1-1 and mind-1-2 are done.
    return (v==='twelve_v1'?twelve:v==='ten_v2'?tenWithExperience:v==='ten_v1'?ten:v==='legacy_six'?original:v==='bridge_eight_v1'?bridge:withBrainBasics(v==='eight_v1'?fresh:six)).map((w,i)=>({...w,number:i+1,lessonIds:[...w.lessonIds]}));
  }
  function actionIndex(number, value) { return weeks(value)[Number(number)-1]?.action; }
  function owner(id,value) { return weeks(value).find(w=>w.lessonIds.includes(id)); }
  return {version,weeks,actionIndex,owner,total:value=>weeks(value).length,original,brainBasics,experienceIntro,practiceLesson,practice,get activeVersion(){if(globalThis.window?.BalanceCourseAccess?.bridge?.())return 'bridge_eight_v1';return globalThis.window?.BalanceCourseAccess?.twelve?.()?'twelve_v1':'ten_v2'},actionsEnabled:false};
});
