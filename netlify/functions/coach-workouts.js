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
const fields = 'id,created_at,workout_date,template_name,exercise_name,set_number,reps,weight_kg,time_duration,template_data,is_drop_set,drop_set_reps,drop_set_weights';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Brisbane' }).format(new Date());

async function activeProgram(id) {
    const [[base], replacements, [order]] = await Promise.all([
        query('custom_workout_programs?select=id,program_name,start_date,duration_weeks,weekly_schedule,updated_at' +
            '&user_id=eq.' + id + '&is_active=eq.true&order=updated_at.desc&limit=1'),
        query('workout_replacements?select=id,day_of_week,start_date,end_date,replacement_workout&user_id=eq.' + id + '&end_date=gte.' + today()),
        query('user_facts?select=base:additional_data->workout_day_order,weeks:additional_data->weekly_workout_day_orders&user_id=eq.' + id + '&limit=1')
    ]);
    if (!base && !replacements.length) return null;
    const program = base || {id:null,program_name:'Assigned sessions',start_date:today(),
        weekly_schedule:['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'].map(day => ({day}))};
    program.order = order;
    program.replacements = replacements.map(r => {
        const w = r.replacement_workout;
        if (w?.type !== 'inline' || !Array.isArray(w.exercises)) return r;
        const workout = {...w, name:w.name || 'Assigned workout',exercises:w.exercises.map(e => typeof e === 'string' ? {name:e} : e)};
        return {...r,replacement_workout:workout,key:digest([id,r.id,r.start_date,r.end_date,workout])};
    });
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
    program.is_active = true;
    return program;
}

// No generic client queries. Each projection is fetched after checking the active link.
async function readTab(id, tab) {
    const user = '&user_id=eq.' + id;
    switch (tab) {
        case 'dashboard': {
            const [points] = await query('user_points?select=current_streak,lifetime_points,total_workouts_logged,total_meals_logged' + user);
            const [goals] = await query('weekly_goals?select=week_start,selected_goals,completed_count,total_count' +
                user + '&week_start=lte.' + today() + '&week_end=gte.' + today() + '&order=week_start.desc&limit=1');
            return {points:points || {},goals};
        }
        case 'learning': {
            const [progress] = await query('user_learning_progress?select=total_lessons_completed,total_xp_from_learning,lessons_completed,modules_completed,units_completed,current_streak:current_learning_streak,longest_streak:longest_learning_streak' + user);
            const [journey] = await query('social_journey_progress?select=user_id,journey_version,current_week,week_started_at,onboarding_complete,completed_task_ids,settings' + user + '&limit=1');
            return {journey,progress:progress || {total_lessons_completed:0, lessons_completed:[]}};
        }
        case 'friends': {
            // Only posts visible to both accounts. Omit viewer state, emails and private interactions.
            const shared = user_uuid => query('rpc/get_network_active_stories?select=story_id,user_id,user_name,profile_photo,media_type,media_url,thumbnail_url,caption,background_color,view_count,created_at,expires_at&limit=30',
                {method:'POST',body:{user_uuid}});
            const [feed, visible] = await Promise.all([shared(id),shared(COACH_ID)]);
            const ids = new Set(visible.map(p => p.story_id));
            return {posts:feed.filter(p => ids.has(p.story_id))};
        }
        case 'meals': {
            const [[plan], logs, nutrition] = await Promise.all([
                query('ai_generated_meal_plans?select=id,plan_name,plan_description,current_week,weekly_release_start,generated_at,calorie_goal,protein_goal_g,status' + user + '&status=eq.active&order=created_at.desc&limit=1'),
                query('meal_logs?select=meal_date,meal_time,meal_type,meal_description,calories,protein_g,carbs_g,fat_g,fiber_g' + user + '&meal_date=eq.' + today()),
                query('daily_nutrition?select=nutrition_date,total_calories,total_protein_g,total_carbs_g,total_fat_g,total_fiber_g,meal_count,calorie_goal,protein_goal_g,carbs_goal_g,fat_goal_g' + user + '&order=nutrition_date.desc&limit=31')
            ]);
            if (!plan) return {logs,nutrition};
            const [meals,weeks] = await Promise.all([
                query('ai_generated_meals?select=*&plan_id=eq.' + plan.id + '&order=week_number,day_of_week,meal_slot'),
                query('ai_meal_plan_weeks?select=week_number,theme,theme_description&plan_id=eq.' + plan.id)
            ]);
            return {plan, meals, weeks, logs,nutrition};
        }
        default: return null;
    }
}

