const test = require('node:test');
const assert = require('node:assert/strict');
const {readWorkoutReport} = require('../js/dashboard/workout-report');
const names = ['Barbell Bench Press','Dumbbell Bench Press','Cable Row','Barbell Row'];
const parse = (text,prior,current) => readWorkoutReport(text,names,prior,current);

test('a spoken bench report fills the entire exercise without inventing load',()=>{
    for (const text of ['I did 5 sets of 10 with bench','five sets of ten on bench','bench 5x10']) {
        assert.deepEqual(parse(text),{fields:{name:names[0],sets:5,reps:10}});
    }
    assert.deepEqual(parse('bench five by ten at 42.5 kg',{},names[1]),
        {fields:{name:names[1],sets:5,reps:10,kg:42.5}});
});
test('follow-ups preserve the measurements and resolve the exercise',()=>{
    let turn = parse('three sets of eight on row');
    assert.match(turn.ask,/Which exercise/);
    assert.deepEqual(parse('Cable row',turn.fields).fields,{name:'Cable Row',sets:3,reps:8});
    turn = parse('bench');
    assert.match(turn.ask,/How many sets/);
    turn = parse('five',turn.fields);
    assert.match(turn.ask,/reps per set/);
    assert.deepEqual(parse('ten',turn.fields),{fields:{name:names[0],sets:5,reps:10}});
    assert.deepEqual(parse('cancel',turn.fields),{cancel:true});
});
test('uncertain, unsafe or mixed reports ask instead of writing',()=>{
    for (const text of ['maybe five sets of ten with bench','bench 5 x 0','bench 500 sets of ten',
        'bench five sets of ten or twelve','5 sets of 10 at 20 pounds','bench 3 x 8 and cable row 4 x 10',
        'bench 5 x 10 at -30 kg','bench 5 sets of 8-12','I did not do five sets of ten with bench']) {
        assert.ok(parse(text).ask,text);
    }
});
