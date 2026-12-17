import { reconcileTweedCheckouts } from "../functions/balance-booking.mts";

export default async function handler() {
    await reconcileTweedCheckouts();
    return new Response(null, { status: 204 });
}

export const config = { schedule: "*/5 * * * *" };