function validSet(s, workout) {
    return s && Number.isInteger(s.index) && workout.exercises[s.index]?.name &&
        typeof s.reps === 'string' && /^(?:[1-9]\d{0,3})?$/.test(s.reps) &&
        typeof s.seconds === 'string' && /^(?:[1-9]\d{0,4})?$/.test(s.seconds) &&
        typeof s.kg === 'string' && /^(?:\d{1,4}(?:\.\d{1,3})?)?$/.test(s.kg) &&
        (s.reps || s.seconds) &&
        (s.exerciseNote == null || typeof s.exerciseNote === 'string' && s.exerciseNote.length <= 1000) &&
        (!s.drops || Array.isArray(s.drops) && s.drops.length <= 20 &&
            s.drops.every(d => d && /^[1-9]\d{0,3}$/.test(d.reps) && /^\d{1,4}(?:\.\d{1,3})?$/.test(d.kg)));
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
    const date = today();
    const replacement = program?.replacements.find(r => r.key === key && r.start_date <= date && date <= r.end_date);
    const workout = replacement?.replacement_workout || program?.weekly_schedule.find(slot => slot.key === key)?.workout;
    if (!workout || date < workout.availableFrom || date > workout.availableUntil)
        return fail(409, 'This workout changed or is unavailable. Reopen the program.');
    if (!sets.every(s => validSet(s, workout))) return fail(400, 'Enter reps or seconds for every logged set.');
    const counts = new Map();
    const batch = sets.map(({index, reps, kg, seconds, exerciseNote, drops = []}, i) => {
        counts.set(index, (counts.get(index) || 0) + 1);
        return {
            id: i ? randomUUID() : session, user_id: id, workout_type: 'history', workout_date: date,
            template_name: workout.name, exercise_name: workout.exercises[index].name,
            set_number: counts.get(index), reps, weight_kg: kg, time_duration: seconds,
            is_drop_set: !!drops.length, drop_set_reps:drops.map(d => d.reps).join(',') || null,
            drop_set_weights:drops.map(d => d.kg).join(',') || null,
            template_data: {workout_session_id: session, exercise_order: index, coach_id: COACH_ID,
                exercise_note: counts.get(index) === 1 ? exerciseNote || null : null,
                coach_request: fingerprint, program_id: program.id, replacement_id:replacement?.id || null,
                session_note: i ? null : note.trim()}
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
        const links = await query('coach_clients?select=client:users!coach_clients_client_id_fkey(id,name,email,profile_photo,sex,program_start_date,onboarding_complete)' +
            '&status=eq.active&coach_id=eq.' + coach.id + (roster ? '' : '&client_id=eq.' + id));
        const clients = links.map(l => l.client).filter(c => c && c.id !== coach.id);
        if (roster) return reply(200, {clients});
        const client = clients.find(c => c.id === id);
        if (!client) return fail(403, 'Active client assignment required.');
        if (body.action === 'finish') return await finish(id, body);
        if (body.action === 'tab') {
            const data = await readTab(id, body.tab);
            return data ? reply(200, {id,data}) : fail(400,'Unknown tab.');
        }
        if (body.action !== 'open') return fail(400, 'Unknown action.');
        const [program, history] = await Promise.all([activeProgram(id),
            query('workouts?select=' + fields + '&user_id=eq.' + id +
                '&workout_type=eq.history&order=workout_date.desc,created_at.desc&limit=1000')]);
        return reply(200, {client, program, history, date:today()});
    } catch {
        return fail(503, 'Could not confirm the request. Check your connection and retry.');
    }
};
