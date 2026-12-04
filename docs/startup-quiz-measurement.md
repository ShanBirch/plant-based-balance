# Opening quiz measurement

The startup screen offers five true-or-false questions from a 195-question Balance Learn pool. Each round covers Brain, Nutrition and Exercise. The device reserves a fresh set on every startup and rotates through the pool across 39 opens before reusing questions. The hypothesis is that an optional quiz makes the existing wait more engaging while preserving a quick route into the app.

- Variant is `startup_true_false_v1`. The event is `app_startup_quiz_finished` on successful startup when the quiz was available.
- Primary metric is the share of those launches with at least one answer.
- Diagnostics are questions answered, correct answers, five-question completion rate and quiz availability in milliseconds. Perfect rounds earn 5 XP, recorded as `earn_startup_quiz` in the points ledger.
- Guardrail is zero added score display time on launches with no answers. The screen switches directly to Home after a score has been visible for up to one second for a perfect round or 760 ms for a partial round.
- Review the first two weeks on 18 December 2026. Break participation down by the time the quiz was available and review the result display time alongside it.
