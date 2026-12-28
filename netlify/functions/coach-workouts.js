const { createHash, randomUUID } = require('node:crypto');
const { supabaseQuery: query } = require('./_lib/client-context');
const { COACH_ID } = require('./_lib/codex-dm-operator');

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const reply = (statusCode, data) => ({
    statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
    body: JSON.stringify(data)
});
const fail = (code, error) => reply(code, { error });
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fields = 'id,workout_date,template_name,exercise_name,set_number,reps,weight_kg,time_duration,template_data';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Brisbane' }).format(new Date());

async function activeProgram(id) {
    const [program] = await query('custom_workout_programs?select=id,program_name,start_date,duration_weeks,weekly_schedule' +
        '&user_id=eq.' + id + '&is_active=eq.true&order=updated_at.desc&limit=1');
    if (!program) return null;
    const schedule = program.weekly_schedule || [];
    const ids = schedule.map(s => s.workout?.customWorkoutId).filter(v => uuid.test(v));
    const templates = ids.length ? await query('workouts?select=id,template_name,template_data&workout_type=eq.custom_template&user_id=eq.' +
        id + '&id=in.(' + ids.join(',') + ')') : [];
    program.weekly_schedule = schedule.map(({day, workout}) => {
        if (!workout || workout.type === 'rest') return {day};
        const template = templates.find(t => t.id === workout.customWorkoutId);
        const exercises = workout.exercises?.length ? workout.exercises : template?.template_data?.exercises || [];
        const resolved = { ...workout, name: workout.name || template?.template_name || day,
            exercises: exercises.map(e => typeof e === 'string' ? {name:e} : e) };
        return { day, workout: resolved, key: digest([id, program.id, day, resolved]) };
    });
    return program;
}

function validSet(s, workout) {
    return s && Number.isInteger(s.index) && workout.exercises[s.index]?.name &&
        typeof s.reps === 'string' && /^(?:[1-9]\d{0,3})?$/.test(s.reps) &&
        typeof s.seconds === 'string' && /^(?:[1-9]\d{0,4})?$/.test(s.seconds) &&
        typeof s.kg === 'string' && /^(?:\d{1,4}(?:\.\d{1,3})?)?$/.test(s.kg) &&
        (s.reps || s.seconds);
}

async function finish(id, body) {
    const { session, key, sets, note } = body;
    if (!uuid.test(session) || typeof session !== 'string' || typeof key !== 'string' ||
        !Array.isArray(sets) || !sets.length || sets.length > 300 || typeof note !== 'string' || note.length > 1000)
        return fail(400, 'Check your session entries.');
    // The first row owns the session UUID. A concurrent retry conflicts on its
    // primary key, rolling back the entire second batch, including extra sets.
    const fingerprint = digest([id, key, sets, note]);
    const previous = async () => {
        const rows = await query('workouts?select=' + fields + '&user_id=eq.' + id +
            '&workout_type=eq.history&template_data->>workout_session_id=eq.' + session);
        if (!rows.length) return null;
        return rows.length === sets.length && rows.every(r => r.template_data?.coach_request === fingerprint &&
            r.template_data.coach_id === COACH_ID) ? reply(200, {rows}) :
            fail(409, 'This session already exists. Check history before logging again.');
    };
    const saved = await previous();
    if (saved) return saved;
    const program = await activeProgram(id);
    const workout = program?.weekly_schedule.find(slot => slot.key === key)?.workout;
    const date = today();
    if (!workout || date < workout.availableFrom || date > workout.availableUntil)
        return fail(409, 'This workout changed or is unavailable. Reopen the program.');
    if (!sets.every(s => validSet(s, workout))) return fail(400, 'Enter reps or seconds for every logged set.');
    const counts = new Map();
    const batch = sets.map(({index, reps, kg, seconds}, i) => {
        counts.set(index, (counts.get(index) || 0) + 1);
        return {
            id: i ? randomUUID() : session, user_id: id, workout_type: 'history', workout_date: date,
            template_name: workout.name, exercise_name: workout.exercises[index].name,
            set_number: counts.get(index), reps, weight_kg: kg, time_duration: seconds,
            template_data: {workout_session_id: session, exercise_order: index, coach_id: COACH_ID,
                coach_request: fingerprint, program_id: program.id, session_note: i ? null : note.trim()}
        };
    });
    try {
        const rows = await query('workouts?select=' + fields, { method:'POST', body:batch });
        if (rows.length !== batch.length) throw new Error('Incomplete response');
        return reply(200, {rows});
    } catch (err) {
        const retry = await previous();
        if (retry) return retry;
        throw err;
    }
}

exports.handler = async event => {
    if (event.httpMethod !== 'POST') return fail(405, 'POST required.');
    const token = event.headers?.authorization || event.headers?.Authorization;
    if (!/^Bearer \S+$/i.test(token)) return fail(401, 'Sign in again.');
    let body;
    try { body = JSON.parse(event.body); } catch { return fail(400, 'Invalid request.'); }
    try {
        const auth = await fetch(process.env.SUPABASE_URL + '/auth/v1/user', { headers: {
            apikey: process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY, Authorization:token
        }});
        if (!auth.ok) return fail(401, 'Sign in again.');
        const coach = await auth.json();
        if (coach.id !== COACH_ID || coach.is_anonymous) return fail(403, 'Coach access required.');
        const id = body?.client;
        const roster = body?.action === 'list';
        if (!roster && (typeof id !== 'string' || !uuid.test(id) || id === coach.id)) return fail(400, 'Invalid client.');
        const links = await query('coach_clients?select=client:users!coach_clients_client_id_fkey(id,name,email)' +
            '&status=eq.active&coach_id=eq.' + coach.id + (roster ? '' : '&client_id=eq.' + id));
        const clients = links.map(l => l.client).filter(c => c && c.id !== coach.id);
        if (roster) return reply(200, {clients});
        const client = clients.find(c => c.id === id);
        if (!client) return fail(403, 'Active client assignment required.');
        if (body.action === 'finish') return await finish(id, body);
        if (body.action !== 'open') return fail(400, 'Unknown action.');
        const [program, history] = await Promise.all([activeProgram(id),
            query('workouts?select=' + fields + '&user_id=eq.' + id +
                '&workout_type=eq.history&order=workout_date.desc,created_at.desc&limit=1000')]);
        return reply(200, {client, program, history, date:today()});
    } catch {
        return fail(503, 'Could not confirm the request. Check your connection and retry.');
    }
};
