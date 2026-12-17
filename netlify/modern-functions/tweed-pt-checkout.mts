import { handleTweedCheckout } from "../functions/balance-booking.mts";

export default handleTweedCheckout;

export const config = {
    path: "/api/booking/tweed-checkout",
    rateLimit: { action: "rate_limit", windowSize: 60, windowLimit: 15, aggregateBy: ["ip", "domain"] },
};
