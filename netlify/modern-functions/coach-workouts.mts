import { withLambda } from '../modern-runtime/lambda-compat.mts';
import legacy from '../functions/coach-workouts.js';

export default withLambda(legacy.handler);
